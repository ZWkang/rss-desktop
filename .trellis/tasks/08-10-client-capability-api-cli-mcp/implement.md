# 客户端能力 API、CLI 与 MCP 接入执行计划

## 1. 父任务规划门禁

- [ ] 用户审阅并确认父级 `prd.md`、`design.md`、子任务图和跨子任务验收门。
- [ ] 父任务不作为宽泛实现目标；每次只创建和 grill 即将执行的一个子任务。
- [ ] 每个子任务都有自己的 PRD、observable slices、`design.md`、`implement.md`、依赖说明、实现/检查 manifests 和用户启动确认。
- [ ] 每个 file-changing task 的两个 manifests 都包含 `.trellis/spec/shared/public-repository-hygiene.md`。
- [ ] 子任务启动前读取 shared 与目标 package 规范，使用独立 `feat/` 分支/worktree，不在主 checkout 并行实现。
- [ ] 根用户设计源文件 `design.md` 保持只读。

## 2. 子任务 1：公共 Agent 契约与 MCP tool 核心

依赖：无。必须先完成并冻结本子任务的契约，子任务 2–4 才能消费。

- [ ] Red：为 MCP 配置、状态、事件、能力 descriptor、三个 tool 的输入/结果、正文投影和关键非法结构增加严格契约测试。
- [ ] Red：协议集成测试以临时 SQLite 启动真实、经过认证的业务应用，再断言 modern 与 legacy MCP client 都只列出顺序确定的三个 tool。
- [ ] Red：通过真实 MCP HTTP 执行“未读 → 标记已读两次 → 回读/count → 标记未读两次 → 回读/count”，断言幂等且不存在伪造结果路径。
- [ ] Red：覆盖默认省略正文、显式返回已持久化正文、如实返回正文不可用、正文详情错误，并证明从不触发抽取或联网。
- [ ] 实现真实的新 `@agent-collab/mcp` 包，包含严格 env、官方 SDK v2/Hono handler、localhost Host/Origin 校验、类型化内部业务 client、从 registry 派生的 tool 与脱敏结构化日志。
- [ ] 构建可执行 MCP sidecar 入口，只在真实监听成功后发送类型化 ready 事件，并显式发送配置/监听 failure 事件。
- [ ] 验证 malformed tool 输入、非法 cursor、Entry 不存在、业务服务不可用、malformed 内部响应、错误 Host/Origin、端口占用、请求关联和日志泄漏负向用例。
- [ ] 最窄验证：contracts test/typecheck、MCP test/typecheck/build，以及闭环所需的 server Reading 测试。

## 3. 子任务 2：Desktop MCP sidecar 生命周期与配置

依赖：子任务 1 的稳定配置、状态、sidecar 事件契约与真实 MCP bundle。

- [ ] Red：配置存储测试覆盖首次运行默认值、损坏文件严格失败、最后成功配置原子写入、写入失败与重新打开。
- [ ] Red：manager 测试使用真实子进程/socket 覆盖启动 ready、disabled、端口冲突、超时、预期停止、崩溃后进入 interrupted 且不重启、手动重启、旧子进程迟到事件与停止超时。
- [ ] Red：事务测试证明非法候选值不改变旧进程/配置；候选启动失败会停止旧服务但不覆盖最后成功配置；候选 ready 后提交；停用先停止再提交；ready 后写入失败会停止候选服务并进入 `failed/MCP_CONFIG_WRITE_FAILED`。
- [ ] 增加仅 main 进程可用的业务连接交接，绝不进入 contracts、IPC 或 Renderer。
- [ ] 使用现有打包 Bun runtime 与真实 MCP JS 入口实现 MCP 路径解析和打包，并更新 Forge extra resources 与构建脚本。
- [ ] 实现 generation-safe `McpServiceManager`、最后成功配置存储、类型化 IPC context/handler，以及 MCP 先于业务服务退出的协调顺序。
- [ ] 确保启动失败持续可见且不破坏无关 Reading UI；不自动重启、不使用随机端口、不提供开发 fallback。
- [ ] 最窄验证：Desktop unit/typecheck/package 的资源与生命周期测试，以及真实 PID 清理检查。

## 4. 子任务 3：CLI command core、binary 与 MCP adapter 重构

依赖：子任务 1 的稳定 MCP tool registry/schema/真实协议服务，以及子任务 6 的业务事件回归。本子任务不依赖 MCP lifecycle UI。

- [ ] Red：CLI command binding 与 contracts 三项 capability 1:1；Business client/Reading handlers 从 MCP 迁入 CLI 并先完成真实 API/SQLite 闭环。
- [ ] Red：parser 测试覆盖 help/version、三个命令、严格 entry id、limit/cursor/include-content、endpoint 优先级、未知 option 和无 token 能力面。
- [ ] Red：使用构建后的 CLI 连接真实 MCP server，覆盖 modern 自动协商、可选 legacy fallback fixture、tool/业务错误、endpoint 不可用与协议不兼容。
- [ ] 冻结 stdout/stderr schema 与退出码 `0/1/2/3/4`；JSON 模式必须可被机器解析，人类模式必须从同一已校验结果派生。
- [ ] 实现官方 SDK v2 client、endpoint 解析与 registry 映射调用；无论成功还是失败都关闭 client/transport。MCP 依赖 CLI command-core 并进程内调用 handler，删除 MCP 自有 business client/executor，禁止 shell spawn。
- [ ] CLI README/help 只增加真实命令和 localhost 无认证警告，不加入未来或占位命令。
- [ ] 最窄验证：CLI test/typecheck/build，以及直接运行 `bin/agent-collab.mjs` 的 smoke test。

