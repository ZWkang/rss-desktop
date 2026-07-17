# P1 条件请求与抓取诊断

## Goal

让重复刷新从“每次完整下载后看有没有新增行”升级为符合 HTTP 缓存语义、可诊断且不会并发重复执行的可靠抓取。用户和后续调度器必须能够明确区分 HTTP 304、完整响应但没有新条目、新增条目、网络失败和解析失败。

这是 P1 收口任务树中的第一个实施子任务；后续后台调度依赖本任务建立的条件请求、刷新结果和并发控制。

## Confirmed Facts

- 当前 `fetchFeedDocument()` 每次发送普通 GET，只返回最终 URL、正文和 content type，不接收或返回 ETag、Last-Modified 和 HTTP 成功状态。
- 当前 `feedFetchStatusSchema` 只有 `updated | unchanged`；`unchanged` 实际只表示插入条目数为零，无法证明上游返回 304。
- 当前 `feeds` 表只保存最近检查、最近成功和最近错误；没有缓存验证器、最近 HTTP 状态或连续失败次数。
- 当前刷新成功会更新 Feed 元数据并以 `INSERT OR IGNORE` 去重；同一稳定 `sourceKey` 的后续内容变化不会更新现有 Entry。
- 当前没有同一 Feed 的 in-flight 刷新合并；手动操作和未来调度可能同时抓取同一来源。

## Requirements

### R1 条件请求元数据

- 数据库持久化每个 Feed 最近成功响应的 ETag 和 Last-Modified；这些字段是抓取内部数据，不直接暴露给 Renderer。
- 后续刷新只在已有验证器时发送 `If-None-Match` / `If-Modified-Since`，不得伪造空请求头。
- 已存验证器只发送给本次刷新直接请求的 URL；重定向目标不继承旧资源的条件请求头，避免跨地址泄露缓存标识。重定向后的完整响应仍可建立新验证器。
- 成功的完整响应使用最新响应头替换旧验证器；响应未提供某个验证器时按明确规则清除该旧值，不能无限沿用失效值。
- 304 响应提供的新验证器替换对应旧值，未提供的验证器继续保留，避免一次合法 304 让后续刷新退化为完整下载。

### R2 刷新结果语义

- 公共刷新结果扩展为 `updated | unchanged | not-modified`。
- `not-modified` 只对应真实 HTTP 304，不读取或解析响应正文，不修改已有 Feed 内容和 Entries。
- 没有发送任何条件请求头时收到的 304 不能伪装成 `not-modified`；创建订阅或无验证器刷新必须显式返回上游 HTTP 错误。
- `unchanged` 表示上游返回可解析的完整 Feed，但没有插入新条目。
- `updated` 表示至少插入一条新 Entry；三种成功结果都更新最近检查和最近成功时间。

### R3 抓取诊断

- Feed 公共模型增加最近 HTTP 状态和连续失败次数；网络层没有 HTTP 响应时状态为 null。
- 最近 HTTP 状态只能是 `100..599` 的整数或 null；连续失败次数是非负整数，旧数据库迁移后从 0 开始。
- 网络、HTTP、格式和解析失败递增连续失败次数并保留原有稳定错误代码；任一成功结果把连续失败归零并清除最近错误。
- HTTP 304 记录状态 304；完整成功响应记录真实 2xx 状态；解析失败仍保留已经收到的 HTTP 状态。
- 不把凭据、完整查询参数、响应正文、ETag 或 Last-Modified 暴露到日志和 Renderer。

### R4 单 Feed 并发控制

- 同一进程中，同一 Feed 同时发生的刷新必须共享一个进行中的 Promise 或返回明确冲突，不能发出多个上游请求。
- 不同 Feed 可以并行刷新。
- 创建订阅与刷新继续经过相同 URL 安全、重定向、超时、体积、格式解析和存储边界。

### R5 兼容与展示

- 现有创建订阅、列表、详情、条目分页和桌面 IPC 路径保持可用。
- 桌面刷新反馈必须分别呈现“新增条目”“服务器确认没有更新”“完成检查但没有新条目”和真实失败。
- 来源详情展示最近 HTTP 状态和连续失败次数，但不得展示 ETag、Last-Modified、完整查询参数或响应正文。
- 迁移必须兼容现有数据库，并在数据库重开后继续使用持久化验证器。

## Observable Behavior Slices

| 切片 | 公开界面 | 输入或动作 | 可观察结果 | Mock 边界 |
| --- | --- | --- | --- | --- |
| 条件抓取 | `fetchFeedDocument` | 带/不带缓存验证器刷新真实 HTTP fixture | 请求头正确；200 返回正文和验证器；304 返回无正文结果 | 单元测试可注入 address policy/时钟；关键 HTTP 语义使用真实 fixture server |
| 持久化 | `FeedRepository` | 成功、304、失败后关闭并重开 SQLite | 验证器、HTTP 状态和连续失败状态准确恢复 | 不 mock SQLite |
| 服务结果 | `FeedService.refreshFeed` | 200 新条目、200 无新条目、304、网络/解析失败 | 返回三种成功状态或稳定错误，诊断同步更新 | service 单元测试可替换 fetcher；集成测试必须走真实 fetcher |
| 并发刷新 | `FeedService.refreshFeed` | 同一 Feed 两次并发调用 | 只有一次上游请求，两位调用者得到同一真实结果 | 可用受控 deferred fixture，不 mock 生产 single-flight |
| 跨进程反馈 | `POST /api/feeds/:id/refresh` → IPC → Renderer | 用户手动刷新 | UI 文案与真实结果一致，request id 和失败保持可见 | Renderer 单测 mock action；HTTP/IPC 集成不 mock contract |

## Acceptance Criteria

- [x] 首次 200 响应保存 ETag / Last-Modified，数据库重启后的下一次刷新正确发送条件请求头。
- [x] 真实 HTTP 304 不读取正文、不调用 parser、不写入 Entry，并返回 `not-modified`。
- [x] 200 且零新增返回 `unchanged`；至少一条新增返回 `updated`。
- [x] 最近 HTTP 状态和连续失败次数在成功、网络失败、HTTP 失败和解析失败时准确变化。
- [x] 成功刷新清除最近错误并把连续失败次数归零，失败不覆盖最近成功时间和有效缓存验证器。
- [x] 同一 Feed 的并发刷新只发起一次上游请求，不同 Feed 不被全局串行化。
- [x] 现有数据库可幂等迁移，重开后 Feed、Entries 和诊断均保持一致。
- [x] 桌面端能区分三种成功状态与真实失败，不出现固定成功或静默降级。
- [x] contracts、server、desktop 最窄测试以及真实 HTTP/SQLite 集成测试通过。
- [x] `bun run check` 与 `git diff --check` 通过。

## Out of Scope

- 后台调度和用户可配置刷新频率。
- WebSub。
- 网页 Feed 自动发现和 OPML。
- 跨来源近重复聚合。
- 对同一 `sourceKey` 进行内容修订追踪；该能力随 P3 更新差异单独设计。
