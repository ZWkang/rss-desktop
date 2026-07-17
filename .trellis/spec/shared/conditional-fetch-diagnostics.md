# 条件抓取与诊断闭环

## 1. Scope / Trigger

触发条件：变更 Feed 条件请求、HTTP 缓存验证器、刷新结果、抓取诊断、`feeds` 迁移、刷新并发控制或桌面刷新反馈。

该链路跨越 `@agent-collab/contracts`、Server fetcher/service/repository、SQLite、HTTP、Electron IPC 和 Renderer。任何公共字段或状态变化都必须从共享 schema 顺序更新到生产者、边界解析和消费者，不能在单层复制接口或把失败改写成“没有更新”。

真实链路：

```text
Renderer refresh
  -> typed IPC action
  -> POST /api/feeds/:feedId/refresh
  -> FeedService single-flight
  -> FeedRepository public Feed + private validators
  -> fetchFeedDocument conditional HTTP
  -> document | not-modified | explicit failure
  -> SQLite state transition
  -> updated | unchanged | not-modified
```

## 2. Signatures

### 公共契约

```ts
type FeedFetchStatus = 'updated' | 'unchanged' | 'not-modified';

type Feed = {
  // existing fields omitted
  lastHttpStatus: number | null;
  consecutiveFailureCount: number;
};
```

HTTP 与 IPC 路径保持：

- `POST /api/feeds/:feedId/refresh`
- `feed.refreshFeed({ feedId })`

### Server 私有抓取状态

```ts
type FeedValidators = {
  etag: string | null;
  lastModified: string | null;
};

type FeedFetchState = {
  feed: Feed;
  validators: FeedValidators;
};
```

### SQLite

`feeds` 通过稳定迁移增加：

- `etag TEXT`
- `last_modified TEXT`
- `last_http_status INTEGER`
- `consecutive_failure_count INTEGER NOT NULL DEFAULT 0`

验证器是 Server 私有数据，不属于 `Feed` 公共 schema。

## 3. Contracts

### 条件请求

- 只为非空 ETag 发送 `If-None-Match`。
- 只为非空 Last-Modified 发送 `If-Modified-Since`。
- 已存验证器只发送给本次刷新开始时的直接 URL；发生重定向后不得转发给目标地址。
- 每次重定向仍执行 HTTP(S)、无凭据、公网地址和最大跳数校验。
- 创建订阅不发送条件请求；必须得到完整 2xx 文档才能创建。

### Fetcher 结果

- 完整 2xx 返回 `document`、正文、最终 URL、content type、真实状态和本次响应验证器。
- 带条件请求得到的真实 304 返回 `not-modified`，不读取正文。
- 没有发送条件请求头时得到 304 返回 `FEED_HTTP_ERROR`，不能伪装成功。
- 完整 2xx 缺少某个验证器时清除旧值；304 缺少某个验证器时保留旧值。

### 公开诊断

- `lastHttpStatus` 只能是 `100..599` 的整数或 null。
- 网络、DNS、URL 策略等没有 HTTP 响应的失败写 null。
- HTTP 失败写真实状态；2xx 后解析失败保留已收到的 2xx 状态。
- `consecutiveFailureCount` 每次失败原子加一；任一成功结果归零。
- 失败保留最近成功时间、已存 Feed/Entries 和验证器。
- 成功清除 `lastError`，更新最近检查与最近成功时间。

### 并发

- 同一 Server 进程内，同一 feedId 的并发刷新共享一个进行中 Promise 和一个真实上游请求。
- 不同 feedId 不得被全局锁串行化。
- Promise settle 后只删除仍指向该 Promise 的 map 项，避免旧请求清理新请求。

### 展示与隐私

- `updated` 显示新增条目数。
- `not-modified` 明确显示服务器确认没有更新。
- `unchanged` 明确显示完成了完整检查但没有新条目。
- 来源详情可以显示最近 HTTP 状态和连续失败次数。
- ETag、Last-Modified、完整查询参数、凭据和响应正文不得进入公共 schema、Renderer、日志或错误消息。

## 4. Validation & Error Matrix

| 条件 | 稳定结果 | 持久化诊断 |
| --- | --- | --- |
| 2xx、解析成功、有新 Entry | `updated` | 实际 2xx、失败归零、验证器完整替换 |
| 2xx、解析成功、无新 Entry | `unchanged` | 实际 2xx、失败归零、验证器完整替换 |
| 条件请求得到 304 | `not-modified` | 304、失败归零、验证器按响应合并 |
| 无条件请求得到 304 | `FEED_HTTP_ERROR` | 304、连续失败加一 |
| 2xx 后解析失败 | `FEED_FORMAT_UNSUPPORTED` / `FEED_PARSE_FAILED` | 实际 2xx、连续失败加一 |
| 上游非成功 HTTP | `FEED_HTTP_ERROR` | 实际状态、连续失败加一 |
| DNS、连接、超时或读取失败 | `FEED_FETCH_FAILED` | null、连续失败加一 |
| 初始或重定向地址受限 | `FEED_URL_BLOCKED` / `FEED_REDIRECT_BLOCKED` | null、连续失败加一 |
| Feed 不存在 | `FEED_NOT_FOUND` | 不写抓取状态 |

