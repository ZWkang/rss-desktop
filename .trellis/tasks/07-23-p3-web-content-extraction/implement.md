# P3 网页正文提取实施计划

## 0. 上游依赖门

- [ ] 确认文章修订任务已经提交 migration `010`、current revision identity 和 `EntryChangeSet`，且已进入本分支可见的基线。
- [ ] 读取修订任务最终 PRD/design/spec 与真实 schema/repository；将本设计中的概念字段机械对齐到稳定名称，不改变语义。
- [ ] 运行 revision 包级测试，证明本分支不是从 `009` 自行猜测 `010`。
- [ ] 若 `010` 或 current revision 仍未稳定，停止业务实现并显式报告依赖，不创建临时兼容层。
- [ ] 在依赖门通过后，把 `@mozilla/readability`、`jsdom`、`dompurify` 加入 `@agent-collab/server` 的显式依赖并更新 lockfile；不得依赖其他 workspace 的传递安装。

## 1. 行为切片 A：Contracts

### Red

- [ ] 为 snapshot、state 判别联合、effective content、detail、GET/POST response 和 `CONTENT_*` errors 写合法/关键非法 schema 测试。
- [ ] 覆盖 snapshot/detail 的 entry/baseRevision 归属、`source=none` 字段组合、成功/失败 state 约束和非法 URL/timestamp/hash。

### Green / Refactor

- [ ] 在 contracts 自有区块新增 schema 与推导类型，不暴露数据库 row。
- [ ] 复用现有 HTTP URL/timestamp/error envelope 形状，不平行手写 Desktop 类型。
- [ ] 运行 contracts test/typecheck。

## 2. 行为切片 B：migration `011` 与 repository

### Red

- [ ] 手工建立真实只到 migration `010` 的文件数据库，写入 Feed、Entry、revision、P2 reading/position 和 migration `009` projection facts。
- [ ] 覆盖 `010→011`、重复 initialize、close/reopen、唯一约束、外键/归属损坏、Entry 删除级联和 migration 中途失败回滚。
- [ ] 为 repository 写 snapshot created/unchanged、state succeeded/failed、失败保留 latest snapshot、current detail、revision race 和损坏数据显式失败测试。

### Green / Refactor

- [ ] 在 `schema.ts` 以稳定 ID `011_entry_web_content` 追加 migration。
- [ ] 新建独立 content repository；FeedRepository 只暴露/消费 revision 任务已经冻结的读结果，不新增网页副作用。
- [ ] 成功与失败写入均使用短 transaction；对 snapshot/state/revision/Entry 做归属验证。
- [ ] 运行 server migration/repository 聚焦测试。

## 3. 行为切片 C：受控 content fetcher

### Red

- [ ] 使用真实本地 HTTP server 覆盖 HTML 成功、相对/绝对重定向、缺 Location、重定向次数、DNS、超时、连接中断和非成功 HTTP。
- [ ] 覆盖初始/重定向私网拒绝、非 HTTP(S)、嵌入凭据、允许类型、缺失/错误类型、Content-Length 和流式 `5 MiB` 上限。
- [ ] 断言每跳调用公共地址策略，请求没有 Cookie/Referer/Authorization，错误/日志没有 query secret 或正文。

### Green / Refactor

- [ ] 新增 `content/fetcher.ts`，复用公共地址基础策略并定义正文专属 error class/code。
- [ ] 固定 15s/5 redirects/5 MiB 与最小请求头，返回 bytes/contentType/finalUrl/httpStatus。
- [ ] 不修改 Feed/Media fetcher 语义，不复制 IP 分类逻辑。
- [ ] 运行 content fetcher 测试与现有 net/feed/media 回归。

## 4. 行为切片 D：Readability 提取与服务端清洗

### Red

- [ ] fixture 覆盖标准文章、导航噪声、相对链接/图片、恶意脚本/事件/style/form/iframe/svg、特殊字符、空文章和 parser/sanitizer failure。
- [ ] 通过全局计数/fixture server 证明解析期间没有脚本执行、子资源请求或 `JSDOM.fromURL()`。
- [ ] 断言输出 URL 仅无凭据 HTTP(S)，HTML/text/hash 确定，重复输入结果相同。

### Green / Refactor

- [ ] 实现 `new JSDOM(bytes, { url, contentType }) -> Readability.parse() -> DOMPurify allowlist`。
- [ ] 导出稳定 `CONTENT_EXTRACTOR_VERSION`，规范化正文并计算 hash。
- [ ] Readability null/空 text 映射 `CONTENT_NO_ARTICLE`，其他已知解析失败映射 `CONTENT_PARSE_FAILED`。
- [ ] 关闭 jsdom window，避免重复提取泄漏资源。
- [ ] 运行 extractor 聚焦测试与 sidecar build。

## 5. 行为切片 E：Content service 编排

### Red

