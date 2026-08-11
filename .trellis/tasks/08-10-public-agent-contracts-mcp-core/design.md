# 公共 Agent 契约与 MCP Tool 核心设计

## 1. 职责与依赖

本子任务是父任务的基础交付，只拥有公共 contracts、新 MCP package、业务 HTTP 适配与协议级闭环。它不拥有 Electron 生命周期、Renderer、CLI 或 Skill。

```text
official MCP client
  → Streamable HTTP 127.0.0.1:<port>/mcp
  → @agent-collab/mcp registry + executor
  → authenticated loopback HTTP
  → existing @agent-collab/server
  → service → repository → SQLite
```

生产代码中，`@agent-collab/mcp` 只依赖 `@agent-collab/contracts` 与官方 MCP/Hono 包；协议集成测试可以把公开的 server app 作为真实下游 fixture，但不得让 MCP 生产代码导入 server 私有实现。

## 2. Contracts 组织

为避免继续扩大现有单文件，新增聚焦的 Agent/MCP contract 模块，并从 `packages/contracts/src/index.ts` 导出。模块拥有：

- `McpServiceConfigV1`：`version: 1`、`enabled`、`port: 1024..65535`；
- `McpServiceStatus`：`disabled/starting/ready/restarting/failed/interrupted`；
- `McpServiceError` 与稳定错误码/阶段；
- 独立 MCP sidecar ready/failure 事件；
- 三个能力 descriptor 的确定顺序 registry；
- 未读查询、正文投影、阅读状态写入、公共成功/失败结果 schema。

Tool 名称、能力 ID、风险等级和 schema 引用由同一 registry 邻接定义。MCP 注册直接消费该定义，后续 CLI 只消费相同映射，不维护另一份能力清单。

## 3. MCP package 结构

计划新增 `packages/mcp`，内部按职责分离：

- 配置：严格解析环境变量并固定 host；
- 内部 HTTP client：认证、request id、响应 JSON/contracts 校验与错误映射；
- 能力 executor：未读投影、正文按需读取、两个固定 command；
- registry adapter：把公共 descriptor 注册成 MCP tool；
- protocol handler：modern 与 stateless legacy 共用同一 tool 实现；
- server/sidecar 入口：真实 listen、类型化 ready/failure、signal shutdown；
- logger：每行 JSON、字段白名单与脱敏错误。

入口的可测试 server 构造与进程启动分离，避免导入模块时监听端口。Sidecar 构建产物必须能在没有源码解析的情况下由打包 Bun runtime 执行，具体资源接入由后续 Desktop 子任务负责。

## 4. 数据流

### 4.1 未读列表

1. 严格解析 `limit/cursor/includeContent`。
2. 调用真实未读 Reading page endpoint。
3. 调用真实 Reading counts endpoint。
4. 默认只投影 id、feed/source id、title、author、publishedAt、read state、cursor 与 counts。
5. 只有 `includeContent: true` 才逐项调用只读 content detail endpoint，并投影 effective content。
6. 任一详情请求失败时返回已校验失败，不把它降级为 `contentAvailable: false`。

未读查询不调用 extraction POST。只有业务响应中真实 `effectiveContent.source === 'none'` 才变成不可用；summary 不被提升为另一个来源。

### 4.2 阅读状态写入

每个写入 tool 固定拥有一个 command，只调用现有单 Entry command endpoint。输入不允许调用方传通用 command；成功结果只返回业务 API 已确认的 `EntryReadingState` 与 counts。幂等性由现有业务事务与 repository 事实保证，适配器不推测 affected count。

### 4.3 错误

内部 HTTP 层先区分连接、非 JSON、malformed success、业务 error，再映射稳定 Agent/MCP 错误。所有公共错误使用字段白名单，不序列化任意 Error；MCP `structuredContent` 是权威机器格式，文本内容只从同一结果派生。

## 5. 协议与网络边界

使用官方 SDK v2 的 Web Standard/Hono Streamable HTTP handler，同一 `/mcp` endpoint 支持：

- `2026-07-28` modern `server/discover` 与逐请求 tool 调用；
- stateless `2025-11-25` legacy `initialize` 与 tools；
- 无 session store、旧 HTTP+SSE、stdio、resources、prompts、sampling 或 roots。

Server 固定绑定 `127.0.0.1`。Host 与 Origin 在进入 MCP handler 前完成 SDK 推荐校验。缺少 Origin 允许原生 client 使用；出现 Origin 时必须是可解析 loopback。端口不是认证，生产入口不提供任何 MCP token 字段或环境变量。

## 6. Sidecar 事件与日志

进程先完成配置解析与依赖验证，再尝试监听。只有 socket 已经监听后才向 stdout 写一条类型化 ready 事件。可分类启动错误先写类型化 failure 再以非零退出；端口占用映射 `MCP_PORT_IN_USE`。

Ready/failure 事件和普通日志都使用 JSON 行，但事件具有独立 `type` 与 protocol version，供后续 Electron manager 严格解析。普通日志按级别分流：`info/warn` 写 stdout，`error` 写 stderr；ready/failure 事件继续写 stdout，避免后续 manager 必须从错误日志猜生命周期协议。请求日志只保留 requestId、`callerKind: cli | mcp`、独立的 `protocolEra: modern | legacy`、tool/capability、outcome/errorCode 与 duration，不记录 arguments 或响应 body。

## 7. 测试与回滚

- Contracts：真实 Zod parse 与非法联合类型。
- 协议：官方 modern/legacy client 连接真实 loopback handler。
- 业务闭环：真实 Hono app、认证 HTTP 与临时 SQLite；只允许受控 fixture 数据，不 mock repository。
- 正文：受控持久化 feed/snapshot 事实；验证 extraction/fetch 未发生。
- 错误：真实关闭端口、占用 socket 与可控 malformed HTTP fixture。
- Sidecar：构建后入口以真实子进程启动并验证 ready/failure/退出。

新增 package 与 contracts 都不修改 SQLite schema。回滚时移除 MCP package 与新增 contracts 导出即可，现有业务 sidecar、数据库与 Desktop 行为不受影响。
