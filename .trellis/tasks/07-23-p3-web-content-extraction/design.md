# P3 网页正文提取设计

## 1. 架构边界

本任务把网页正文建模为基于 Entry revision 的派生数据，不改变 Feed 或 revision 事实。

```text
existing Entry id
  -> revision read boundary
       { entryId, baseRevisionId, sourceUrl, feed fallback }
  -> controlled content fetch (outside every Feed/SQLite write transaction)
  -> jsdom (no scripts/resources) -> Readability -> server sanitizer
  -> short content transaction
       recheck current baseRevisionId
       insert/reuse snapshot + update extraction state
  -> GET content detail
       snapshot > Feed HTML > Feed text > summary > none
  -> authenticated sidecar -> content IPC/action -> parent UI integration
```

所有网络、解析、清洗、SQLite、HTTP 和 IPC 失败都显式暴露。Renderer 不知道 sidecar token/port，不接收任意 URL 参数，也不直接访问公网网页。

## 2. 上游 revision 依赖门

实现前必须从文章修订任务取得以下稳定事实：

- migration `010` 的真实 ID、表名、外键与 current revision 表达；
- current revision 的稳定 `baseRevisionId`；
- revision 所属 `entryId`、原文 URL 与 Feed fallback 内容；
- Feed transaction 最终返回的 `EntryChangeSet`，以及网页正文只能消费结果、不能写回该事务的约束。

本任务只在 content repository/service 内适配该已冻结读边界。若 `010` 尚未存在，或上述字段仍未稳定，实施停在依赖门；禁止创建临时 revision 表、nullable 假外键或用 `entries.id` 冒充 `baseRevisionId`。

## 3. migration `011`

`011_entry_web_content` 在 `010` 后创建两个表。字段名可按 `010` 最终表名做机械适配，但语义不得改变。

### 3.1 `entry_content_snapshots`

| 字段 | 约束与语义 |
| --- | --- |
| `id` | 主键，应用生成稳定 UUID |
| `entry_id` | 外键到 Entry，删除 Entry 时级联 |
| `base_revision_id` | 外键到 migration `010` revision；必须属于同一 Entry |
| `extractor_version` | 非空应用版本常量 |
| `source_url` | 发起提取时 revision 保存的原文 URL |
| `final_url` | 逐跳重定向后的最终 URL |
| `title` / `byline` / `excerpt` | Readability 可空元数据 |
| `content_html` | 服务端 allowlist 清洗后的非空 HTML |
| `content_text` | 规范化后的非空纯文本 |
| `content_hash` | 对规范化 `contentHtml + contentText` 的 SHA-256 |
| `extracted_at_ms` | 成功提取时间，非负整数 |

唯一约束为 `(base_revision_id, extractor_version, content_hash)`。同 revision、同 extractor、同正文复用已有快照；extractor 版本变化即使正文相同也留下新 provenance。

### 3.2 `entry_content_extraction_states`

| 字段 | 约束与语义 |
| --- | --- |
| `base_revision_id` | 主键，外键到 migration `010` revision |
| `entry_id` | 外键到 Entry，与 revision 所属 Entry 一致 |
| `status` | `succeeded | failed` |
| `last_extractor_version` | 最近一次尝试使用的应用提取器版本 |
| `last_attempted_at_ms` | 最近一次已完成尝试时间 |
| `last_http_status` | 可空上游 HTTP 状态 |
| `last_error_code/message` | 成功时均空；失败时均非空 |
| `latest_snapshot_id` | 可空外键；失败后仍保留此前成功快照 |

没有状态行表示 `not-requested`，不预先为全部 Entry 回填。repository 在读取时验证 state/snapshot/revision/Entry 的归属一致性；发现损坏必须失败，不能当作无快照。

### 3.3 索引与迁移验证

- 为 `(entry_id, extracted_at_ms DESC, id DESC)` 和 `(base_revision_id, extracted_at_ms DESC, id DESC)` 建索引。
- 从真实只应用到 `010` 的文件库升级，保留所有 Feed、Entry、revision、reading、position、search facts。
- 重复 initialize、close/reopen、外键级联、唯一约束和失败回滚必须有真实 SQLite 证据。
- migration 是前向追加；回滚应用代码时不逆向删除 `011` 用户数据库内容。

