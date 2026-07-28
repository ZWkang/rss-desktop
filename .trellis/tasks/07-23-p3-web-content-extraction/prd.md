# P3 网页正文提取

## Goal

让用户对已经保存的 Feed Entry 显式获取原始网页正文，在不改写 Feed 原文、文章修订和 P2 阅读事实的前提下，得到可追溯、可重试、可诊断的派生正文。

## Confirmed Facts

- 父任务规定本任务位于 Wave 2，必须消费文章修订任务稳定的 revision identity 与 migration `010`，本任务只使用 migration `011`；不得自行创建平行 revision schema 或把副作用塞回 Feed 写事务（`.trellis/tasks/07-23-p3-information-management/design.md:22`）。
- 当前基线 migration 截止 `009_entry_search_documents`（`packages/server/src/db/schema.ts:148`）；因此本任务开始实现前必须先看到真实的 `010`，不能从 `009` 直接猜测 revision 外键。
- 当前 Feed 新增、阅读状态和基础搜索 projection 在同一 repository transaction 内提交（`packages/server/src/db/feed-repository.ts:147`、`packages/server/src/db/feed-repository.ts:166`）。网页网络请求不得扩大或嵌入该事务。
- 公网地址策略已经由 `packages/server/src/net/public-address.ts` 统一拥有，Feed 与媒体 fetcher 都在每次重定向前复用该策略；正文 fetcher 应复用同一策略，但暴露 `CONTENT_*` 错误而不是冒充 Feed 或媒体错误。
- 现有 Renderer 在展示 Entry HTML 前通过 `sanitizeEntryContent()` 严格清洗、规范化 HTTP(S) 链接并把远程图片改写到本地媒体协议（`packages/desktop/src/lib/entry-content.ts:57`）。提取正文仍必须经过该最终渲染边界。
- `BLUEPRINT.md` 把网页正文提取归入 P3，把 AI 摘要/翻译/问答归入 P4，把无 RSS 网站监测排除在当前 RSS 主链之外（`BLUEPRINT.md:69`、`BLUEPRINT.md:87`、`BLUEPRINT.md:124`）。
- Readability 官方 Node 用法要求外部 DOM 实现，并建议对不可信输出再做 sanitizer；jsdom 默认不执行页面脚本、不加载子资源。选型与安全依据记录在 `research/extractor-and-security-boundary.md`。

## Requirements

### R1. 上游依赖与数据所有权

- 实现必须等待文章修订任务冻结 current revision identity、`EntryChangeSet` 消费点与 migration `010`。
- 提取目标只能由服务端根据已经存在的 `entryId` 读取；请求方不得传入任意网页 URL。
- 每个成功快照必须绑定 `entryId + baseRevisionId + extractorVersion`，原始 Entry、revision 内容、P2 阅读状态/集合/位置和 migration `009` 基础搜索 projection 均不得被覆盖。
- migration `011` 只新增正文快照与提取状态，不能修改 `010` 的 revision identity 语义。

### R2. 触发、重试与并发语义

- MVP 只提供显式提取：用户通过文章详情触发一次真实 `POST`；打开文章、Feed 刷新、应用启动和后台调度都不自动抓网页。
- MVP 不做自动重试。失败保持可见，用户通过同一显式入口重试。
- `GET` 详情必须零网络、零写入；它只组合当前 revision、已有正文快照、提取状态和 Feed 回退正文。
- 同一 `entryId + baseRevisionId + extractorVersion` 的并发提取在进程内 single-flight，共享同一次真实结果。
- 重复提取若规范化正文 hash 未变化，返回 `unchanged` 并复用已有快照；内容变化或 `extractorVersion` 变化才创建新快照。

### R3. 受控网页获取

- 只接受 Entry 已保存的无凭据 HTTP(S) 原文 URL；初始 URL 和每次重定向都复用公共地址策略，拒绝 localhost、私网、保留地址、非 HTTP(S) 和嵌入凭据。
- 默认超时 `15s`、最多 5 次重定向、响应上限 `5 MiB`；`Content-Length` 与流式读取都必须执行上限。
- 只接受 `text/html` 与 `application/xhtml+xml`，缺失或不支持的类型显式拒绝；请求只发送正文 `Accept` 与应用 `User-Agent`，不转发 Cookie、Referer、Authorization 或 Renderer 凭据。
- 地址、安全、网络、HTTP、类型、体积、解析和空正文必须分别映射为稳定的 `CONTENT_*` 错误。消息和日志不得包含 URL 查询参数、凭据、响应正文或提取后的正文。

