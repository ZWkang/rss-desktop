# `@agent-collab/mcp` 规范

## 场景：本机 Streamable HTTP Agent 能力边界

### 1. Scope / Trigger

- 触发条件：新增或修改 Agent capability、MCP tool、MCP transport、sidecar 环境变量、业务 API 适配、结构化日志或 sidecar 构建/生命周期。
- `packages/mcp` 是本机 Agent 能力协议适配层，不是第二套业务服务。它把 `@agent-collab/contracts` 已发布的能力映射到 MCP，并在进程内调用 `@agent-collab/cli/command-core`；认证业务 HTTP、Reading 投影和稳定错误由 CLI package 唯一拥有。
- 禁止导入 server repository、server 私有模块、Desktop IPC、Renderer action 或直接访问 SQLite。
- 禁止 spawn/exec CLI binary、解析 CLI stdout/exit，或从 MCP 调用 CLI 的 remote MCP executor；这些都会形成双 owner 或自递归。

### 2. Signatures

- MCP endpoint：`http://127.0.0.1:<port>/mcp`。
- 公共 tools，顺序固定：
  - `reading_list_unread_entries({ limit?, cursor?, includeContent? })`
  - `reading_mark_entry_read({ entryId })`
  - `reading_mark_entry_unread({ entryId })`
  - `feed_create({ url })`
  - `feed_delete({ mode, feedId, confirmFeedId?, expectedEntryCount? })`
- Server 构造：`createMcpHttpApp({ executor: CommandExecutor, logger?, serviceVersion })`。
- 进程监听：`startMcpServer(config, logger)`；sidecar 入口：`runMcpSidecar(environment?, output?)`。
- 业务 executor 构造：`createBusinessCommandExecutor({ businessApiBaseUrl, localApiToken })`，来自 `@agent-collab/cli/command-core`。

### 3. Contracts

- 必需环境变量：`NODE_ENV=test|production`、`MCP_HOST=127.0.0.1`、`MCP_PORT=1024..65535`、`MCP_BUSINESS_API_BASE_URL=http://127.0.0.1:<port>/`、`LOCAL_API_TOKEN`、`MCP_SERVICE_VERSION`。
- `LOCAL_API_TOKEN` 只用于 MCP → 业务 sidecar Bearer 请求，不得进入 argv、Renderer、ready/failure 事件、tool 结果、公共错误或日志。
- 同一 handler 使用官方 MCP TypeScript SDK v2：现代 `2026-07-28` 走 `server/discover`，stateless legacy `2025-11-25` 走 `initialize`。不手写 JSON-RPC fallback，不提供 session store、stdio、旧 HTTP+SSE、resource 或 prompt。
- 能力名称、风险、显式 annotations、输入和结果 schema 来自 `@agent-collab/contracts` 的唯一有序 registry。当前只允许三个 Reading 与两个 Feed tools。
- MCP adapter 只执行 `toolName → capability id/raw input/requestId → executor.execute(...) → CallToolResult`。Standard Schema wrapper 必须把 malformed raw input 交给 CLI handler，不能在 MCP 复制 `INVALID_REQUEST` envelope。
- Capability ID 必须与 CLI command registry 的 input/result schema 一一对应；缺少 binding、结果 schema 不匹配或 requestId 不一致都必须让协议调用失败，`registerTool` 公共骨架只保留一处。
- 未读列表默认 `includeContent=false`，只投影 Entry id、feed/source id、标题、作者、发布时间、阅读状态、cursor 与五类 counts；不得携带 summary、HTML、text 或未冻结字段。
- `includeContent=true` 只读取现有 content detail GET。`effectiveContent.source === 'none' | 'feed-summary'` 都返回 `contentAvailable:false` 且不得泄露 summary；只有 feed text/html 或 web snapshot 属于可用正文。详情失败时 tool 整体失败，绝不调用 extraction POST、联网或写正文快照。
- Tool 失败必须设置 `isError:true`，并在 `structuredContent` 中返回稳定机器错误；文本内容只渲染同一已校验结果。malformed tool 输入也必须走该结构化错误边界。
- Tool 日志的 `callerKind` 只表示调用方身份 `cli|mcp`；协议时代使用独立 `protocolEra: modern|legacy`。不得把 modern/legacy 当成 caller identity。
- 普通 info/warn JSON 行写 stdout，error JSON 行写 stderr。类型化 ready/failure 事件始终写 stdout，供 Electron manager 在启动期解析；事件与日志都不得记录原始 body、tool 参数或用户内容。

### 4. Validation & Error Matrix