## 5. 子任务 4：MCP 设置与左栏状态

依赖：子任务 2 的类型化 snapshot/apply IPC 与真实生命周期状态机。

- [ ] Red：Settings 测试覆盖直接路由到高级/MCP、首次运行 snapshot、候选值编辑、不自动提交、非法端口、restarting、ready、失败后保留候选值、disabled 和无 token UI。
- [ ] Red：左栏测试覆盖六种文案、ready 措辞、与业务 badge 独立、导航、无快捷 action 和拒绝过期轮询响应。
- [ ] 使用现有 UI primitive 实现 Settings route search 契约、MCP action 与 Advanced 卡片。
- [ ] 实现固定 footer 两行 MCP 状态入口，不替换头像、数据库、业务 badge 或设置按钮。
- [ ] 在 Home 与 Settings 中独立轮询同一个真实状态；使用请求 generation，防止迟到响应覆盖新状态。
- [ ] 在打包应用中执行 E2E：默认端口 49051 进入 ready、自定义空闲端口事务、端口占用失败、停用持久化、强制崩溃后手动重启、左栏导航和无孤儿进程。
- [ ] 只从真实打包应用采集可见 UI 证据，不使用 mock 截图状态。

## 6. 子任务 5：Agent Skill 与集成闭环

依赖：子任务 1–4 和子任务 6 全部完成，并冻结公共名称、命令与桌面同步事件。

- [ ] 使用仓库 Skill 编写工作流，为 Reading 闭环创建一个聚焦的用户 Skill，不重复 Trellis 开发者 Skill。
- [ ] 记录应用/MCP ready 前置条件、明确 transport 选择、三个原子 tool/命令、`includeContent`、无认证风险、错误处理与真实回读验证。
- [ ] Skill 示例调用真实 CLI `--json` 或可用 MCP tool，绝不包含硬编码成功输出。
- [ ] 通过打包后的 Desktop，在受控真实数据库上运行 Skill 引导的闭环；验证初始/最终列表成员和 counts 完全恢复。
- [ ] 确认 help、`tools/list` 与 Skill 包含相同的三个能力，且没有抽取、高风险或占位操作。

## 7. 子任务 6：本地业务事件与桌面静默同步

依赖：子任务 1 的真实认证业务 API、request id 传播与 MCP Reading 写入闭环。

- [ ] Red：strict contracts 与真实 SQLite 服务测试覆盖 ready、entries/scope change、事务成功后发布、失败零事件和 sequence。
- [ ] 实现经过现有 Bearer auth 的 SSE endpoint；Electron main 独占连接/token，并把已验证事件通过固定 IPC 发送给 Renderer。
- [ ] 将事件流纳入 LocalServiceManager ready/interrupted 生命周期；断流、畸形 payload 或 sequence gap 显式中断并清理 sidecar，不自动重连或退化轮询。
- [ ] Renderer 静默协调外部单篇/批量/范围状态变更：更新 counts/list/topbar，后台重读当前范围，保持正文、滚动和焦点且无成功 toast/loading。
- [ ] 真实 MCP→业务 API→SQLite→SSE→Desktop 闭环与事件/本地响应竞态、范围切换、订阅窗口测试通过。

## 8. 父任务集成门禁

- [ ] 联合检查子任务 diff，确保 contracts 所有者唯一、没有跨包私有导入、没有重复的 tool/CLI 语义。
- [ ] Modern `server/discover` 与 legacy `initialize` 对同一组顺序确定的三个 tool 通过兼容验证。
- [ ] 使用临时 SQLite 的真实 MCP/CLI 闭环测试通过，counts 保持幂等。
- [ ] 结构化生命周期/tool 日志通过正文、路径和内部 token 泄漏负向检查。
- [ ] Desktop 配置事务、六种状态、左栏导航、手动崩溃恢复与退出清理在打包应用中通过。
- [ ] 已打开 Desktop 能静默消费外部 MCP/CLI Reading 写入；当前文章、滚动与焦点保持，事件流失败显式可见。
- [ ] `bun run --filter @agent-collab/contracts test`
- [ ] `bun run --filter @agent-collab/contracts typecheck`
- [ ] `bun run --filter @agent-collab/server test:run`
- [ ] `bun run --filter @agent-collab/mcp test`
- [ ] `bun run --filter @agent-collab/mcp typecheck`
- [ ] `bun run --filter @agent-collab/cli test`
- [ ] `bun run --filter @agent-collab/cli typecheck`
- [ ] `bun run --filter @agent-collab/cli build`
- [ ] `bun run --filter @agent-collab/desktop test`
- [ ] `bun run --filter @agent-collab/desktop typecheck`
- [ ] `bun run --filter @agent-collab/desktop package`
- [ ] `bun run --filter @agent-collab/desktop test:e2e`
- [ ] `bun run check`
- [ ] `bun run check:residue`
- [ ] `git diff --check`
- [ ] 确认不存在 MCP token/auth 占位、LAN bind、stdio/旧 SSE、自动重启、审计表、抽取 tool、额外能力、直接 SQLite 访问、Renderer secret 或孤儿进程。
