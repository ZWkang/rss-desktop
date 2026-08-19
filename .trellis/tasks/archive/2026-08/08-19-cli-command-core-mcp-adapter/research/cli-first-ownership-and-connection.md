# CLI-first 所有权与连接研究

## 结论

采用“代码所有权反转、运行拓扑不反转”：CLI package 拥有 command core，MCP 进程内调用；用户 CLI process 仍通过 MCP endpoint 连接应用。这样既满足 CLI-first 语义，也不把随机业务 token 暴露给外部 CLI。

## 当前证据

- `packages/cli/src/cli.ts` 只有 help/version/unknown；`src/index.ts` 仅导出常量，CLI 尚无 registry、handler 或 transport。
- `packages/mcp/src/business-api-client.ts` 拥有 Bearer、requestId、JSON/错误校验；`reading-executor.ts` 拥有 Reading 路由、投影和命令错误。这些没有 MCP SDK 依赖，应迁入 CLI command core。
- `packages/mcp/src/protocol.ts` 拥有 official SDK、modern/legacy、Host/Origin、request context、CallToolResult 和日志；`server.ts`/`sidecar.ts` 拥有环境、health、监听和生命周期，应留在 MCP。
- Contracts 的 `AGENT_CAPABILITY_REGISTRY` 已固定三项 capability/tool/risk/schema；CLI 只增加 argv/help binding，不能复制产品 registry。
- `packages/desktop/src/local-service/manager.ts` 每次启动生成随机 token和业务端口；Server 所有路由要求 Bearer。独立用户 CLI 无法安全发现并直连业务 API。
- MCP 配置已接收私有业务 base URL/token，并只公开固定 loopback MCP endpoint。因此用户 CLI 经 MCP 是不扩大 secret 面的最小 transport。

## 两张不同的图

```text
进程调用：CLI process → MCP process → business sidecar
代码依赖：MCP package → CLI command-core → contracts
```

“MCP invoke CLI”不能解释成 MCP process 再启动 CLI process；否则用户直接 CLI 仍无法获得业务 token，还会增加 stdout 协议、取消、超时、子进程清理和 MCP→CLI→MCP 递归风险。

## 四种连接方案

| 方案 | 业务 token | 复杂度 | 结论 |
| --- | --- | --- | --- |
| 用户 CLI 经 MCP | CLI 不接触 token | 复用已冻结 endpoint/官方协议 | 首版选择 |
| CLI 直连业务 API | 需 secret file/env/新 broker | 扩大凭证与发现面 | 不选 |
| main-owned socket/named pipe | 可避免 token 文件 | 跨平台 ACL、陈旧、多实例、版本协议 | 后续独立设计 |
| MCP spawn CLI 注入 token | token 扩散到每个子进程 | stdout/退出码/取消/递归 | 禁止 |

## 建议迁移

- MCP `business-api-client.ts` → CLI `command-core/business-api-client.ts`；business origin parser 同迁，避免 CLI 反向 import MCP config。
- MCP `reading-executor.ts` → CLI `command-core/reading-handlers.ts`；改为 capability-generic `execute(id,input,context)`。
- CLI 新增 command registry/types/factory 和 source subpath export。
- MCP protocol 只接收 `CommandExecutor`，toolName→capability ID 后调用 `execute`。
- CLI binary 新增官方 MCP client executor，禁止 import workspace MCP package。
- 根 repository tests 从硬编码“四包/禁止直接依赖”改为五包真实依赖图与 cycle detection。

## 必须保留的 MCP 验收

- modern/legacy 两时代都对有效请求进入同一个新 executor；
- Host/Origin、requestId、callerKind/protocolEra 与 JSON-RPC/SSE 完成日志不变；
- built sidecar 能 bundle CLI source subpath；
- 真实 MCP → CLI core → Bearer API → SQLite 闭环和业务 SSE 继续通过。

## 安全说明

固定 loopback endpoint 与 Host/Origin 解决发现、DNS rebinding 和浏览器来源边界，不等于客户端认证。`callerKind=cli` 也来自 clientInfo 自报。首版仍应保持无 token 提示与三个低风险可逆能力面，不把固定端口表述为身份认证。
