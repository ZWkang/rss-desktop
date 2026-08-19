# 本地业务事件与桌面静默同步

## 目标

让通过桌面、MCP、后续 CLI 或其他真实调用方提交的 Reading 状态变更，在同一数据库事务成功后通过本地事件流通知桌面。桌面必须静默更新计数和当前阅读范围，并保持已经打开的文章、正文滚动位置与键盘焦点不变，形成“外部 Agent 修改 → 已打开客户端立即一致”的最小闭环。

父任务：`08-10-client-capability-api-cli-mcp`。

依赖：`08-10-public-agent-contracts-mcp-core` 的真实认证业务 API、request id 传播和 Reading MCP 写入闭环完成。事件发布不得根据 caller 类型分叉；调用方只决定谁发起请求，不决定是否同步。

## 已确认事实

- MCP 的两个写入 tool 已通过带 Bearer token 的 loopback 业务 API 调用 `POST /api/reading/entries/:entryId/commands`，没有直接访问 SQLite。
- Desktop Renderer 不持有本地服务端口、`LOCAL_API_TOKEN` 或数据库路径，所有业务请求经 action → oRPC → main-process manager → loopback HTTP。
- 当前 `FeedWorkspace` 只会在自身命令成功后局部更新 `entries/openedEntry/counts`；外部 MCP 写入不会触发 Renderer 更新。
- 本地服务状态存在固定轮询，但 Reading 列表与计数没有面向外部写入的实时失效机制。
- Multica 的可见效果来自“统一 HTTP 写入口 → 数据提交 → 领域事件 → WebSocket → 前端缓存协调”，而不是 CLI 操纵浏览器或整页刷新。
- 本应用首版只需要服务端到一个本地桌面应用的单向通知；SSE 比双向 WebSocket 更符合当前真实需求。

## 需求

- R1：`@agent-collab/contracts` 定义严格 version 1 本地业务事件流契约，至少包含流 ready 帧和 Reading 状态变更帧。帧必须携带非空 `eventId`、单调正整数 `sequence`、合法时间和稳定 kind；变更帧还必须携带 request id、已确认 counts 与足以协调单篇、显式批量和范围命令的结果。
- R2：Reading 状态变更的唯一发布者属于业务服务层。单篇、显式批量和范围命令只有在 repository transaction 已成功返回后才能发布；校验失败、Entry 不存在、事务回滚或其他失败不得发布事件。重复的幂等成功仍可发布同一已确认事实，消费端必须保持幂等。
- R3：所有调用 Reading command 的来源走同一发布路径，不按 Desktop、MCP、CLI 或后台身份决定是否发布。本子任务不为尚未开放给 Agent 的 Feed、Folder、Tag、Rule、正文抽取等领域创建占位事件。
- R4：服务端新增经过现有 `LOCAL_API_TOKEN` 中间件保护的只读 SSE endpoint。连接后先发送 ready 帧，随后按提交顺序发送业务事件；SSE `id` 与 payload `eventId` 必须一致。端点不接受 token query、不绑定额外端口、不暴露数据库、内部 URL 或文章正文。
- R5：Electron 主进程的 `LocalServiceManager` 使用现有私有连接建立唯一认证事件流，严格解析 content type、SSE framing、ready 帧、event id 和 sequence。Renderer 不得直接连接 SSE，也不得获得端口或 token。
- R6：事件流是 Desktop 数据一致性的必需依赖。启动期间无法建立/验证事件流时，本地服务不得进入 ready；运行期流异常结束、序列跳跃或 payload 畸形时必须显式进入 `interrupted`，停止仍在运行的 sidecar，并让现有服务状态 UI 暴露失败。正常应用关闭产生的 abort 不得被误报。
- R7：main 进程只通过固定 IPC channel 把已经验证的业务事件发送给拥有该窗口的 Renderer；preload 暴露最小订阅/取消订阅 API，action 边界再次用共享 schema 解析。不能开放任意 channel、Electron 对象或 Node 能力。
- R8：Renderer 建立订阅后先执行一次静默事实协调，覆盖 loader 与监听建立之间的窗口。每个事件按 `eventId/sequence` 幂等消费；较旧事件或较旧本地 mutation 响应不得覆盖较新的服务端事实。
- R9：外部单篇或批量变更要立即应用服务端已确认的 Entry state 与 counts，并在后台静默重读当前范围、Feed 未读数和 Folder 未读数，以覆盖“原本不在已加载窗口、变更后新进入范围”的情况。范围命令直接触发同样的静默重读。
- R10：若外部命令让当前打开的文章离开当前列表，列表行按真实范围规则移除，但 `openedEntry`、正文内容、正文滚动位置和焦点保持不变；文章顶部状态可更新为最新确认值。成功同步不显示 toast，不进入全屏 loading，不自动选择其他文章。
- R11：静默重读必须复用当前范围、tag/search 条件、稳定分页和现有请求 generation。旧事件、旧分页、旧重读或已离开上下文的响应不得串入当前列表；失败必须形成可见错误并保留最后确认列表/正文。
- R12：首版不新增 Redis、事件持久表、跨设备同步、WebSocket、轮询 Reading 列表、自动 sidecar 重启或断流静默重连。进程重启后由新连接 ready 与当前事实重读恢复，不伪造历史事件重放。

