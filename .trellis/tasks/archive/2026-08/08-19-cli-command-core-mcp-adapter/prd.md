# CLI 命令核心与 MCP 适配重构

## 目标

把当前错误放在 `@agent-collab/mcp` 内部的 Reading 业务执行核心迁移到 `@agent-collab/cli`，让 CLI package 成为 Agent 能力的唯一命令语义所有者。MCP 只保留协议、transport、Host/Origin、安全、日志与 sidecar 生命周期，并在进程内调用 CLI package 导出的 command handler；禁止 shell spawn CLI、复制 executor 或维护第二套错误/结果语义。

父任务：`08-10-client-capability-api-cli-mcp`。

本任务在独立 `feat/cli-command-core` 分支与独立 worktree 中规划和实施，基线为已完成 MCP 核心与桌面静默同步的 `91ada54`。主 checkout 中 appearance/transitions 的未提交改动不进入本任务。

## 已确认事实

- `packages/cli` 当前只有 `--help`、`--version` 与未知参数错误；尚无 Reading 命令、MCP client、JSON 输出或业务退出码。
- `packages/mcp/src/business-api-client.ts` 当前拥有内部 Bearer HTTP client；`packages/mcp/src/reading-executor.ts` 当前拥有三个 Reading 能力的输入解析、业务调用、投影和错误映射。这正是需要迁移的错误所有权。
- `packages/mcp/src/protocol.ts` 已使用官方 MCP SDK v2，并支持 modern `2026-07-28` 与 stateless legacy `2025-11-25`、Host/Origin 校验、request correlation、结构化错误和日志；这些仍属于 MCP。
- 公共能力 registry、tool 输入/结果和稳定错误已由 `@agent-collab/contracts` 拥有，不应迁入 CLI 或 MCP 私有类型。
- 业务 sidecar 的 `LOCAL_API_TOKEN` 每次由 Electron main 随机生成，存在 main 闭包与业务 sidecar 私有环境，未来还会由 main 私下交给受信 MCP sidecar；普通用户 CLI 当前既不知道随机业务端口，也不能安全获得该 token。
- 用户已确认新的所有权方向：CLI 拥有 command core；MCP 进程内调用 CLI handler，不为每次 tool call 启动 CLI 子进程。
- 用户已确认运行拓扑：用户直接运行 CLI 时继续通过 `--endpoint > AGENT_COLLAB_MCP_URL > 默认地址` 连接 MCP；代码所有权则由 MCP 反转到 CLI command core。CLI binary 注入远程 MCP executor，MCP sidecar 注入 CLI-owned business executor。
- 旧父任务把“CLI 作为 MCP client、MCP 自己执行 Reading”冻结成原方向。本任务保留前半段 transport，明确取代后半段执行所有权。

## 需求

