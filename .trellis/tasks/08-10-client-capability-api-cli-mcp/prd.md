# 客户端能力 API、CLI 与 MCP 接入

## 目标

把 Agent Collab 已接通的本地业务能力整理成稳定、可验证、可控的 Agent 能力边界，使用户可以通过 CLI 或 MCP 客户端操作正在运行的桌面应用，并可以通过项目 Skill 组合原子能力完成常见工作流。

本任务是跨能力面的规划父任务，负责冻结公共能力模型、子任务边界、依赖顺序和跨入口一致性。实际交付应拆成能够独立规划、实现、检查和归档的子任务。

## 背景

- `packages/server` 已经提供运行在 loopback 上的本地 HTTP API，覆盖 Feed、Folder、Entry、阅读状态、搜索、标签、规则、重复内容和数据导入导出等真实业务能力。
- 桌面应用启动时由 Electron main 创建随机 `LOCAL_API_TOKEN`，启动 Bun sidecar，并通过认证后的 `LocalServiceManager.request()` 调用本地 API；端口和 token 当前只保存在 Electron main 内存中。
- Renderer 当前通过类型化 IPC 调用 Electron main，再由 main 访问本地 API。Renderer 不持有端口、token、数据库路径或 server 私有实现。
- `packages/cli` 已交付三个 Reading 命令、机器可解析输出、稳定退出码和官方 MCP client；命令语义由 CLI command core 唯一拥有。
- `packages/mcp` 已交付 Streamable HTTP server、三个 Reading tools、现代/legacy 协议兼容、Host/Origin 防护和脱敏结构化日志。
- `packages/server` 已有按行输出 JSON 的结构化 logger 与 HTTP request logger；Electron 的本地 sidecar manager 在 ready 后会把子进程 stdout/stderr 转发到桌面主进程，因此 MCP 日志应沿用这条可观测性模型，而不是另建持久化审计系统。
- 现有 `readingEntriesResponseSchema` 中的 `ReadingEntry` 会携带 feed 的 `summary`、`contentHtml` 与 `contentText`；同时 server 已有只读正文详情接口和会联网、落库的独立正文抽取接口。Agent 查询不能直接透传完整 ReadingEntry，必须按显式内容参数投影返回字段并保持“读取已有正文”与“触发正文抽取”的边界。
- Desktop 当前没有通用 Settings 持久化层；首版 MCP 只需要持久化启用状态和端口，不引入凭证存储。
- MCP 当前稳定协议版本为 `2026-07-28`，采用无会话的现代请求模型；官方 TypeScript SDK v2 的同一 server entry 还能以 stateless legacy 模式兼容 `2025-11-25` 客户端，client `versionNegotiation: auto` 会优先 `server/discover` 并在对端仅支持旧协议时回退 `initialize`。
- 部分桌面动作属于 Electron 原生边界，例如文件选择、保存对话框、外链、窗口、主题和语言；它们不天然等同于可由无人值守 Agent 安全调用的业务 API。

## 当前交付状态

- 已完成并归档：公共 Agent 契约与 MCP core、本地业务事件与 Desktop 静默同步、CLI command core 与 MCP adapter。
- 尚未交付：Electron 管理 MCP sidecar 的完整生命周期与配置事务、Settings/左栏 MCP 状态入口、组合三个原子能力的产品 Skill。
- 因上述缺口仍直接阻断 R4、R9、R14、R17-R21、R28-R30 与对应验收项，父任务保持 `in_progress`，不能仅因已登记的三个子任务全部归档而标记完成。

## 需求

