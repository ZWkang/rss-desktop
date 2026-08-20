# `@agent-collab/cli` 规范

## 场景：CLI-owned Agent command core 与用户 MCP client

### 1. Scope / Trigger

- 触发条件：新增或修改 Agent command、argv/parser、CLI output/exit、MCP client transport、业务 API client 或 MCP→CLI command adapter。
- `packages/cli` 是三个 Reading 与两个 Feed Agent capability 的唯一命令语义所有者：严格输入/result、业务 HTTP client、Reading/Feed 投影和错误映射都在 `command-core`。
- 用户 CLI process 不持有业务端口或 token；它通过官方 MCP client 连接本机 endpoint。`packages/mcp` 则通过 `@agent-collab/cli/command-core` 在进程内调用同一 handler。

真实链路与代码依赖必须分开理解：

```text
进程：CLI process → MCP endpoint → CLI command core → authenticated business API → SQLite
代码：contracts ← CLI command core ← MCP protocol adapter
```

### 2. Signatures

```ts
type CommandExecutor = {
  execute<TId extends AgentCapabilityId>(
    id: TId,
    input: unknown,
    context: { requestId: string },
  ): Promise<AgentCommandResultById[TId]>;
};

createCommandExecutor({ client: BusinessApiClient }): CommandExecutor;
createBusinessCommandExecutor({ businessApiBaseUrl, localApiToken }): CommandExecutor;
createMcpCommandExecutor({ endpoint, clientInfo }): CommandExecutor & { close(): Promise<void> };
runCli(argv: readonly string[], options?: RunCliOptions): Promise<0 | 1 | 2 | 3 | 4>;
```

稳定 source subpath 为 `@agent-collab/cli/command-core`。`CLI_COMMAND_REGISTRY` 与 contracts 的五项 capability 保持 1:1、同序、argv path 唯一：

```text
reading list-unread [--limit N] [--cursor VALUE] [--include-content]
reading mark-read <entry-id>
reading mark-unread <entry-id>
feed add <url>
feed delete <feed-id> [--confirm <feed-id> --expected-entry-count <count>]
```

### 3. Contracts

- `command-core` import 时零网络、零监听、零进程/信号与 stdout/stderr 副作用；handler 不读取 argv、env 或 MCP endpoint。
- command ID、tool 名、风险与 input/result/error schema 继续由 `@agent-collab/contracts` 唯一拥有。CLI registry 只绑定 argv path、usage 和现有 schema 引用，不复制产品描述或风险。
- 用户 binary composition 只能注入 remote MCP executor；MCP sidecar composition 只能注入 CLI-owned business executor。MCP 不得调用 remote executor，否则会递归进入自身。
- Endpoint 优先级固定为 `--endpoint` > `AGENT_COLLAB_MCP_URL` > `http://127.0.0.1:49051/mcp`。只接受显式 `127.0.0.1`、非特权端口、HTTP、精确 `/mcp` 且无凭据/query/hash。
- `--endpoint` 必须位于资源命令前；`--json` 精确出现一次时可位于资源命令前或整条命令末尾。未知/重复/错位 option、缺失值、空目标 ID、limit 越界、半套删除确认和多余 positional argument 在创建 executor 前失败；argv 中出现 `--json` 时连用法错误也输出 JSON。
- `feed delete <feed-id>` 只执行 preview；commit 必须同时提供与目标精确相同的 `--confirm` 和 preview 的 `--expected-entry-count`。Feed handler 只通过认证业务 HTTP 调用 Server，不直接读写 SQLite。
- 官方 MCP client 使用 Streamable HTTP 与 `versionNegotiation.mode='auto'`。连接后必须先 `tools/list` 确认目标 registry tool 已发布，再 `tools/call`；每个 CLI invocation 的 request ID 通过 transport header 进入 MCP/业务 correlation。
- 每个 command 成功或失败都必须关闭 client/transport。connect/list/call/close 捕获后用脱敏 `CliTransportError` 包装并保留原 SDK error 为 `cause`；execute 与 close 同时失败时保留 execute 的退出分类并在诊断中同时列出两个阶段。
- `--json` success 向 stdout 写一行 contracts result；业务 error 向 stderr 写同一 error envelope。usage/transport/internal 写 `{ success:false, error:{ kind, message, exitCode, failures? } }`；human output 只从同一已校验 result/diagnostic 派生。
- CLI 公共 args/env/help 不得出现 `LOCAL_API_TOKEN`、业务 base URL、token file、端口扫描或隐藏启动服务。Help 命令用法从 `CLI_COMMAND_REGISTRY` 生成，并明确提示“仅限本机但未认证，本机其他进程可调用”。