- R1：`@agent-collab/cli` 必须拥有唯一 command registry/definition、严格 handler 输入/输出、业务 HTTP client、稳定错误映射和 Reading 投影。命令核心不得依赖 MCP server、Electron、server 私有实现或 SQLite。
- R2：首版命令面只包含 `reading list-unread`、`reading mark-read <entry-id>`、`reading mark-unread <entry-id>`，并与 contracts 中三个 Agent capability/tool 一一映射。不得增加通用 `set-read-state`、正文抽取或占位命令。
- R3：命令 handler 使用显式依赖注入的业务 client 与 request id，在一个公开、可测试的异步接口上返回 contracts 已校验的 success/error result。handler 不读取 argv、不写 stdout/stderr、不调用 `process.exit()`。
- R4：`@agent-collab/cli` 通过稳定 subpath export 暴露 command core，例如 `@agent-collab/cli/commands`；导出的结构必须面向 MCP adapter 可用，但不得泄漏内部业务 base URL、token 或 CLI IO。
- R5：`@agent-collab/mcp` 生产依赖改为包含 `@agent-collab/cli`。MCP tool adapter 只完成 MCP request context → CLI command invocation → MCP `CallToolResult` 的协议投影；不得再拥有 business HTTP client、Reading executor、重复 input/result/error map。
- R6：MCP 调用 CLI handler 必须是同进程函数调用。禁止 `spawn/exec` CLI binary、解析 stdout、依据 CLI 文案判断成功，或把退出码重新翻译成业务错误。
- R7：现有 modern/legacy 协议、三个 tool 的顺序/schema、Host/Origin 403、JSON-RPC/SSE 日志、sidecar ready/failure 与无敏感信息边界必须保持。重构不能改变外部 MCP 行为。
- R8：CLI parser、endpoint/client transport、command handler 与输出 formatter 分离。用户命令必须同时提供 `--json` 和紧凑人类输出，且二者从同一个已校验 result 派生。`--endpoint` 只允许位于 `reading` 前；`--json` 精确出现一次时既兼容全局前置位置，也兼容父任务公开的命令末尾位置。Help 的三条命令用法必须从 `CLI_COMMAND_REGISTRY` 生成，并明确提示“仅限本机但未认证，本机其他进程可调用”。
- R8a：CLI package 必须区分两种 composition，不允许 handler 自行选择 transport：用户 binary 注入远程 MCP executor；MCP sidecar 注入 CLI-owned business executor。MCP 不得导入或调用远程 MCP executor，否则会递归调用自身。
- R9：CLI endpoint 优先级仍为显式 `--endpoint`、`AGENT_COLLAB_MCP_URL`、默认 `http://127.0.0.1:49051/mcp`。首版不添加 MCP token、业务 token、凭证文件、端口扫描或隐藏服务启动。
- R10：退出码固定为 `0` 成功、`2` 用法/输入失败、`3` endpoint/transport/协商失败、`4` 已校验业务失败、`1` 非预期内部失败。stdout 只输出成功结果；stderr 只输出诊断。JSON 模式的业务失败使用 contracts error envelope；usage/transport/internal 使用稳定 diagnostic envelope `{ success: false, error: { kind, message, exitCode, failures? } }`。execute 与 close 同时失败时不得互相遮蔽，`failures` 必须精确列出两个阶段。
- R11：CLI command core 的真实闭环先于 MCP adapter 验收：通过真实认证业务 API 与临时 SQLite完成未读 → 已读两次 → 回读/count → 未读两次 → 回读/count。随后官方 MCP client 必须经 MCP adapter 调用同一 handler 重跑同一事实闭环；每次用户命令在自动协议协商后必须先通过 `tools/list` 确认目标 tool 已发布，再执行 `tools/call`。
- R12：迁移完成后，用静态边界检查证明 MCP package 不再定义/复制 `BusinessApiClient`、`createReadingToolExecutor` 或同形 Reading 投影；CLI package 不导入 MCP server 实现。
- R13：现有业务事件/SSE/桌面静默同步链保持不变。CLI 或 MCP 写入仍通过同一 Reading HTTP transaction，自然触发 Desktop 更新；本任务不修改 Renderer 状态机。
- R14：根用户设计源文件 `design.md` 保持只读；本任务只更新 Trellis planning/spec 与 CLI/MCP 源码、测试和依赖。

## 验收标准

- [ ] `@agent-collab/cli` 导出唯一 command core，三个 Reading handlers 和业务 client 的合法/非法边界都有测试。
- [ ] 构建后的 `agent-collab` binary 真实支持三个命令、help/version、前置或末尾 `--json`、endpoint 优先级和稳定退出码；未知/缺失参数不会进入业务执行，help 明示 localhost 无认证风险。
- [ ] CLI 真实命令闭环穿过受控 transport、业务 API 与临时 SQLite，重复 read/unread 幂等且 counts 最终恢复。
- [ ] `@agent-collab/mcp` 通过 workspace dependency 进程内调用 CLI handler；没有 shell spawn、stdout parse 或重复 executor/client。
- [ ] 官方 modern/legacy MCP client 的 tools/list、成功/业务失败调用、Host/Origin 与日志行为保持兼容。
- [ ] CLI/MCP 对相同输入返回同一 contracts result/error；文本、JSON 与 MCP structuredContent 不产生平行业务语义。
- [ ] MCP、CLI 日志/输出不包含业务 token、内部 URL、数据库路径、正文或原始参数。
- [ ] Desktop 静默同步相关测试保持通过，证明执行所有权迁移未绕过业务事件链。
- [ ] CLI test/typecheck/build、MCP test/typecheck/build、相关 contracts/server/desktop 测试、`bun run check`、`bun run check:residue` 与 `git diff --check` 全部通过。

## 范围外

- MCP 每次 tool call shell spawn CLI binary。
- CLI 直连 SQLite、server repository 或 Electron IPC。
- 新增业务 token 参数、token 文件、OAuth、客户端配对、端口扫描或 LAN 暴露。
- 增加第四个 command/tool、正文抽取、批量写入或高影响写入。
- Desktop MCP 生命周期、Settings/左栏 MCP UI 或产品 Skill；它们仍是父任务的独立交付。
- 改写业务事件/SSE、Reading transaction 或 Renderer 静默同步语义。
