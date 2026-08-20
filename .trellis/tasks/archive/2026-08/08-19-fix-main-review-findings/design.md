# 修复 main 差异代码审查问题设计

## 1. 修复边界

本任务只修复已经确认的 7 个 finding。Contracts 继续拥有跨包 schema；MCP executor 只投影业务 API 已确认事实；Electron action 继续拥有 Renderer IPC 解码；LocalServiceManager 继续拥有 sidecar startup 和 SSE 生命周期。

## 2. MCP error code/stage 联合

`mcpServiceErrorSchema` 改为按 `code` 判别的联合，共享 `message` 与 `exitCode`：

| code | 允许 stage |
| --- | --- |
| `MCP_INVALID_CONFIG` | `configuration` |
| `MCP_PORT_IN_USE` | `listen` |
| `MCP_SIDECAR_MISSING` | `resolve-executable` |
| `MCP_DEPENDENCY_UNAVAILABLE` | `dependency` |
| `MCP_STARTUP_TIMEOUT` | `startup` |
| `MCP_STARTUP_FAILED` | `spawn | listen | startup` |
| `MCP_RUNTIME_INTERRUPTED` | `runtime` |
| `MCP_STOP_TIMEOUT` | `shutdown` |
| `MCP_CONFIG_READ_FAILED` | `persist` |
| `MCP_CONFIG_WRITE_FAILED` | `persist` |

现有 `mcpServiceErrorCodeSchema` 与 `mcpServiceErrorStageSchema` 保留给日志和边界复用；status schema 继续额外约束 interrupted/failed 状态。

## 3. MCP 正文和注册 binding

- `feed-summary` 在 Agent 内容合同中不再属于可用正文。executor 将 `none | feed-summary` 都投影为 `{ contentAvailable: false, source: 'none', contentHtml: null, contentText: null }`，不得返回 summary 文本。
- `feed-text`、`feed-html`、`web-snapshot` 保持现有可用正文结构。
- protocol 用 capability ID 映射到类型化 binding：每项只声明 input schema、output schema 与 executor callback；共同的 annotations、invalid input、request context 和 `registerTool` 骨架只保留一处。公共 registry 仍是顺序和元数据唯一来源。

## 4. 业务事件 identity 与幂等 duplicate

- 在 business event contract 内从 `agentRequestIdSchema` 派生专用 schema，再拒绝 CR/LF；不改变 MCP/HTTP 其他 request id 的兼容范围。
- parser 保存已接受业务事件的 canonical payload。收到相同 eventId 时：
  - kind、sequence 和完整 payload 相同：返回空增量，不推进 `lastSequence`。
  - 任一字段不同：抛出 conflicting duplicate。
- `stream.ready` 仍只能出现一次，不参与业务事件 duplicate 容忍。

## 5. Theme IPC boolean 边界

Theme schema 模块新增 boolean result schema。`setTheme`、`toggleTheme` 和补偿 `setThemeMode(previousTheme)` 的每个返回值都先 parse，再进入 localStorage/DOM。parse 失败沿现有错误路径暴露；补偿返回非法值按补偿失败报告完整双错误上下文。

## 6. 单一 startup deadline

`start()` 在 spawn 前计算一次单调 deadline。每个阶段读取剩余毫秒：

1. sidecar ready 使用剩余预算。
2. health 使用 AbortController 和剩余预算，完成后清除 timer。
3. SSE ready 复用 event stream controller 和剩余预算。

剩余预算不为正时立即以当前阶段失败。health 不允许无限挂起；stop/generation 取消仍保持正常取消语义。不得新增 fallback、重试或阶段独立 timeout。

## 7. 兼容、验证与回滚

- 公共 tool/protocol、业务事件 envelope、localStorage key 和 IPC 方法不变。
- 每个行为先通过 public interface 红测复现，再最小实现。
- 若某组修复回归，可按 Contracts/MCP、Theme、SSE/startup 三组独立回滚；不修改数据库或迁移。