### R4. 正文提取与清洗

- 服务端使用 `@mozilla/readability + jsdom` 解析已由受控 fetcher 获取的字节；禁止使用 `JSDOM.fromURL()`，禁止启用 `runScripts` 或 `resources`。
- Readability 输出必须在服务端经过明确 allowlist sanitizer，移除脚本、事件属性、样式、表单、iframe、SVG、对象和非 HTTP(S) 链接；Renderer 仍执行现有 `sanitizeEntryContent()` 作为最终展示边界。
- 保存规范化的 `contentHtml`、`contentText`、标题/作者/摘要元数据、来源 URL、最终 URL、正文 hash、提取时间和 `extractorVersion`。
- `extractorVersion` 是应用拥有的稳定版本常量；Readability 版本、解析参数或 sanitizer 规则改变时必须显式升级，不能用包版本或运行时推断替代。
- Readability 返回空或规范化 `contentText` 为空时返回 `CONTENT_NO_ARTICLE`，不得把完整网页壳、Feed 摘要或固定模板伪装成成功正文。

### R5. 事务、一致性与失败状态

- 网络获取、DOM 解析与清洗全部发生在 Feed transaction 外。
- 成功路径只在最后使用短 SQLite transaction：重新验证 `baseRevisionId` 仍是 Entry 当前 revision，幂等插入快照并更新提取状态。
- 若网络期间 current revision 已变化，返回 `409 CONTENT_BASE_REVISION_CHANGED`，不把旧结果提交到新 revision；用户可对新 revision 显式重试。
- 已知提取失败使用单独短事务记录当前 `baseRevisionId` 的最近尝试时间、`extractorVersion`、稳定错误和 HTTP 状态；失败不得删除或覆盖该 revision 最近成功快照。
- SQLite 写入或完整性失败必须回滚并继续抛给全局错误处理，不能用成功状态掩盖。

### R6. 公开契约与正文选择

- Contracts 提供严格的 content snapshot、extraction state、entry content detail、提取结果和稳定错误 schema；数据库行结构不得直接暴露。
- HTTP 公共边界为：
  - `GET /api/entries/:entryId/content`
  - `POST /api/entries/:entryId/content/extraction`
- Desktop 使用独立 `content` IPC namespace：
  - `content.getEntryContent({ entryId })`
  - `content.extractEntryContent({ entryId })`
- 服务端统一返回有效正文来源，优先级为：
  1. 当前 `baseRevisionId` 最近成功的网页快照（优先当前 `extractorVersion`）；
  2. 当前 revision 的 Feed `contentHtml`；
  3. 当前 revision 的 Feed `contentText`；
  4. 当前 revision 的 Feed `summary`；
  5. `none`。
- 当前提取失败但已有成功快照时，快照仍是有效正文，同时保留失败状态；其他 revision 的快照不能作为当前正文静默回退。
- 本子任务只提供可被 UI 呈现的契约、HTTP、IPC 和 action。ArticlePane、Sidebar、EntryList 等共享 UI 热区由父任务统一集成，不能在本分支提前挂载或创建不可用按钮。

### R7. 稳定错误

| 条件 | 错误码 | HTTP |
| --- | --- | --- |
| Entry 不存在 | `CONTENT_ENTRY_NOT_FOUND` | 404 |
| Entry/current revision 没有 HTTP(S) 原文 URL | `CONTENT_SOURCE_URL_MISSING` | 422 |
| 初始 URL 被公共地址策略拒绝 | `CONTENT_URL_BLOCKED` | 403 |
| 重定向 URL 非法或被拒绝 | `CONTENT_REDIRECT_BLOCKED` | 403 |
| DNS、超时、连接、流读取或重定向次数失败 | `CONTENT_FETCH_FAILED` | 502 |
| 上游非成功 HTTP | `CONTENT_HTTP_ERROR` | 502 |
| 响应类型不是 HTML | `CONTENT_TYPE_BLOCKED` | 415 |
| 声明或实际响应超过 `5 MiB` | `CONTENT_TOO_LARGE` | 413 |
| DOM/Readability/sanitizer 失败 | `CONTENT_PARSE_FAILED` | 422 |
| 没有可用正文 | `CONTENT_NO_ARTICLE` | 422 |
| 网络期间 current revision 改变 | `CONTENT_BASE_REVISION_CHANGED` | 409 |