## 可观察行为切片

| 顺序 | 公共接口 | 动作 | 预期结果 | 真实边界 / mock 边界 |
| --- | --- | --- | --- | --- |
| 1 | contracts | 解析 ready、single/batch/scope Reading change 与关键非法帧 | 合法结构稳定 round-trip；空 ID、非法 sequence、不一致 state/count payload 和未知字段失败 | 真实 Zod；不 mock schema |
| 2 | Reading service + event bus | 对真实临时 SQLite 执行成功、幂等成功和失败命令 | 成功只在 transaction 返回后发布一次；失败/回滚零事件；顺序单调 | 真实 repository/SQLite；只注入确定时钟与 ID |
| 3 | `GET /api/events` | 认证/未认证连接，随后从另一个 HTTP 请求执行 Reading command | 认证连接先 ready 再收到事件，SSE id 与 payload 一致；未认证 401；无正文/secret | 真实 Hono、HTTP stream 与临时 SQLite |
| 4 | `LocalServiceManager` | 启动真实 sidecar 并订阅事件；注入断流、畸形帧、序列跳跃和正常 stop | ready 前事件流已验证；异常显式 interrupted 并终止子进程；正常 stop 无误报 | 真实构建 sidecar/stream/socket；可控坏流 fixture |
| 5 | preload/action | main 发送合法/非法业务事件并订阅/取消 | 只固定 channel 可达；action 重新解析；取消后不再回调；非法事件显式失败 | Electron IPC 边界测试；不暴露 token |
| 6 | `FeedWorkspace` | 保持文章打开时由外部 MCP 标记已读/未读 | 计数与列表静默一致；当前正文、滚动和焦点不变；无成功 toast/整页 loading | 真实组件状态与 MCP→业务 API→事件链；不直接调用组件内部 setter |
| 7 | 并发/重连 | 本地命令在途时外部命令后提交，或 Renderer 在事件前后重建 | 后提交事实胜出；旧响应不覆盖；首次订阅重读补齐监听窗口；无重复行/计数倒退 | 受控 Promise + 真实事件顺序 |

## 验收标准

- [ ] Contracts 拥有严格、带版本的事件流 ready 与 Reading change 联合类型，并覆盖关键非法结构。
- [ ] Reading 单篇、批量和范围命令在成功 transaction 后通过同一业务事件总线发布；失败零事件，调用方类型不影响行为。
- [ ] 认证 SSE endpoint 先 ready 后按 sequence 输出事件；401、取消、序列和敏感信息负向测试通过。
- [ ] Desktop main process 独占认证流与 token；preload/Renderer 只收到已验证事件，不能构造任意 IPC channel 或读取连接详情。
- [ ] 事件流启动失败阻止 local service ready；运行期异常显式进入 interrupted 并清理 sidecar，不静默降级为轮询或旧数据。
- [ ] 外部 MCP 标记当前文章已读时，未读计数更新、未读列表行移除，但正文、滚动位置与焦点不变且没有成功 toast。
- [ ] 外部标记未读能让原本不在当前加载窗口的文章通过静默重读进入正确范围；batch/scope 结果也能协调列表和计数。
- [ ] event 与本地 mutation response 的竞态、重复事件、旧 sequence、范围快速切换和订阅建立窗口都有测试，最终以后提交事实为准。
- [ ] Contracts、Server、Desktop、MCP 相关 test/typecheck/build 通过；真实 MCP→业务 API→SQLite→SSE→Desktop 闭环通过。
- [ ] `bun run check`、`bun run check:residue` 与 `git diff --check` 通过。

## 范围外

- 为尚未暴露的 Feed、Folder、Tag、Rule、正文、搜索索引等领域提前创建事件。
- 跨设备、跨用户、多实例服务端 fanout、Redis relay、事件持久化或历史重放。
- WebSocket、Renderer 直连本地服务、token query 参数或新认证方案。
- 成功 toast、活动流、审计表、事件日志 UI、自动重启或断流静默重连。
- CLI 命令本身、MCP 设置页与左栏 MCP 状态；它们仍由父任务其他子任务拥有。