## 4. 网络获取

新增 `content/fetcher`，复用 `PublicAddressPolicy`、`parseHttpUrl`、`REDIRECT_STATUSES` 和安全 URL label，但拥有独立 `ContentFetchError` 与 `CONTENT_*` code。

固定默认值：

- timeout：`15_000ms`
- max redirects：5
- max body：`5 * 1024 * 1024` bytes
- allowed type：`text/html`、`application/xhtml+xml`
- headers：HTML `Accept` + 应用 `User-Agent`
- fetch：`redirect: manual`、`credentials: omit`、`AbortSignal.timeout`

每跳先执行公共地址策略，再发请求。重定向取消旧 body、解析相对 Location、移除 fragment、拒绝凭据并重新校验。读取以字节流执行声明与实际双上限；返回 bytes、完整 content type 与 final URL，由 jsdom 根据 bytes/charset 解析。

禁止：

- 调用 `JSDOM.fromURL()`、浏览器或 Electron Renderer 获取初始页面；
- 发送 Feed validator、Cookie、Referer、Authorization 或其他用户 header；
- 把完整 URL query、response body、HTML 或正文写入错误消息/日志。

## 5. 提取、清洗与版本

实现依赖放在 `@agent-collab/server`：

- `@mozilla/readability`
- `jsdom`
- `dompurify`

使用 `new JSDOM(bytes, { url: finalUrl, contentType })`，不传 `runScripts`、`resources`、cookie jar 或 visual 选项。禁止设置全局 `window`。

Readability `parse()` 后执行服务端 DOMPurify allowlist：

- 保留阅读结构：标题、段落、列表、引用、代码、figure、table、链接和图片；
- 移除 `script/style/template/noscript/form/iframe/object/embed/svg/math`；
- 移除事件、`class/id/style` 和非必要属性；
- `href/src` 只保留无凭据 HTTP(S)，相对地址以 `finalUrl` 规范化并移除 fragment；
- HTML 与 text 做稳定空白规范化，`contentText` 为空则 `CONTENT_NO_ARTICLE`。

`extractorVersion` 使用显式应用常量，例如 `readability-v1`。以下任一变化都要求升级版本并补回归 fixture：

- Readability 主版本或影响输出的配置；
- DOM 实现或字符解码策略；
- sanitizer allowlist/URL 规范化；
- hash 输入规范化。

## 6. service 与事务时序

### 6.1 GET

1. 读取 Entry current revision；不存在返回 `CONTENT_ENTRY_NOT_FOUND`。
2. 读取 current revision 的 state 与最近成功 snapshot。
3. 按固定优先级组合 `EntryContentDetail`。
4. 不访问网络、不创建状态、不更新时间戳。

### 6.2 POST success

1. 读取 extraction target：`entryId/baseRevisionId/sourceUrl`。
2. 以 `${entryId}:${baseRevisionId}:${extractorVersion}` 进入 single-flight。
3. 在 transaction 外 fetch、parse、sanitize、hash。
4. 开启短 transaction，重新读取 current revision：
   - 不再等于 `baseRevisionId`：回滚并抛 `CONTENT_BASE_REVISION_CHANGED`；
   - 仍相等：按唯一键插入或复用 snapshot，upsert state 为 succeeded，清除旧 error。
5. 返回 `{ status: created | unchanged, detail }`。

### 6.3 POST known failure

1. 将 fetch/parse/no-article 错误映射为稳定 `CONTENT_*`。
2. 开启短 transaction，确认失败仍对应 current `baseRevisionId`。
3. upsert state 为 failed，更新最近尝试/error/http status，不清空 `latest_snapshot_id`。
4. route 返回错误 envelope；后续 GET 可恢复同一持久化诊断。

未知编程/SQLite/完整性错误不降级为普通提取失败，直接进入全局错误处理。状态写入失败不能伪装成已经记录。

## 7. 公共契约

### 7.1 Snapshot

`entryContentSnapshotSchema` 严格表达持久化的公开字段：

