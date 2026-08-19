# 公共 Agent 契约与 MCP Tool 核心

## 目标

交付父任务首个可独立验证的基础切片：冻结公共 Agent 能力契约，新增真实 `@agent-collab/mcp` sidecar，并通过同一个 Streamable HTTP endpoint 暴露三个 Reading tools。该切片必须通过现有认证业务 API 与临时 SQLite 完成“未读 → 已读 → 回读 → 未读 → 回读”闭环，为后续 Desktop 生命周期、CLI、设置 UI 与 Skill 提供唯一公共语义。

父任务：`08-10-client-capability-api-cli-mcp`。

依赖：无。本子任务完成并冻结 contracts、事件与 MCP server 入口后，父任务中的 Desktop、CLI 和 UI 子任务才能消费。

## 需求

- C1：`@agent-collab/contracts` 新增严格、带版本的 MCP 配置、生命周期、错误、sidecar ready/failure 事件、Agent 能力 descriptor、三个 tool 输入/输出和公共错误信封 schema。未知字段、非法端口、非法状态组合、空 ID 与不一致结果必须被拒绝。
- C2：公共 registry 以确定顺序只包含 `reading.list_unread_entries`、`reading.mark_entry_read`、`reading.mark_entry_unread`，并固定映射到 `reading_list_unread_entries`、`reading_mark_entry_read`、`reading_mark_entry_unread`。每项能力携带说明与 `read` 或 `reversible-write` 风险元数据。
- C3：新增真实 workspace 包 `@agent-collab/mcp`。它只依赖 contracts、官方 MCP SDK/Hono 和通用运行时包；不得导入 server repository、server 私有模块、Desktop IPC、Renderer action 或直接访问 SQLite。
- C4：MCP sidecar 只绑定 `127.0.0.1`，端口由严格环境配置传入；内部业务 base URL 与现有 `LOCAL_API_TOKEN` 只通过子进程环境进入内部 HTTP client，不得出现在 argv、ready/failure 事件、tool 结果、公共错误或日志中。
- C5：MCP handler 使用官方 TypeScript SDK v2，以同一入口服务 `2026-07-28` 现代无会话协议和 stateless `2025-11-25` legacy 协议。现代客户端通过 `server/discover`，legacy 客户端通过 `initialize`；首版不提供 stdio、旧 HTTP+SSE、resources、prompts 或 session store。
- C6：Host/Origin 防护必须接受合法 loopback Host、缺少 Origin 的原生客户端和可解析的 loopback Origin；malformed、opaque `null` 或非 loopback Origin 返回 403。配置不得允许绑定 LAN、`0.0.0.0` 或 `::`。
- C7：未读列表输入只接受 `limit?`、`cursor?`、`includeContent?`。`includeContent` 默认 `false`；默认结果只返回闭环所需元数据、分页游标与五类 Reading counts，不得携带 summary、HTML 或 text。
- C8：`includeContent: true` 通过现有只读正文详情 API 返回当前已持久化的 effective content。真实来源为 `none` 时返回 `contentAvailable: false`；正文详情失败时整个 tool 显式失败。不得调用正文抽取、联网或写入正文快照，也不得用 summary 伪装正文。
- C9：两个写入 tool 只接受严格 `{ entryId }`，分别调用现有单 Entry `mark-read` 与 `mark-unread` command。成功返回业务 API 已确认的阅读状态与 counts；重复调用保持 repository 现有幂等语义，不虚构 `affected`。
- C10：内部 HTTP client 必须注入现有 Bearer token、传播 request id、使用 contracts 校验所有成功/失败响应，并显式拒绝非 JSON 或 malformed 成功响应。业务服务不可用、Entry 不存在、非法 cursor 和正文详情失败都不得转换为空成功。
- C11：MCP tool 失败设置 `isError: true`，在 `structuredContent` 中返回机器可读稳定错误信封；文本内容只渲染同一已校验结果。公共错误与日志不得包含 Entry id、文章数据、内部 URL/token、数据库/配置路径或原始 Error 序列化。
- C12：sidecar 只有在真实监听成功后才输出独立类型化 ready 事件。配置、依赖、监听或启动失败必须输出类型化 failure 事件后退出；端口冲突固定为 `MCP_PORT_IN_USE`，不得改用随机端口或开发 fallback。
- C13：sidecar 每行输出一个结构化 JSON 日志，覆盖启动、ready、关闭、请求完成、`tools/list`、`tools/call` 与失败；至少包含时间、级别、scope、event、requestId、callerKind、capability/tool、结果或稳定错误码和耗时。不得记录请求/响应 body、tool 参数或用户内容。
- C14：本子任务不实现 Electron 生命周期与配置存储、Settings/左栏、CLI 命令或用户 Skill；只交付后续子任务可真实启动和调用的 contracts、MCP package、构建入口及验证证据。