| 条件 | 稳定结果 |
| --- | --- |
| 环境缺失、host/port/base URL 非法 | sidecar stdout `MCP_INVALID_CONFIG` failure 事件，error 日志写 stderr，进程非零退出 |
| 配置端口占用 | `MCP_PORT_IN_USE` / `listen`，不得换随机端口 |
| 业务 sidecar health 不可用或响应非法 | `MCP_DEPENDENCY_UNAVAILABLE`，不报告 ready |
| Host 非 loopback，或 Origin malformed/opaque/non-loopback | HTTP 403，结构化拒绝日志且不进入 tool executor |
| Tool 输入非法 | `INVALID_REQUEST`、`isError:true`、机器可读 `structuredContent` |
| CommandExecutor 返回与 capability result schema 或 `isError` 不一致 | 协议调用失败，不能构造平行业务结果 |
| Entry 不存在 | `ENTRY_NOT_FOUND`，零写入 |
| Feed 不存在、重复创建或删除 preview 已过期 | 对应稳定 Feed 错误，零伪造成功或部分删除 |
| 业务连接失败 | `BUSINESS_API_UNAVAILABLE`，不得返回空成功 |
| 非 JSON、JSONP 或 malformed 业务成功响应 | `BUSINESS_API_INVALID_RESPONSE` |
| 正文真实来源为 `none` 或只有 `feed-summary` | 成功且 `contentAvailable:false`，summary 不进入结果 |
| 正文详情请求失败 | 整个 tool 显式失败，不降级为无正文 |

业务响应的 `requestId`、Entry ownership、阅读状态与请求 command 必须一致；schema 合法但身份不一致仍按非法响应处理。

### 5. Good / Base / Bad Cases

- Good：官方 modern client 发现固定五个 tools，通过真实 MCP HTTP → Bearer 业务 API → 临时 SQLite，既完成 Reading 幂等回读，也完成 Feed add → duplicate → delete preview → confirm → not-found 闭环。
- Good：构建后的用户 CLI 通过同一 endpoint 与同一 generic adapter 跑五命令；CLI process 只有 MCP endpoint，没有业务 token/base URL。
- Base：legacy client 通过同一 endpoint 初始化并调用同一 tool；原生 client 无 Origin 可访问，合法 loopback Origin 可访问；sidecar 仅在 socket 真实监听后发送 ready。
- Bad：非法 Host/Origin、缺失 Entry、坏 cursor、业务关闭、JSONP、端口冲突或非法环境都必须显式失败，不得返回缓存、空列表、随机端口或开发服务成功。

### 6. Tests Required

- Contracts：配置、六态生命周期、stage/code 联合、ready/failure 事件、唯一有序 registry、五个输入/结果同时覆盖合法和关键非法结构。
- Protocol：官方 modern 与 legacy client 都执行真实 `tools/list` 和 `tools/call`；断言同序五 tools、同构 structured result/error、Host/Origin 403 与无额外能力。
- Adapter：spy `CommandExecutor` 断言 modern/legacy 都传入同一 capability ID、raw input 与相关 requestId；malformed input 也进入同一 handler。
- Reading：真实 Hono 业务 app、Bearer HTTP 与临时 SQLite；验证默认精确字段集、显式 `false`、真实 cursor、feed-summary/feed-text/feed-html/web-snapshot/none 五类正文投影、按需正文零网络/零快照写入和 read/unread 重复幂等。
- CLI command core：验证认证与 requestId，严格接受 `application/json` 或合法 `application/*+json`；拒绝 JSONP、非 JSON、malformed success 与身份不一致。
- Built CLI：真实 binary 经官方 client 连接 MCP adapter，再穿过 CLI-owned business executor、Bearer API 与临时 SQLite；覆盖 Reading 幂等回读、Feed add/delete preview-confirm 和 exit 3/4。
- Sidecar：构建后真实子进程与 socket 覆盖非法 env、占用端口、依赖 health、ready 后可达、SIGTERM、stdout/stderr 分流和无敏感信息。
- 收尾：MCP test/typecheck/build、相关 contracts/server tests、`bun run check`、`bun run check:public-hygiene`、`git diff --check`。

### 7. Wrong vs Correct

#### Wrong

```ts
// 绕过业务 API，复制 repository 或直接修改 SQLite。
database.run('UPDATE entry_reading_states SET read_at_ms = ?', now);

// MCP 再启动 CLI 或调用 remote executor，会复制语义或递归回本 endpoint。
spawn('agent-collab', ['reading', 'mark-read', entryId]);

// 把协议时代误当调用方身份，并把 error 日志写进 stdout。
logger.emit({ callerKind: requestContext.era, level: 'error' });
```

#### Correct

```ts
// MCP 只适配协议；业务语义由 CLI command core 执行。
await executor.execute(descriptor.id, rawInput, { requestId });

// 身份与协议时代分离；logger 按 level 选择 stdout/stderr。
logger.emit({ callerKind: 'mcp', protocolEra: requestContext.era, level: 'error' });
```