```ts
{
  id,
  entryId,
  baseRevisionId,
  extractorVersion,
  sourceUrl,
  finalUrl,
  title,
  byline,
  excerpt,
  contentHtml,
  contentText,
  contentHash,
  extractedAtMs
}
```

### 7.2 State

`entryContentExtractionStateSchema` 为判别联合：

- `not-requested`：current `baseRevisionId`、当前 `extractorVersion`、`latestSnapshot`;
- `succeeded`：最近尝试时间/版本/HTTP 状态、`latestSnapshot`;
- `failed`：最近尝试时间/版本/HTTP 状态、稳定 error、可空 `latestSnapshot`。

所有分支都验证 snapshot 的 `entryId/baseRevisionId` 与 detail 一致。

### 7.3 Detail 与有效正文

`entryContentDetailSchema`：

```ts
{
  entryId,
  baseRevisionId,
  currentExtractorVersion,
  sourceUrl,
  extractionState,
  effectiveContent: {
    source: "web-snapshot" | "feed-html" | "feed-text" | "feed-summary" | "none",
    contentHtml,
    contentText,
    snapshotId
  }
}
```

`effectiveContent` 由服务端选择，字段组合使用判别联合约束，不允许 `source=none` 却携带正文。Desktop 额外验证响应 Entry ID 与请求精确相同。

### 7.4 HTTP 与 IPC

- `GET /api/entries/:entryId/content` -> `EntryContentDetailResponse`
- `POST /api/entries/:entryId/content/extraction` -> `EntryContentExtractionResponse`
- `content.getEntryContent({ entryId })`
- `content.extractEntryContent({ entryId })`

POST 不接受 URL 或 extractorVersion。route 解析 path、映射已知内容错误并保留 request id；未知错误继续抛出。服务索引同步登记两个 endpoint。

Desktop 独立 `content` namespace 拥有 handler 和 action；不得扩展 `feed` 或 `media` namespace。action 二次解析 schema、核对 Entry ID，并以 `ContentActionError(code, message, requestId)` 显式抛错。

## 8. UI 集成边界

父任务是 ArticlePane、Sidebar、EntryList 和 SelectionActionBar 的唯一 integrator。本子任务不修改这些共享热区，也不提交未挂载 component。

父任务最终通过 content action 完成：

- 显示 `web-snapshot/feed-*` 正文来源；
- 显示未请求、成功、失败、最近成功时间和 extractor version；
- 提供“提取网页正文/重试”显式入口和“打开原文”；
- 提取失败时继续显示同 revision 最近成功快照或 Feed 回退正文；
- 所有 HTML 继续进入 `sanitizeEntryContent()` 与媒体代理。

## 9. 兼容、回滚与运营

- migration `011` 只追加表/索引；旧客户端忽略新表仍能阅读原始 Feed 内容。
- 关闭或回滚 content route/service 不影响 Feed refresh、阅读状态、位置和基础搜索。
- snapshot/state 不进入 version 1 阅读数据备份；它们是可重新提取的派生数据。
- 依赖升级必须运行 sidecar build、desktop package 和真实 `app.asar` E2E，防止 jsdom/Readability 在 bundle 中缺文件。
- 日志只记录 entry id、base revision id、extractor version、稳定 code、耗时与 request id；不记录 URL query 或正文。

## 10. 关键取舍

| 取舍 | 选择 | 原因 |
| --- | --- | --- |
| 触发 | 仅显式 POST | 避免 P3 MVP 引入后台抓取队列、资源预算和不可见网络行为 |
| 重试 | 仅用户显式重试 | 失败保持可诊断，不创建隐式退避/次数上限 |
| DOM | jsdom + Readability | 官方 Node 用法明确、能处理真实文章 DOM；仍由受控 fetcher 拥有网络 |
| 清洗 | server sanitizer + Renderer sanitizer | 存储被动安全 HTML，展示层继续防御并接入媒体协议 |
| 更新判定 | current revision + extractor version + normalized content hash | 相同结果幂等，算法变化可追溯，revision 不错绑 |
| revision race | 409 且零提交 | 不把旧网络结果静默挂到新 revision |
| 搜索 | 不更新 migration `009` projection | P3 进阶检索是独立下游任务，避免跨任务热区冲突 |