- R1：定义一份由产品维护的公共能力清单。每项能力至少具有稳定 ID、用途说明、输入/输出契约、读取或写入风险、当前可用性和真实执行入口；CLI、MCP 和后续 Skill 不得各自重新定义同一业务语义。
- R2：只把当前已接通且具备真实成功/失败边界的能力暴露给 Agent。不得为尚未实现的客户端按钮、路线图能力或未来工作流创建占位命令、占位 MCP tool 或固定成功输出。
- R3：CLI 和 MCP 必须调用同一公共能力边界，并产生与桌面应用一致的业务结果和稳定错误；不得复制 server repository、直接读写 SQLite 或绕过现有契约。`@agent-collab/cli` 拥有唯一 command core、业务 client、Reading handlers 与 CLI 语法；MCP 进程内调用 CLI handler，只保留协议适配。用户 CLI 作为 MCP client 连接桌面管理的 Streamable HTTP endpoint，不额外开放第二套外部 REST Agent API。
- R4：桌面应用启动时同步管理 MCP server 的启动、ready、运行中断和关闭状态。`ready` 只表示 MCP server 已成功绑定配置的 loopback 端口并正在监听请求，不表示已有外部 MCP 客户端连接、保持会话或正在调用；MCP 进程失败必须显式可见，不能静默报告为 ready。
- R5：外部 CLI/MCP 访问不得获得数据库路径、Electron IPC 权限或通用本机代码执行能力。首版 Agent 入口不提供 token 或其他客户端凭证校验，只允许绑定 `127.0.0.1` 并校验 `Origin`；无认证模式的风险必须在设置、CLI help 和连接信息中显式说明，不能把 loopback 或固定端口表述为身份认证。
- R6：读取能力、可逆写入、高影响写入和桌面原生动作必须有明确的风险等级。首版 `mark-read` / `mark-unread` 是低风险可逆写入，不需要预览或桌面弹窗确认；未来高影响写入仍必须单独规划预览、确认、幂等键和审计，不能继承本任务的免确认规则。
- R7：CLI 面向人和 Agent 同时提供稳定命令结构、机器可解析输出、非零失败退出码和可诊断错误；帮助文本只列出真实可用命令。
- R8：MCP 暴露原子业务 tools，并保留稳定 schema、业务错误、风险元数据和调用入口。首版只能区分 `mcp` 与 `cli` 入口，不能声称已识别具体客户端身份。MCP tool 不承担长篇工作流编排。
- R9：Skill 只组合已经存在的 CLI/MCP 原子能力，说明适用场景、前置条件、确认点、失败处理和验收结果；Skill 不绕过权限，也不把未接通能力写成可用。
- R10：不同入口对同一能力的输入约束、输出语义、副作用和错误代码必须可交叉验证。敏感连接材料、文章正文和用户数据不得进入普通日志、错误文本或任务产物。
- R11：父任务至少拆分为公共能力/API 边界、CLI 适配、MCP server 生命周期与 transport、Skill 组合与使用说明四类独立交付；任何依赖关系必须写入子任务产物，不能只靠父子树位置暗示。
- R12：首版不追求覆盖全部客户端操作，只交付一条经过挑选的最小 Agent-safe 闭环，同时验证公共能力、CLI、MCP 和 Skill 四个入口层。未进入该闭环的现有客户端能力不得提前出现在帮助、tool list 或 Skill 中。
- R13：首条闭环固定为“查询未读文章 → 将一篇文章标记为已读 → 回读确认其离开未读范围且计数变化 → 将该文章标记回未读 → 回读确认范围与计数恢复”。重复执行同一状态命令必须保持业务状态幂等，不能重复扣减或增加计数。
- R14：首版 MCP transport 固定为 Streamable HTTP。Electron main 在桌面应用启动时启动独立 MCP sidecar，确认 ready 后才报告可连接，并在退出时关闭；MCP sidecar 只绑定 `127.0.0.1`，使用官方 SDK 的 localhost Host/Origin 防护，并以同一 handler 服务当前 `2026-07-28` 现代协议与 stateless `2025-11-25` legacy 协议。stdio transport 与旧 HTTP+SSE 不进入首版。
- R15：现有 Electron main → 业务 sidecar 的随机 `LOCAL_API_TOKEN` 内部边界必须保留；取消首版外部凭证校验不等于移除现有业务 API 认证，也不得把该内部 token 暴露给 CLI、MCP 客户端或 Renderer。
- R16：CLI、MCP 和 Skill 调用 `mark-read` / `mark-unread` 时直接执行，不弹确认、不要求额外确认参数；成功必须返回真实状态与 counts，失败必须零副作用并返回稳定错误，Skill 通过后续读取验收结果。
- R17：MCP 使用稳定 URL `http://127.0.0.1:<port>/mcp`。默认端口固定为 `49051`，用户可以在设置页修改为合法的非特权 TCP 端口；端口被占用时必须返回稳定的 `MCP_PORT_IN_USE` 状态，不得静默改用随机端口。端口号不作为安全机制。
- R18：现有 Settings“高级”分区增加“MCP 服务”配置，至少提供启用开关，并展示生命周期状态、当前 endpoint 和端口输入。MCP 默认启用；关闭后 Electron 必须停止 MCP sidecar 并报告 `disabled`。首版设置页不出现 token 输入，并持续显示“仅限本机但未认证，本机其他进程可调用”的风险提示。
- R19：首版明确不提供 MCP token、Bearer 校验、OAuth、客户端配对、客户端身份识别、自动签发或按客户端撤销；不得为这些能力创建配置字段、环境变量、占位 UI、占位错误码或假校验。现有业务 sidecar 的内部 `LOCAL_API_TOKEN` 仍按 R15 保留，二者不可混淆。
- R20：端口或启用状态不随输入自动生效。用户通过“保存并重启 MCP 服务”显式提交；启用时 Electron 受控停止旧 MCP sidecar、以新配置启动并等待 ready，关闭时只停止 sidecar。修改配置不要求重启整个桌面应用，失败时保留明确失败状态，不静默切回旧配置或随机端口。
- R21：主工作区左侧栏固定底部在现有本地业务服务状态之外，增加独立的 MCP 服务状态入口，不得替换或复用 `ServiceStatusBadge`。至少区分 `disabled`、`starting`、`ready`、`restarting`、`failed` 与 `interrupted`，对应用户文案为“未启用”“启动中”“已就绪”“重启中”“启动失败”“服务中断”；“已就绪”只代表 MCP 服务端正在监听，首版不展示或推断外部客户端的连接状态。设置页与左栏必须消费同一状态契约，不能分别猜测状态。
- R22：MCP sidecar 必须输出脱敏的结构化日志，至少覆盖进程启动、ready、重启、关闭、异常退出、入站请求完成、`tools/list`、`tools/call` 及 tool 调用失败。每条调用日志至少包含时间、级别、scope、event、requestId、capability/tool ID、结果或稳定错误码和耗时；不得记录原始请求/响应体、文章标题或正文、数据库路径及其他用户内容。首版不新建持久化审计表或审计 UI，日志沿用 sidecar stdout/stderr → Electron 主进程的可观测性通道。
- R23：首版 CLI 必须使用官方 SDK v2 的 Streamable HTTP client 与 `versionNegotiation: auto` 连接同一个 `http://127.0.0.1:<port>/mcp` endpoint；对当前 server 走 `server/discover` 现代路径，对仅支持 `2025-11-25` 的兼容 server 回退 `initialize`，随后通过 `tools/list` 与 `tools/call` 执行能力。CLI 复用相同 tool schema、业务错误和 MCP 结构化日志；MCP 服务被停用、尚未 ready、端口配置不一致或协议不兼容时必须显式失败并返回非零退出码，不能绕行现有业务 sidecar或启动隐藏备用服务。
- R24：CLI endpoint 解析优先级固定为显式 `--endpoint`、`AGENT_COLLAB_MCP_URL` 环境变量、默认 `http://127.0.0.1:49051/mcp`；设置页修改端口后，用户或 Agent 必须通过前两种方式显式指向新 endpoint，不做隐式扫描或随机端口发现。首版 CLI 不读取或接受任何 MCP token 参数、环境变量或凭证文件。
- R25：首版未读查询提供显式 `includeContent` 参数，默认 `false`。默认响应只返回闭环需要的文章 ID、标题、来源标识、作者、发布时间、阅读状态、分页游标与阅读计数，不得因复用现有 `ReadingEntry` 契约而意外携带 `summary`、`contentHtml` 或 `contentText`；`includeContent: true` 时才附加已有正文及其来源状态。CLI 与 MCP 必须使用同一参数语义，MCP 日志无论该参数为何值都不得记录正文。
- R26：`includeContent: true` 只能读取并返回当前已持久化的 effective content；正文不存在时必须返回明确的 `contentAvailable: false` 与真实来源状态，不能在查询过程中自动调用联网正文抽取、写入正文快照或用摘要伪装正文。正文抽取属于独立的有网络和持久化副作用能力，不进入首版公开工具集。
- R27：首版公共 registry 只发布 `reading.list_unread_entries`、`reading.mark_entry_read` 与 `reading.mark_entry_unread` 三项能力；MCP tool 名分别为 `reading_list_unread_entries`、`reading_mark_entry_read`、`reading_mark_entry_unread`，CLI 命令分别为 `agent-collab reading list-unread`、`agent-collab reading mark-read <entry-id>`、`agent-collab reading mark-unread <entry-id>`。不得额外发布通用 `set-read-state`、正文抽取或其他阅读命令；MCP `tools/list` 和 CLI help 分别承担真实能力发现，不再增加占位的 capability-list tool。
- R28：MCP sidecar 在运行中意外退出后必须立即进入 `interrupted`，记录脱敏的退出码、signal、阶段与错误，不自动重新拉起、不进入隐藏重试或退避循环。用户只能通过设置页的显式重启操作恢复服务；手动重启期间显示 `restarting`，成功监听后回到 `ready`，再次失败则进入 `failed` 并保留本次失败原因。
- R29：左栏 MCP 服务状态入口必须可点击，并直接导航到 Settings 的“高级 / MCP 服务”配置卡；左栏只展示同一真实状态，不提供启用、停用、保存或重启快捷操作。所有生命周期变更集中由设置页提交，避免两处按钮产生竞态或不同错误反馈。
- R30：MCP 配置采用事务式提交。端口格式或范围校验失败时不停止当前服务、不写入配置；候选配置通过静态校验后，Electron 停止旧 sidecar 并尝试启动候选配置，只有候选服务真实进入 `ready` 才原子持久化为最后成功配置。启动失败时保持 `failed`、保留当前设置页面内的未提交候选值且不自动恢复旧服务；候选服务已经 `ready` 但配置写入失败时，必须停止候选 sidecar，进入 `failed/MCP_CONFIG_WRITE_FAILED`，不自动恢复旧服务且不覆盖最后成功配置。应用重启后只加载最后一次成功配置。停用操作在 sidecar 成功停止后持久化 `enabled: false`。
- R31：来自 Desktop、MCP、CLI 或其他真实调用方的 Reading 状态写入必须在同一业务事务成功后发布严格、可排序的本地领域事件。Electron main 通过现有内部 Bearer 连接订阅认证 SSE 并经固定 IPC 通知 Renderer；外部 mark-read/mark-unread 要静默更新列表与计数，同时保持当前文章、正文滚动和焦点，不显示成功 toast。事件流失败必须显式进入本地服务 failed/interrupted，不能静默退化为 Reading 轮询或旧数据。
- R32：完成首个 Reading 三工具切片后，子任务 `08-20-cli-feed-create-delete` 可以按独立规划门扩展公共 registry，增加 `feed.create` 与 `feed.delete`。该扩展必须复用 CLI-owned command core 与 MCP adapter，并单独满足网络写入、破坏性删除、预览/确认、幂等回执和完整 SQLite 派生数据清理；R27 的三工具限制只约束已经完成的首个 Reading 切片。