## 可观察行为切片

| 顺序 | 公共接口 | 动作 | 预期结果 | 真实边界 / mock 边界 |
| --- | --- | --- | --- | --- |
| 1 | contracts 导出 | 解析配置、状态、事件、registry 与三个 tool schema 的合法/非法样例 | 合法结构稳定 round-trip；未知字段、非法端口、空 ID 和不一致联合类型明确失败 | 真实 Zod parse；不 mock schema |
| 2 | MCP `tools/list` | 现代与 legacy 官方 client 连接真实 loopback handler | 两种协议只返回顺序确定的三个 tool，名称、说明与输入 schema 一致 | 真实官方 SDK client/server 与 HTTP；只允许受控 client identity |
| 3 | `reading_list_unread_entries` | 在包含有正文与无正文 Entry 的临时库中分别省略、关闭和开启 `includeContent` | 默认无正文；开启后只返回真实 effective content；`none` 如实不可用；不联网、不写快照 | 真实业务 Hono API、认证 HTTP、content repository 与临时 SQLite；不 mock repository |
| 4 | `reading_mark_entry_read` | 对同一未读 Entry 调用两次，再回读未读列表与 counts | 第一次离开未读范围，第二次保持同一已读事实与计数 | 真实 MCP、业务 command、事务和临时 SQLite；不 mock 写入成功 |
| 5 | `reading_mark_entry_unread` | 对同一 Entry 调用两次，再回读未读列表与 counts | Entry 恢复未读，第二次保持同一未读事实与恢复后的计数 | 同上 |
| 6 | MCP HTTP 与内部 client 错误边界 | 发送非法 Host/Origin、malformed tool 输入、非法 cursor、缺失 Entry、malformed 内部成功响应，并让业务服务不可用 | 返回协议/业务对应的稳定失败，零伪造成功且敏感值不进入输出或日志 | 真实 HTTP、真实关闭端口与可控 malformed HTTP fixture；不 mock 成功 |
| 7 | sidecar 可执行入口 | 使用空闲端口、占用端口和非法 env 启动构建产物 | 空闲端口监听后才 ready；占用端口输出 `MCP_PORT_IN_USE`；非法配置显式失败退出 | 真实子进程与 socket；不以内存 flag 代替监听 |

## 验收标准

- [ ] Contracts 严格导出配置、六种生命周期状态、稳定错误、独立 sidecar 事件、能力 registry 与三个 tool 的输入/输出/错误 schema，并包含关键非法结构测试。
- [ ] `@agent-collab/mcp` 是可构建、可执行的真实 workspace 包，不导入 server 私有实现、不直接访问 SQLite、不包含 token 配置或外部认证占位。
- [ ] 现代 `2026-07-28` 与 stateless legacy `2025-11-25` 官方 client 都能通过同一 endpoint 发现并调用顺序确定的三个 tool；没有额外 tool、resource、prompt、stdio 或旧 HTTP+SSE。
- [ ] 默认未读查询不返回 summary/HTML/text；显式正文模式只返回真实已持久化正文或 `contentAvailable: false`，不调用抽取、不联网、不写快照。
- [ ] 真实 MCP HTTP、认证业务 API 与临时 SQLite 完成未读 → 标记已读两次 → 回读/count → 标记未读两次 → 回读/count，最终列表与计数恢复且两种写入均幂等。
- [ ] 非法输入、非法 Host/Origin、Entry 不存在、业务服务不可用、malformed 内部响应和正文详情失败都显式失败，且写入失败零副作用。
- [ ] 构建后的 sidecar 在真实监听后发送 ready；非法配置和端口冲突发送类型化 failure，`MCP_PORT_IN_USE` 可稳定识别，没有随机端口或开发 fallback。
- [ ] 生命周期、请求、`tools/list`、`tools/call` 与失败日志均为可解析的脱敏 JSON 行；针对 payload、Entry 内容、内部 URL/token 和路径的泄漏负向测试通过。
- [ ] `bun run --filter @agent-collab/contracts test`、contracts typecheck、MCP test/typecheck/build 和闭环所需 server 测试通过。
- [ ] `bun run check`、`bun run check:residue` 与 `git diff --check` 通过。

## 范围外

- Electron 启停、自动随应用启动、配置文件与 IPC。
- Settings、左栏状态与可见 UI。
- CLI parser、endpoint 优先级、命令输出与退出码。
- 用户 Skill、MCP token/OAuth/配对、客户端身份识别与持久化审计表。
- 除三个 Reading 能力之外的任何 tool，以及正文抽取能力。
