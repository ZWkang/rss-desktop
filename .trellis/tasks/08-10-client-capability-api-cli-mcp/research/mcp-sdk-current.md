# MCP 当前协议与 TypeScript SDK 证据

## 结论

- 规划时当前稳定 MCP 协议为 `2026-07-28`，核心从旧版 `initialize`/session 模型改为无会话、每请求自描述的现代模型；能力发现使用可选的 `server/discover`。
- 官方 TypeScript SDK v2 是当前稳定线，包已拆分为 `@modelcontextprotocol/server`、`@modelcontextprotocol/client`、`@modelcontextprotocol/core` 与框架适配包。规划时 npm 查询到 server/client/hono/node 均为 `2.0.0`。
- `createMcpHandler` 可服务 `2026-07-28`，并默认以 stateless legacy 模式兼容 2025-era 客户端；CLI 使用 `versionNegotiation: { mode: 'auto' }` 时优先探测 `server/discover`，对 2025-only server 自动回退 `initialize`。
- Bun/Hono server 应使用官方 Hono/Web Standard 适配；localhost app factory 默认启用 Host 防护，并对出现的 Origin 执行本机 allowlist 校验。没有 `Origin` 的原生 CLI 请求不受影响；无法解析或非本机 Origin 明确返回 403。

## 对本任务的设计影响

- 不把 MCP sidecar 固定实现成旧版 session map；三个原子工具不需要跨请求状态，采用官方 v2 无会话 handler。
- Server 同时覆盖 modern 与 legacy stateless 协议，但不提供已废弃的旧 HTTP+SSE transport。
- CLI 用官方 v2 client 自动协商，不手写 JSON-RPC，也不自行实现旧版回退。
- 真实协议测试至少覆盖 modern `server/discover` + tools，以及 legacy `initialize` + tools；两条路径必须列出相同顺序和 schema 的三个工具。

## 官方来源

- <https://blog.modelcontextprotocol.io/posts/2026-07-28/>
- <https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/protocol-versions.md>
- <https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/migration/upgrade-to-v2.md>
- <https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/server.md>