## 初始任务图

| 交付项 | 职责 | 依赖 |
| --- | --- | --- |
| 公共能力与 Agent API | 冻结能力 registry、跨入口契约、连接发现、localhost 边界、风险等级与审计边界 | 所有后续入口的前置依赖 |
| CLI 适配 | 作为 MCP client 连接正在运行应用的同一 Streamable HTTP endpoint，提供稳定人类/机器输出和真实退出码 | 依赖公共能力/API、MCP tool 契约与连接配置 |
| MCP server | 随桌面生命周期启动，向 MCP 客户端暴露原子 tools 和显式状态 | 依赖公共能力/API、连接发现与 transport 决策 |
| MCP 设置与状态入口 | 在现有 Settings 高级分区配置启用状态与端口，展示无认证风险提示，并在左侧栏展示同一真实生命周期状态 | 依赖 MCP 配置契约与 sidecar 生命周期；MCP/CLI E2E 依赖该设置结果 |
| 本地业务事件与桌面静默同步 | Reading transaction 后领域事件、认证 SSE、main-process 私有订阅、固定 IPC 与 Renderer 静默事实协调 | 依赖公共能力/API 与真实 MCP 写入；CLI/MCP 可见闭环的桌面一致性前置依赖 |
| Skill 组合 | 用 CLI/MCP 原子能力描述可复用 SOP、确认点和验收方式 | 依赖至少一个可用的 CLI/MCP 端到端切片 |