- [ ] 覆盖 GET 零网络零写入与五级 effective content 选择。
- [ ] 覆盖显式 POST success、相同 hash unchanged、extractor version 变化、single-flight。
- [ ] 覆盖首次失败、先成功后失败保留 snapshot、失败 state 持久化和网络期间 revision 改变返回 409。
- [ ] 用可控 promise 协调 fetch 与 revision 切换；repository 使用真实 SQLite。

### Green / Refactor

- [ ] 新建 content service，依赖 revision 读边界、content repository、fetcher、extractor、clock/UUID。
- [ ] 网络/解析与 Feed transaction 完全分离；只在最终成功/失败状态提交时开启短 transaction。
- [ ] 未知错误继续抛给全局 handler，不吞成 `CONTENT_FETCH_FAILED`。
- [ ] 运行 content service 与 Feed/reading/search 回归。

## 6. 行为切片 F：HTTP

### Red

- [ ] 为 GET detail、POST extraction 写 Hono 进程内请求测试：认证、404/409/413/415/422/502、request id、service index 与 unknown error。
- [ ] 断言 POST 不接受/信任任意 URL 或 extractor version，GET 不产生上游请求。
- [ ] 解析 production response schema，防止 route 返回畸形 success。

### Green / Refactor

- [ ] 新建独立 content routes 并挂到 `/api/entries/:entryId/content`。
- [ ] createApp/createApiRoutes/server 构造函数显式注入 content service，服务索引登记两个 endpoint。
- [ ] 已知 content error 稳定映射；未知错误继续抛出。
- [ ] 运行 routes/app/server 聚焦测试与 server typecheck。

## 7. 行为切片 G：Desktop content IPC/action

### Red

- [ ] 覆盖 `content.getEntryContent`、`content.extractEntryContent` 的 path/method、schema、Entry ID mismatch、错误 envelope 与 sidecar lifecycle error。
- [ ] 断言 Renderer 只看到 content detail/error，不获得 URL 参数能力、token、port、数据库路径或正文抓取 header。

### Green / Refactor

- [ ] 新建独立 `ipc/content` namespace、handler 和 `actions/content.ts`。
- [ ] action 二次解析共享 schema 并核对请求 Entry ID；失败抛 `ContentActionError`。
- [ ] 不修改 ArticlePane、Sidebar、EntryList、SelectionActionBar，不新增未挂载组件或不可用按钮。
- [ ] 运行 desktop unit/typecheck。

## 8. 行为切片 H：真实 wiring 与回归

- [ ] 使用受控 HTTP server + 临时 SQLite 完成 `010→011→POST→重启→GET` 集成测试。
- [ ] 验证提取/失败/重试不改写 Entry、revision、reading state/collections/positions 和 migration `009` projection。
- [ ] 验证 server sidecar bundle 包含并可运行 Readability/jsdom/DOMPurify。
- [ ] 运行 desktop package 与真实 `app.asar` E2E；本任务不做共享 UI 可见性断言，父任务集成时补正文来源/状态/重试 UI 验收。

## 9. 验证命令

```bash
bun run --filter @agent-collab/contracts test
bun run --filter @agent-collab/contracts typecheck
bun run --filter @agent-collab/server test
bun run --filter @agent-collab/server typecheck
bun run --filter @agent-collab/server build:sidecar
bun run --filter @agent-collab/desktop test
bun run --filter @agent-collab/desktop typecheck
bun run --filter @agent-collab/desktop package
bun run --filter @agent-collab/desktop test:e2e
bun run check
bun run check:residue
git diff --check
```

提交前后都运行公网仓库卫生门；不 push。

## 10. 风险与回滚点

- `010` schema/identity 未冻结：停在依赖门，不写兼容层。
- jsdom/Readability sidecar bundle 失败：保留红测试与真实错误，修正显式依赖或 bundler 配置，不换成 mock extractor。
- sanitizer 改变内容：升级 `extractorVersion`，保留旧快照，不原地覆盖。
- revision race：返回 409 并让用户显式重试，不自动绑定到新 revision。
- migration `011` 已应用后回滚应用代码：保留新表，旧应用忽略；不执行逆向删除。
- 父任务 UI 集成冲突：本任务只交付 content IPC/action，由父任务修改共享阅读工作台热区。

## 11. 归档验收映射（2026-07-27）

| PRD 验收 | 当前证据 |
| --- | --- |
| AC1-AC2、AC5 | `content-repository.test.ts`、`content/service.test.ts`、`content/integration.test.ts` 覆盖 `010→011`、重开、显式 POST、single-flight、失败保留和 revision race |
| AC3-AC4 | `content/fetcher.test.ts`、`content/extractor.test.ts` 覆盖安全获取、限制、Readability/jsdom/sanitizer 与无正文 |
| AC6-AC7 | content contracts/routes、Desktop action/IPC 与 `FeedWorkspace` 正文来源测试覆盖公开边界和父任务生产挂载 |
| 实现提交 | `ccdfb70` 可从当前基线到达 |

- [x] AC1-AC7 由当前生产代码和聚焦测试覆盖。
- [x] AC8 的全仓、package 与 packaged E2E 门通过后归档。
