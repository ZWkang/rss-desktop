# MCP transport 选型证据

## 官方协议事实

- MCP `2026-07-28` 是规划时当前稳定规范；Streamable HTTP 与 stdio 仍是标准 transport，旧 HTTP+SSE 已进入弃用周期。
- 当前规范移除了协议级 session 与 `initialize`/`initialized` 握手，改为每请求自描述并可通过 `server/discover` 发现能力。官方 TypeScript SDK v2 的同一 handler 仍可兼容 `2025-11-25` stateless legacy 客户端。
- stdio 规定由 MCP client 启动 MCP server 子进程，并通过 stdin/stdout 交换换行分隔的 JSON-RPC 消息。
- Streamable HTTP 允许 MCP server 作为独立进程运行并服务多个客户端，通过单一 MCP endpoint 接收 HTTP POST/GET。
- 本地 Streamable HTTP server 必须校验 `Origin`，应只绑定 `127.0.0.1`，并应对所有连接实施正确认证，以避免 DNS rebinding 与未授权本地调用。
- HTTP authorization 在 MCP 中是可选能力；一旦支持，官方规范要求使用受保护资源元数据、OAuth 2.1 语义与 Bearer token，而不是把 token 放进 URL query。

官方来源：

- <https://modelcontextprotocol.io/specification/2025-11-25/basic/transports>
- <https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization>
- <https://blog.modelcontextprotocol.io/posts/2026-07-28/>
- <https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/protocol-versions.md>

## 对当前任务的影响

- “桌面应用启动时同时启动并持有 MCP server 生命周期”与 Streamable HTTP 的独立 server 模型一致。
- stdio 更容易被多数本地 MCP client 配置，但其标准生命周期由 client 启动，不满足桌面直接持有 server 进程的原始表述。
- 若选择 Streamable HTTP，必须继续决定稳定 URL/端口、应用实例发现、授权配对和 token 轮换，不能直接复用 Electron main 内存中的 `LOCAL_API_TOKEN` 并假定外部客户端可见。
- 若选择 stdio gateway，gateway 仍只能连接正在运行的应用公共能力 API，不得直接打开 SQLite；桌面也不再是 MCP server 进程的直接父进程。

## 已确认决策

- 首版使用 Streamable HTTP。
- Electron main 启动、监督并关闭独立 MCP sidecar；stdio 不进入首版。
- MCP sidecar 使用官方 TypeScript SDK v2 无会话 handler，同时服务 `2026-07-28` modern 与 `2025-11-25` stateless legacy；CLI 采用 auto version negotiation。
- 首版入站 MCP/Agent API 不使用客户端凭证校验，继续强制 `127.0.0.1` 与 `Origin` 校验，并在 Settings、CLI help 与连接信息中显式提示本机其他进程可直接调用。首版不提供 token 配置、Bearer 校验或任何占位认证字段。现有 Electron main 到业务 sidecar 的内部 `LOCAL_API_TOKEN` 保持不变。
- MCP endpoint 使用默认固定端口 `49051` 并允许用户修改；端口冲突显式失败，不回退随机端口。
- MCP token、OAuth、客户端配对、自动 token 签发、客户端身份识别和按客户端撤销不进入首版。