## 首条验证闭环

| 步骤 | 被测公共能力 | 动作 | 可观察结果 | 真实边界 / mock 边界 |
| --- | --- | --- | --- | --- |
| 1. 读取初始状态 | 未读 Entry 列表能力 | 以 `unread` scope 查询一页 Entry，分别验证默认投影与显式正文参数 | 默认返回至少一条受控 fixture Entry 的元数据及初始 reading counts 且不含正文；显式请求时附加真实已有正文 | 真实本地 HTTP、真实临时 SQLite 与真实 content repository；不 mock repository |
| 2. 可逆写入 | 单篇标记已读能力 | 对目标 Entry 执行 `mark-read` | 返回该 Entry 的已读状态与更新后 counts；重复执行不重复改变计数 | 真实 command service/transaction；不 mock 写入成功 |
| 3. 回读验收 | 未读 Entry 列表与 counts 能力 | 重新查询同一 scope | 目标 Entry 不再属于未读结果，未读计数按真实状态减少 | 真实查询投影；不使用客户端乐观状态作为验收 |
| 4. 恢复状态 | 单篇标记未读能力 | 对同一 Entry 执行 `mark-unread` 后再次查询 | 目标 Entry 恢复到未读结果，计数恢复；重复执行保持幂等 | 真实 command service/transaction；不直接修改 SQLite |