## Observable Behavior Slices

| 切片 | 公开界面 | 输入或动作 | 可观察结果 | Mock 边界 |
| --- | --- | --- | --- | --- |
| migration 与 repository | migration `011` / content repository | 真实只应用到 `010` 的 SQLite、成功/失败/重开/重复写 | 快照与状态约束成立；Entry、revision 和 P2 facts 不变 | 不 mock SQLite |
| 受控 fetch | content fetcher | 本地 fixture 的 HTML、重定向、私网策略、慢响应、错误类型和超限正文 | 每跳校验、无凭据请求、稳定 `CONTENT_*` 错误 | 使用真实 HTTP server；只注入测试地址策略 |
| 提取与清洗 | extractor | 文章页、导航噪声、恶意 HTML、相对链接、无正文 | 得到确定性安全正文或明确失败；零脚本、零子资源请求 | 不 mock Readability/jsdom/sanitizer |
| 成功提交 | content service | current revision + 抓取成功 | 短事务绑定 `baseRevisionId + extractorVersion`；重复 hash 为 `unchanged` | fetcher 可注入；repository 使用真实 SQLite |
| 失败与 revision race | content service | 抓取失败、先成功后失败、抓取期间 revision 改变 | 保留最近成功；记录失败；revision 变化返回 409 且不误绑定 | 可控 promise 协调时序；不 mock SQLite |
| HTTP 详情/命令 | `GET/POST /api/entries/:entryId/content...` | 未请求、成功、失败、有 Feed 回退、非法 Entry | response schema、状态码、request id 与正文优先级稳定 | Hono 进程内请求；service 可注入 |
| Desktop 边界 | `content` IPC/action | GET、提取、畸形 success、错误 response | action 二次解析 schema，保留 code/message/requestId，不泄漏 token/port | unit 注入 local service；不 mock schema |
| sidecar 集成 | 真实 server/app/desktop package | migration `010→011`、提取、重启后 GET | 真实 wiring、依赖打包和状态恢复通过 | 受控 HTTP fixture + 临时 SQLite |

## Acceptance Criteria

- [x] AC1（R1/R5）：真实只到 migration `010` 的文件数据库升级到 `011` 后可幂等重开；Entry、revision、阅读状态/集合/位置和基础搜索 projection 保持不变。
- [x] AC2（R2/R5）：GET 零网络零写入；显式 POST 才抓取；同 key 并发 single-flight；相同正文重试返回 `unchanged` 且不新增快照。
- [x] AC3（R3/R7）：受控 HTTP 覆盖成功、初始/重定向安全拒绝、DNS/超时、非成功 HTTP、错误类型、声明/流式超限和重定向上限，并验证没有 Cookie/Referer/Authorization。
- [x] AC4（R4）：真实 Readability/jsdom/sanitizer fixture 覆盖恶意 HTML、相对链接、导航噪声和无正文；测试证明不执行脚本、不加载任何子资源。
- [x] AC5（R5）：成功只用短事务提交；失败保留最近成功快照；current revision 在网络期间变化时返回 409 且零误绑定。
- [x] AC6（R6/R7）：Contracts、HTTP、独立 content IPC/action 对合法与关键非法数据均严格解析；GET 返回服务端统一的有效正文来源和提取状态。
- [x] AC7（R1/R6）：本任务不修改共享 ArticlePane/Sidebar/EntryList，不创建未挂载 UI 或不可用按钮；父任务可只通过公开 content action 完成最终 UI 集成。
- [x] AC8：server/contracts/desktop 最窄测试与 typecheck、sidecar build、desktop package 与 packaged E2E、`bun run check`、`bun run check:residue`、`git diff --check` 全部通过。

## Out of Scope

- 自动后台正文抓取、自动重试、定时更新监测、批量全库抓取或无 RSS 网站监测。
- AI 摘要、翻译、解释、问答、embedding、向量索引和 P4/P5 模型调用。
- 更新 migration `009` 基础搜索 projection 或实现 P3 进阶搜索；检索任务只消费本任务稳定的快照模型。
- 修改 revision identity、Feed transaction、原始 Entry 内容、阅读状态、用户备份格式或共享阅读工作台 UI。
- 浏览器执行 JavaScript、登录态页面、Cookie/账号会话、反爬绕过和 headless browser 渲染。
