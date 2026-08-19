# CLI 命令核心与 MCP 适配重构设计

## 1. 设计结论

本任务只反转代码所有权，不反转进程拓扑：

```text
用户 CLI process（无业务 token）
  → official MCP client / Streamable HTTP
  → MCP sidecar protocol adapter
  → @agent-collab/cli/command-core（同进程函数调用）
  → CLI-owned authenticated BusinessApiClient
  → business sidecar

外部 MCP client
  → 同一个 MCP protocol adapter
  → 同一个 CLI command core
  → 同一个 business sidecar
```

因此“MCP invoke CLI”指 `@agent-collab/mcp` import 并调用 `@agent-collab/cli/command-core`，不是 MCP shell spawn `agent-collab` binary。CLI binary 自身仍是远程 MCP client，从而不接触随机业务端口和 `LOCAL_API_TOKEN`。

## 2. 包与依赖方向

```text
@agent-collab/contracts
        ↑
@agent-collab/cli
  ├─ command-core → contracts + zod
  └─ binary/client → contracts + official MCP client
        ↑
@agent-collab/mcp
  └─ protocol/sidecar → cli/command-core + contracts + official MCP server/Hono
```

- Contracts 继续唯一拥有 capability ID、tool 名、风险、输入/result/error schema。
- CLI command core 拥有 command 语法绑定、Business API client、Reading handler、投影、身份校验和业务错误映射。
- CLI runtime 拥有 argv、endpoint 解析、官方 MCP client、stdout/stderr formatter 和退出码。
- MCP 拥有 server SDK、modern/legacy、tool registration、Host/Origin、防护、request context、MCP response/logging、ready/failure 与 sidecar 生命周期。
- CLI 不依赖 workspace MCP package；MCP 只依赖 CLI 的无顶层 IO subpath，不从 CLI root 导入。

根依赖测试改为枚举全部五个 workspace、从生产 dependencies 建图并执行真正的 cycle detection。`mcp → cli` 是允许边；`cli → mcp` 是禁止边。MCP 对 server 的测试 devDependency 不进入生产图。

## 3. CLI command core 接口

Command ID 直接使用 contracts capability ID，不创建第四套命名：

```ts
type CommandExecutionContext = {
  requestId: string;
};

type CommandExecutor = {
  execute<TId extends AgentCapabilityId>(
    id: TId,
    input: unknown,
    context: CommandExecutionContext,
  ): Promise<AgentCommandResultById[TId]>;
};

type BusinessCommandCoreOptions = {
  businessApiBaseUrl: URL;
  localApiToken: string;
};

createBusinessCommandExecutor(options: BusinessCommandCoreOptions): CommandExecutor;
```

`CLI_COMMAND_REGISTRY` 是对 `AGENT_CAPABILITY_REGISTRY` 的 exhaustive typed binding，每项只增加 CLI argv path、usage/help 与 handler binding；不得复制能力描述、风险或 input/result schema。建议稳定 subpath：

```ts
import {
  CLI_COMMAND_REGISTRY,
  createBusinessCommandExecutor,
  type CommandExecutor,
} from '@agent-collab/cli/command-core';
```

Command core 的硬边界：

- 不读取 argv、`process.env`、MCP endpoint 或 CLI output mode；
- 不创建 MCP client、不写 stdout/stderr、不调用 `process.exit()`；
- 不导入 MCP config/logger/SDK、server repository、Electron 或 SQLite；
- 通过注入的 business client/requestId 返回 contracts result envelope；
- import 时零网络、零监听、零进程/信号副作用，保持 `sideEffects:false`。

## 4. Business client 与 Reading handlers

将 MCP 当前 `business-api-client.ts`、business origin 校验和 `reading-executor.ts` 迁入 CLI command core，并重命名为命令语义：

- Bearer、requestId header/body 一致性；
- 只接受 `application/json` 与合法 `application/*+json`；
- 稳定业务错误与脱敏消息；
- 未读 page + counts 并行读取；
- `includeContent=false` 精确投影；
- `includeContent=true` 只读 effective content、零抽取/网络/快照；`feed-summary` 与 `none` 都投影为不可用，不能把摘要提升成 Agent 正文；
- mark-read/unread 的 Entry ownership 和最终状态校验。

MCP package 不保留兼容别名、旧 class 或二次错误 map。否则 `instanceof`、投影和修复会再次分叉。

## 5. CLI binary 与远程 MCP executor

用户 CLI 的语法固定：

```text
agent-collab [--endpoint URL] reading list-unread [--limit N] [--cursor VALUE] [--include-content] [--json]
agent-collab [--endpoint URL] reading mark-read <entry-id> [--json]
agent-collab [--endpoint URL] reading mark-unread <entry-id> [--json]
```

`--endpoint` 位于 resource 前；`--json` 精确出现一次时既接受 resource 前，也接受父任务已经公开的命令末尾。其他 command option 位于 command 后。未知、重复或错位 option、空 Entry ID、非法 limit 或多余 positional argument 都在连接前失败；argv 中只要出现 `--json`，对应失败也必须输出 JSON diagnostic。Help 的命令行从 `CLI_COMMAND_REGISTRY.usage` 生成，不维护第二份硬编码清单，并持续显示 localhost 无认证风险。