CLI、MCP tool 和首条 Skill 必须映射到这组公共能力，并能以同一 fixture 交叉验证结果与错误语义。

## 初始可观察行为切片

首版只从下表选择支撑上述闭环所需的最少切片。

| 切片 | 被测公共接口 | 动作 | 预期结果 | 真实边界 / mock 边界 |
| --- | --- | --- | --- | --- |
| CLI 读取 | `agent-collab <resource> <read-command> --json` | Agent 查询当前应用中的数据 | CLI 通过 MCP initialize/`tools/call` 获得结果，stdout 返回契约化 JSON，成功退出 0；应用未运行、MCP 未启用、地址错误或协议不兼容时 stderr 可诊断且非零退出 | 真实 CLI 进程连接真实 MCP sidecar；不直接导入 repository 或绕行私有业务 API |
| 未读内容投影 | 未读查询的 `includeContent` 参数 | 省略参数、传 `false`、传 `true` 并翻页 | 省略或 `false` 时不返回 summary/HTML/text；`true` 时按稳定契约返回已有正文与来源状态；无正文时返回 `contentAvailable: false`，不触发网络或落库，游标和 counts 语义不变 | 使用包含正文与无正文 Entry 的真实临时数据库，并监测无外部 fetch/快照写入；不通过 fixture 预先拼出 Agent 响应 |
| CLI 写入 | CLI 写命令 | Agent 提交首版阅读状态变更 | 直接执行一次并返回真实结果；输入非法时零副作用失败 | 真实临时 SQLite 与真实 HTTP；不 mock 写入成功 |
| CLI 连接配置 | `--endpoint`、`AGENT_COLLAB_MCP_URL` | 分别验证默认地址、自定义地址与错误地址 | endpoint 按固定优先级解析；错误地址显式非零退出；CLI 不包含 token 参数、环境变量读取或凭证文件路径 | 启动真实 MCP sidecar 并捕获 CLI 输出；不 mock 连接成功 |
| MCP 生命周期 | desktop-managed MCP status / transport | 启动、关闭桌面或让 MCP 子进程异常退出 | MCP server 成功绑定 loopback 端口并监听后进入 ready；桌面退出时关闭；异常退出形成显式 unavailable/interrupted 状态；ready 不代表存在外部客户端连接 | 真实打包 Electron 与真实子进程；不以 in-process fake 代替生命周期 |
| MCP 中断恢复 | MCP sidecar manager 与设置页重启动作 | 让 ready sidecar 异常退出，观察一段时间后再手动重启 | 退出后稳定停留 `interrupted` 且没有新子进程；手动重启显示 `restarting`，监听成功后才进入 `ready`，失败则进入 `failed` | 真实子进程 PID 与退出事件；不以计时器 mock 代替进程生命周期 |
| MCP tool 调用 | MCP `server/discover` 或 legacy `initialize`、`tools/list` 与 `tools/call` | 现代与 legacy MCP 客户端发现并调用一项能力 | 两种协议时代暴露同一稳定 tool schema，结果/错误与 CLI 语义一致；tool list 顺序确定 | 真实 MCP 协议协商和调用；业务下游使用受控真实 fixture |
| 最小工具面 | 公共 registry、MCP `tools/list`、CLI help | 枚举首版公开能力 | 三个入口只出现未读列表、单篇标记已读、单篇标记未读；不存在 `set-read-state`、正文抽取或其他占位能力 | 解析真实 registry、真实 MCP 响应与真实 CLI help；不维护测试专用清单 |
| MCP 结构化日志 | MCP sidecar stdout/stderr | 启动服务并完成成功、业务失败和非法 Origin 的 tool 调用 | 每次调用产生可关联的脱敏结构化事件，包含结果或稳定错误码与耗时；原始 payload 和用户内容均不出现 | 捕获真实 MCP sidecar 输出并解析 JSON；不以测试桩声称日志已写入 |
| 桌面静默同步 | 已打开 Desktop + 外部 MCP 写入 | 外部将当前文章标为已读再恢复未读 | 列表、计数和顶部状态随提交事实更新；正文、滚动、焦点保持且无成功 toast；事件断流显式中断服务 | 真实 MCP→业务 API→SQLite→认证 SSE→Electron IPC→Renderer；不直接调用组件 setter |
| MCP 设置 | Settings 高级分区的 MCP 服务配置 | 启用/停用，修改端口，并点击“保存并重启 MCP 服务” | 有效配置通过受控停止/启动生效；非法端口和端口冲突显式可见；界面持续提示首版无客户端认证 | 真实 Electron main 配置边界与真实 sidecar；不把 React state 当持久化成功 |
| MCP 配置提交 | 最后成功配置、设置页候选值与 sidecar 状态 | 分别提交非法端口、被占用端口、可用端口、模拟 ready 后写入失败和停用状态，再重启应用 | 非法端口不停止旧服务；启动失败不覆盖最后成功配置且不自动恢复旧服务；ready 后才原子提交；写入失败停止候选服务并进入 `failed/MCP_CONFIG_WRITE_FAILED`；应用重启加载最后成功配置；停用在成功停止后持久化 | 真实临时配置文件、真实端口监听与真实应用重启；不以 React state 或内存对象代替持久化结果 |
| MCP 左栏状态 | 主工作区左栏固定底部 MCP 服务状态入口 | 启动、重启、停用或让 sidecar 异常退出 | 左栏与设置页一致显示 `disabled/starting/ready/restarting/failed/interrupted`；“已就绪”仅在服务端实际监听后出现，不声称已有客户端连接，且不覆盖本地业务服务状态 | 真实 IPC 状态轮询或订阅；不由按钮点击后的本地 React 状态伪造 |
| MCP 左栏导航 | 左栏 MCP 服务状态入口 | 在任一生命周期状态点击入口 | 打开 Settings 并直接选中“高级 / MCP 服务”；左栏不存在启停或重启快捷按钮 | 真实路由/设置状态；不以测试内直接渲染目标卡片代替导航 |
| Skill 编排 | 项目 Skill 指令与引用的 CLI/MCP 接口 | Agent 按 Skill 完成首条多步用例 | 每一步可观察，首版可逆写入无需弹窗，最终状态由真实读取能力验收 | 真实 CLI/MCP；不以文档示例输出冒充执行结果 |