所有公开失败继续携带 request id；未知错误进入全局错误边界，不得被捕获成空结果。

## 5. Good / Base / Bad Cases

- Good：首次 200 保存 ETag/Last-Modified；关闭重开 SQLite 后刷新发送条件头，真实 304 不调用 parser、不写 Entry，返回 `not-modified`。
- Base：上游不提供验证器时继续完整 200；零新增返回 `unchanged`，新增返回 `updated`，行为与现有 Feed 去重一致。
- Good：同一 Feed 两个并发刷新只产生一次请求；不同 Feed 同时请求时可以并行完成。
- Bad：重定向到其他地址时转发旧 ETag，造成缓存标识泄露或错误 304。
- Bad：解析失败被报告为 `unchanged`，或网络失败保留上一次 HTTP 200 作为本次状态。
- Bad：把 ETag/Last-Modified 加入公共 `Feed`，让 HTTP/IPC/Renderer 获得内部缓存标识。

## 6. Tests Required

### Contracts

- 合法 Feed 覆盖 null/2xx/304 HTTP 状态与非负连续失败。
- 拒绝越界 HTTP 状态、负连续失败和未知刷新状态。

### Server fetcher

- 使用真实本地 HTTP server 断言 `If-None-Match` / `If-Modified-Since` 请求头。
- 断言空验证器不生成空 header。
- 断言重定向目标收不到旧验证器。
- 断言 304 不读取正文；无条件 304 是显式 HTTP 错误。

### SQLite / Repository

- 从上一迁移版本的真实文件数据库升级，重复 initialize 幂等。
- 关闭重开后验证器和公开诊断保持。
- 分别断言 2xx、304、HTTP 失败、无响应失败和解析失败状态转换。
- 失败保留最近成功和验证器；成功清错、归零并按规则替换/合并验证器。

### Service / HTTP

- 真实 fetcher + SQLite 覆盖 `updated | unchanged | not-modified`。
- spy parser 或使用不可读取 304 正文证明 304 跳过解析和 Entry 写入。
- deferred fixture 断言同 Feed single-flight 和不同 Feed 并行。
- single-flight 必须同时覆盖成功和失败清理：并发失败共享一次请求且只记录一次失败，reject 后下一次刷新发起新请求并可成功归零诊断。
- 路由响应由共享 `refreshFeedResponseSchema` 解析并保留 request id 错误。

### Desktop

- action 再解析新增 Feed 字段和 `not-modified`。
- 组件分别断言三种成功 toast、最近 HTTP、连续失败和真实失败 notice。
- 打包 E2E 接受真实公网 Feed 返回“新增条目”“服务器确认没有更新”或“完整检查无新条目”中的真实结果，不硬编码成某一种。

### 收尾

```bash
bun run --filter @agent-collab/contracts test
bun run --filter @agent-collab/server test
bun run --filter @agent-collab/desktop test
bun run --filter @agent-collab/desktop package
bun run --filter @agent-collab/desktop test:e2e
bun run check
git diff --check
```

## 7. Wrong vs Correct

### Wrong

```ts
// 把内部验证器穿过公共边界，并把所有非新增结果折叠成 unchanged。
const publicFeed = { ...feed, etag, lastModified };
return { feed: publicFeed, status: inserted === 0 ? 'unchanged' : 'updated' };
```

```ts
// 对重定向后的其他地址继续发送旧资源验证器。
for (const url of redirectChain) {
  await fetch(url, { headers: { 'if-none-match': validators.etag ?? '' } });
}
```

### Correct

```ts
const directHeaders = buildConditionalHeaders(validators);
const first = await fetch(initialUrl, { headers: directHeaders, redirect: 'manual' });

// 重定向目标重新校验，但不继承旧资源验证器。
const redirected = await fetch(redirectUrl, { headers: baseFeedHeaders, redirect: 'manual' });
```

```ts
switch (result.kind) {
  case 'not-modified':
    return repository.recordNotModified(feedId, result.httpStatus, result.validators);
  case 'document':
    return persistParsedDocument(result);
}
```

这样公共消费者只能看到可解释的抓取结果，私有验证器留在 Server，后续调度器也能复用同一刷新状态机和 single-flight 边界。