CLI runtime 提供 `createMcpCommandExecutor({ endpoint, clientInfo })`，内部使用官方 MCP client 与 `versionNegotiation:auto`；连接后先调用 `tools/list` 并确认目标 registry tool 已发布，再执行 `tools/call`，最后用目标 command result schema 解析 `structuredContent`。connect/list/call/close 的公共错误文案保持脱敏，但 `CliTransportError.cause` 必须保留原 SDK error，便于内部追根。它不能复用 MCP server package，也不能接触业务 URL/token。

Endpoint 优先级：

```text
--endpoint
  > AGENT_COLLAB_MCP_URL
  > http://127.0.0.1:49051/mcp
```

不扫描端口、不读取 token、不自动启动服务。每次成功或失败都关闭 client/transport；连接、协商、tools/list、tools/call 和关闭失败不得吞掉。execute 与 close 同时失败时以 execute 的原始退出分类为准，并在脱敏 diagnostic 中同时列出 `execute`、`close`，不能用 close 覆盖前一个失败。

`runCli` 改为异步，保留注入 argv/IO/env/executor factory 的可测试边界。bin 仍是薄启动器，只加载构建产物并设置 `process.exitCode`。

## 6. 输出与退出码

`--json` 成功向 stdout 写一行完整 command result envelope；业务失败向 stderr 写同一严格 contracts error envelope。usage/transport/internal 失败使用稳定 diagnostic envelope：

```ts
type CliDiagnosticEnvelope = {
  success: false;
  error: {
    kind: 'usage' | 'transport' | 'internal';
    message: string;
    exitCode: 1 | 2 | 3;
    failures?: readonly ['execute', 'close'];
  };
};
```

人类模式从同一已校验结果或诊断派生紧凑文本，不另建业务语义。

| 退出码 | 语义 |
| --- | --- |
| `0` | help/version/真实 command success |
| `2` | argv、输入或 endpoint 格式失败，未发网络请求 |
| `3` | MCP endpoint、transport、协商、协议或关闭失败 |
| `4` | MCP 返回已校验的业务 error result |
| `1` | 非预期 CLI 内部失败 |

stdout 只包含成功数据；stderr 只包含错误/诊断。正文只有用户显式 `--include-content` 时才可出现在 command result，错误、help 和日志不得包含正文。

## 7. MCP protocol adapter

`createMcpHttpApp` 接收通用 `CommandExecutor`。Tool 注册从 contracts registry 派生，handler 只执行：

```text
MCP request/toolName
  → capability ID + raw input + protocol requestId
  → executor.execute(...)
  → validated command result
  → CallToolResult structuredContent/text/isError
```

MCP 保留 Standard Schema wrapper，避免 SDK 抢先返回非结构化输入错误；真正的 `INVALID_REQUEST` 仍由 command core 统一产生。`callerKind` 继续来自外部 clientInfo，不能因为内部调用 CLI package 就写成 `cli`；`protocolEra` 继续独立。

## 8. 迁移与兼容

迁移不保留旧 MCP private exports，因为 workspace package 当前 private，且双 owner 比短期 import 兼容风险更高：

- 删除 MCP `business-api-client.ts`、`reading-executor.ts` 及根 re-export；
- 对应 client/handler tests 迁到 CLI；
- MCP server 改为创建 CLI business executor；
- MCP protocol 改为 capability-generic executor；
- 跨包 Reading 集成测试继续留在 MCP，证明 adapter 真穿过 CLI core；
- official modern/legacy、logger、event-stream observer、sidecar tests 原地保留。

CLI command-core subpath 首版直接指向 source entry，以保证 clean checkout 下 MCP test/typecheck/build 不依赖预先生成 CLI dist。CLI build 仍必须生成 binary 所需 root artifacts，并增加真实 bin smoke tests。

## 9. 测试与回滚

- CLI core：registry 1:1、Business client、Reading handlers、严格非法输入/响应、真实临时 SQLite 闭环。
- CLI runtime：parser、endpoint 优先级、registry-derived help、localhost 风险提示、前置/末尾 JSON、0/1/2/3/4、tools/list→tools/call、SDK cause 与 execute+close 双失败、真实构建 bin。
- MCP adapter：spy executor 覆盖 modern/legacy 有效调用、malformed、结果/错误与 requestId；MCP 不再拥有业务 switch。
- Full chain：官方 MCP client → MCP adapter → CLI business executor → Bearer API → SQLite → business SSE，并验证 Desktop 事件仍产生。
- Static boundary：无 MCP 旧 client/executor、无 CLI→workspace MCP、无 spawn/stdout parse、无 token option/env/file。
- Workspace：五包依赖图无循环；CLI/MCP test/typecheck/build、相关 server/desktop tests、根门禁。

回滚时可恢复旧 MCP executor 文件与依赖，但不能同时保留两套 owner。数据库、业务 API、事件流和 Renderer 无 schema migration。