## 验收标准

- [x] 首版只发布经确认的最小闭环能力集；每项能力都有稳定公共契约、风险等级、真实执行入口和关键非法输入测试，其余能力不出现在任何公开入口。
- [x] 公共 registry 只包含三个已确认能力；MCP `tools/list` 与 CLI help 分别只映射 `reading_list_unread_entries`/`list-unread`、`reading_mark_entry_read`/`mark-read`、`reading_mark_entry_unread`/`mark-unread`，没有通用 set-state、正文抽取或占位命令。
- [x] 未读查询、标记已读、回读确认、标记回未读和最终回读恢复通过真实 HTTP 与临时 SQLite 验证；重复状态命令不重复改变计数。
- [x] 未读查询省略 `includeContent` 或设为 `false` 时不泄露 summary/HTML/text；设为 `true` 时只返回契约化的已有正文和来源状态，无正文时明确返回不可用且不发起网络请求、不写入快照、不用摘要伪装正文；CLI/MCP 的分页、计数与错误一致，正文从不进入 MCP 日志。
- [x] CLI 作为真实 MCP client 连接与外部客户端相同的 Streamable HTTP endpoint，并复用同一 tool schema、日志、成功结果、副作用和业务错误；不存在第二套外部 REST Agent API 或私有业务 sidecar 绕行路径。
- [ ] 桌面应用能真实管理本地 API 与 MCP server 的启动、ready、中断和关闭，不留下孤儿进程。
- [ ] ready 的 MCP sidecar 意外退出后进入 `interrupted` 并保持不自动重启；退出原因可诊断，设置页显式重启形成 `restarting → ready|failed`，过程中不存在隐藏重试或额外子进程。
- [ ] 默认 endpoint 为 `http://127.0.0.1:49051/mcp`；首版不校验客户端凭证，只能通过 `127.0.0.1` 访问并校验 `Origin`，数据库路径、内部 `LOCAL_API_TOKEN` 和 Electron 私有 IPC 均不可用；设置、CLI help 和连接信息明确提示本机其他进程可直接调用。
- [ ] Settings 高级分区展示真实 MCP 状态与 endpoint，并能启用/停用和保存合法端口；首版没有 token UI。“保存并重启 MCP 服务”只重启 MCP sidecar，非法端口、端口冲突和应用失败不得显示为已保存或 ready。
- [ ] MCP 配置只在候选 sidecar 真实 ready 后原子提交；非法输入不停止当前服务，启动失败保持 failed、保留页面候选值、不自动恢复旧服务且不污染最后成功配置；候选 ready 后若配置写入失败，候选服务被停止并进入 `failed/MCP_CONFIG_WRITE_FAILED`，同样不恢复旧服务、不污染最后成功配置；重启应用加载最后成功配置，成功停用则持久化 disabled。
- [ ] 左侧栏在现有本地业务服务状态之外持续展示同一 MCP 生命周期状态；`disabled/starting/ready/restarting/failed/interrupted` 均有可观察文案，只有服务端实际绑定 loopback 端口并监听后才显示“已就绪”，且不将 ready 表述为“已连接”；快速重启或迟到响应不能让旧状态覆盖新状态。
- [ ] 点击左栏 MCP 状态入口会导航到 Settings“高级 / MCP 服务”，任一状态下行为一致；左栏没有启停、保存或重启按钮，设置页是唯一生命周期控制面。
- [x] `mark-read` / `mark-unread` 无需预览或确认即可执行，重复调用保持幂等，输入非法或执行失败时零副作用；其他写入能力没有借此进入首版。
- [x] CLI 提供机器可解析输出和稳定非零错误码；MCP 完成真实 `2026-07-28` `server/discover`/tools 路径与 `2025-11-25` legacy `initialize`/tools 兼容验证，两个时代的三个 tool schema、顺序、结果和错误一致。
- [x] CLI endpoint 按 `--endpoint` > `AGENT_COLLAB_MCP_URL` > 默认地址解析；CLI 不存在 MCP token 参数、环境变量读取或凭证配置路径。
- [x] MCP 生命周期与 tool 调用均产生可解析的结构化日志；成功、业务失败和非法 Origin 可通过 requestId 关联，且针对原始 payload、文章内容与数据库路径的负向泄漏测试通过。
- [ ] 至少一个 Skill 用真实 CLI/MCP 原子能力完成端到端工作流，且没有占位能力或模拟成功路径。
- [ ] Contracts、Server、CLI、Desktop 的最窄测试与类型检查通过；涉及打包生命周期的行为通过真实 package/E2E。
- [ ] `bun run check`、`bun run check:public-hygiene` 和 `git diff --check` 通过。

## 范围外

- 允许 Agent 任意调用 Renderer DOM、Electron IPC、shell 或数据库。
- 为所有客户端按钮自动生成一一对应的 CLI 命令或 MCP tool。
- 云端远程访问、局域网暴露和多用户协作。
- stdio MCP gateway、旧 HTTP+SSE transport 和自定义 transport。
- 单独面向 CLI 的 REST Agent API、CLI 直连业务 sidecar或 CLI 自动启动隐藏备用 MCP 服务。
- MCP token、Bearer 校验、CLI 凭证参数或环境变量、OAuth、客户端配对、自动签发、客户端身份识别、授权和撤销。
- 自动扫描本机端口或将连接凭证持久化到 CLI 自有配置文件。
- 持久化业务操作审计表、审计历史查询、审计 UI 和长期日志保留策略。
- MCP sidecar 崩溃后的自动拉起、重试次数、退避策略和守护进程循环。
- 通过未读查询隐式触发正文联网抽取，以及把正文抽取提前暴露为首版 MCP tool 或 CLI 命令。
- 在首个端到端切片完成前批量编写大量 Skill。
- 尚未实现的 P4 AI 阅读助手和 P5 自动工作流能力。