### 4. Validation & Error Matrix

| 条件 | 退出码与输出 |
| --- | --- |
| help、version、真实 command success | `0`；仅 stdout |
| argv/input/endpoint 格式错误 | `2`；仅 stderr；不创建 executor |
| MCP connect、协商、tools/list、tools/call、response schema 或 close 失败 | `3`；仅 stderr；内部保留原 SDK cause |
| execute 与 close 同时失败 | 保留 execute 的 `1` 或 `3`；JSON `failures=['execute','close']` |
| contracts 已校验业务 error result | `4`；仅 stderr |
| 非预期 CLI 内部错误 | `1`；仅 stderr，不回显内部详情 |
| MCP structuredContent 与 capability result schema 或 `isError` 不一致 | `3`，不得当业务成功/失败继续 |
| Business header/body requestId、Entry ownership 或最终 read state 不一致 | `BUSINESS_API_INVALID_RESPONSE` result |

### 5. Good / Base / Bad Cases

- Good：构建后的 binary 只拿 MCP endpoint，完成 list → read×2 → 回读 → unread×2 → 回读；counts 与列表恢复，进程正常退出。
- Base：默认 list 精确排除正文；显式 `--include-content` 只读现有 effective content，零 extraction、零额外网络、零 snapshot 写入；`feed-summary` 与 `none` 都返回 `contentAvailable:false`。
- Base：MCP 返回 `ENTRY_NOT_FOUND` 时 JSON stderr 是同一 contracts error envelope，exit 4。
- Bad：CLI 直连业务 API/SQLite、读取 `LOCAL_API_TOKEN`、MCP spawn CLI、从 stdout 文案反推业务状态，或 close 失败后仍输出 success。

### 6. Tests Required

- Registry：contracts 五项 capability 与 CLI binding 1:1、同序、argv path 唯一。
- Business client：loopback origin、Bearer、requestId、JSON/+json、JSONP/非 JSON/malformed、错误脱敏和断连。
- Command core：严格非法输入、默认/正文投影、cursor/counts、detail/command ownership、最终状态与稳定 error envelope。
- Core integration：真实 business HTTP + Bearer + 临时 SQLite + SSE，覆盖 read/unread 重复幂等、连续事件、零正文副作用。
- Runtime：五个命令、`--endpoint`/`--json` 精确位置、endpoint 优先级、registry-derived help 与风险提示、删除 preview/confirm、JSON/human、0/1/2/3/4、SDK cause 与 execute/close 单独及组合失败。
- Remote executor：真实或可观测 client 必须证明 connect→tools/list→tools/call 顺序、缺失目标 tool 失败、structuredContent/`isError`/requestId 一致。
- Built binary：先 build，再通过真实 MCP endpoint 跑五命令、Feed 重复/删除回读、业务 exit 4、停服 transport exit 3，并从 MCP 结构化日志确认 `tools_list` 早于 `tools_call`；CLI 子进程不携带业务 token/base URL。
- 收尾：CLI test/typecheck/build、MCP adapter/full-chain、五包 dependency cycle、`bun run check`、`bun run check:public-hygiene`、`git diff --check`。

### 7. Wrong vs Correct

#### Wrong

```ts
// MCP 再启动 CLI，会扩散 token、复制错误/退出语义并制造递归风险。
spawn('agent-collab', ['reading', 'mark-read', entryId]);
```

```ts
// 用户 CLI 绕过 MCP，扩大私有业务 secret 与发现面。
createBusinessCommandExecutor({ businessApiBaseUrl, localApiToken });
```

#### Correct

```ts
// MCP sidecar：同进程复用 CLI-owned business command core。
const executor = createBusinessCommandExecutor({ businessApiBaseUrl, localApiToken });
createMcpHttpApp({ executor, serviceVersion });
```

```ts
// 用户 binary：只有公开 MCP endpoint，不接触业务 token。
const executor = createMcpCommandExecutor({ endpoint, clientInfo });
```
