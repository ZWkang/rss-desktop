# 公共 Agent 契约与 MCP Tool 核心执行计划

## 1. Contracts

- [x] Red：为 MCP config/status/error/sidecar event、能力 registry、三个 tool 输入/结果和非法联合类型增加严格契约测试。
- [x] Green：新增聚焦的 Agent/MCP contract 模块并从 contracts 根入口导出，保持 registry 顺序与名称唯一。
- [x] 运行 contracts test/typecheck，确认现有契约无回归。

## 2. MCP package 骨架与内部 HTTP client

- [x] Red：为严格 env、固定 host、非法端口、缺失内部业务连接、认证 header、request id、非 JSON/malformed response 和稳定错误映射增加公开边界测试。
- [x] Green：建立真实 `@agent-collab/mcp` workspace package、tsconfig、构建脚本、配置解析、脱敏 logger 与类型化内部 HTTP client。
- [x] 验证生产代码只依赖 contracts/官方 SDK/Hono，不导入 server 私有模块或 SQLite。

## 3. 三个能力 executor

- [x] Red：默认未读结果排除 summary/HTML/text，并返回 cursor 与真实 counts。
- [x] Green：实现未读 page + counts 请求与稳定投影。
- [x] Red：显式正文模式覆盖真实已持久化正文、`source: none`、正文详情失败，并证明不调用 extraction/fetch/write。
- [x] Green：只通过只读 content detail endpoint 增加正文联合类型。
- [x] Red：通过真实业务 API 与临时 SQLite 执行 mark-read 两次、回读、mark-unread 两次、回读，先观察正确失败。
- [x] Green：实现两个固定 command executor，返回业务确认 state/counts 并保持幂等。

## 4. MCP protocol handler

- [x] Red：modern 与 stateless legacy 官方 client 连接真实 endpoint，断言 `tools/list` 只有顺序确定的三个 tool，并覆盖一次成功/失败调用。
- [x] Green：使用官方 SDK v2 注册 registry-derived tools，并让 modern/legacy 共用同一 executor。
- [x] Red：非法 Host/Origin、malformed MCP input 与额外协议能力负向测试先失败。
- [x] Green：加入 localhost Host/Origin 防护，不提供 session、stdio、旧 HTTP+SSE、resource 或 prompt。

## 5. Sidecar、日志与构建

- [x] Red：真实子进程测试覆盖空闲端口 ready、端口占用 `MCP_PORT_IN_USE`、非法 env failure、signal shutdown 与非零失败退出。
- [x] Green：实现 server/sidecar 入口、构建产物、独立 ready/failure 事件和受控关闭。
- [x] Red：捕获成功、业务失败和非法 Origin 的真实 stdout/stderr，验证 JSON 行字段与敏感信息缺失。
- [x] Green：完成生命周期、请求、`tools/list`、`tools/call` 的脱敏结构化日志。

## 6. 集成门禁

- [x] `bun run --filter @agent-collab/contracts test`
- [x] `bun run --filter @agent-collab/contracts typecheck`
- [x] `bun run --filter @agent-collab/mcp test`
- [x] `bun run --filter @agent-collab/mcp typecheck`
- [x] `bun run --filter @agent-collab/mcp build`
- [x] 运行闭环覆盖的 server Reading/Content 测试。
- [x] `bun run check`
- [x] `bun run check:residue`
- [x] `git diff --check`
- [x] 确认无 MCP token/auth 占位、额外 tool、server 私有导入、直接 SQLite、原始 payload/用户内容日志、随机端口或开发 fallback。
