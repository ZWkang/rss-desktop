# 本地业务事件与桌面静默同步设计

## 1. 真实链路与职责

```text
Desktop / MCP / future CLI
  → authenticated loopback Reading command HTTP
  → ReadingService
  → ReadingRepository transaction → SQLite commit
  → local BusinessEventBus.publish(validated event)
  → authenticated GET /api/events (SSE)
  → Electron LocalServiceManager (token stays private)
  → fixed main→preload IPC channel
  → Renderer action parses event again
  → FeedWorkspace event coordinator
  → immediate confirmed state/count patch + silent fact reread
```

Contracts 只拥有跨网络/进程帧。Server 拥有 in-process bus、SSE 编码和事务后发布。Desktop main 拥有连接与失败生命周期；preload 只暴露订阅函数；Renderer action 是第二解析边界。MCP 不感知事件传输，继续只调用业务 API。

## 2. 为什么使用 SSE

当前链路只需要服务端向一个本地客户端推送已提交事实，不需要客户端在实时连接上发命令。SSE 复用现有 HTTP server、Bearer auth、request id 和 loopback 安全边界；相比 WebSocket 少一套握手、双向协议与连接身份模型。

Renderer 不能使用原生 `EventSource`：它无法安全持有 `LOCAL_API_TOKEN`，而 query token 会泄漏。主进程使用带 Authorization 的 `fetch` 读取 SSE，再把严格事件投影到固定 IPC channel。

首版没有 silent reconnect/replay。连接异常意味着一致性保证已经丢失，manager 进入 interrupted 并停止 sidecar。窗口重新建立或应用重启会建立新流并从当前数据库事实协调，不需要伪造历史事件。

## 3. 公共事件契约

事件 envelope 固定 `version: 1`、`eventId`、`sequence`、`occurredAtMs` 与 discriminant。SSE ready 帧给出当前 sequence 和唯一 connection id；变更帧携带原业务 request id。

Reading change 按结果规模分三类：

- `entries`：单篇或显式批量，携带 repository 已确认的 state items、affected count（单篇允许以是否变化之外的确认语义表示）和 counts；
- `scope`：跨分页范围命令，携带规范化 scope、command、repository 实际采用的 `committedAtMs`、affected count 与 counts，不发送可能无界的 Entry 列表；
- ready：只用于校验连接和初始 sequence，不代表数据变更。

业务事件不携带正文、summary、URL、数据库路径、token 或任意 Error。事件 bus 在 publish 边界用 schema parse；SSE consumer 和 Renderer action分别再次 parse。

## 4. 发布时机与顺序

`ReadingService` 的 mutation 方法接收显式 correlation context（至少 request id）。方法先解析输入，再调用 repository transaction。只有 repository 返回成功结果后才构造并发布事件；任何异常直接抛出，发布不会发生。

单进程 bus 为每个 publish 分配单调 sequence 和 event id，并同步通知订阅者。同步 publish 保留数据库提交顺序；订阅者异常不得让已提交业务请求伪装失败，但 bus 必须通过受控错误路径让事件流关闭并由 Desktop 显式中断。事件 payload 在入队前冻结，消费者不能修改共享事实。

当前全部 Reading mutation HTTP 路由传入 `context.get('requestId')`。MCP 已传播自己的 request id，Desktop 请求由 server 生成；caller 类型不会进入 publish 条件。

## 5. SSE 协议与失败

`GET /api/events` 位于现有 `/api` auth 中间件后。连接响应必须是 `text/event-stream`、`cache-control: no-cache`，先写 ready，再订阅 bus。每条业务事件使用：

```text
id: <eventId>
event: business-event
data: <single-line strict JSON>

```

主进程 parser 必须支持 TCP chunk 任意切分、CRLF/LF、多个连续 event，并拒绝：非 SSE content type、data 不是单行合法 JSON、SSE id 与 payload 不同、ready 缺失、sequence 跳跃/倒退、重复 event id 携带不同 payload或未知帧。正常 AbortController cancel 与应用 stop 是预期关闭。

事件 stream 是 local service ready 的依赖：health 成功后还需在现有 startup deadline 内完成 SSE ready 验证。运行期异常调用同一 generation-safe failure 路径，取消 stream、等待对应 sidecar 退出并在 shutdown timeout 后强制终止、清空 connection，并进入 interrupted；旧 generation 的迟到回调不能中断新进程。正常 stop（包括握手期间 stop）只取消当前 generation，不写 failed/interrupted。

Bun `Bun.serve` 默认会在响应连续 10 秒没有传输字节时关闭连接，流式响应同样受影响。`/api/events` 正常情况下可能长时间没有业务事件，因此 server adapter 必须只对该认证 SSE request 调用 `server.timeout(request, 0)`；不得提高所有 HTTP 请求的全局 idle timeout，也不得用无业务含义的伪事件绕过 parser。真实 server 回归测试必须让 ready 后的流空闲超过默认阈值并证明连接仍未结束。

## 6. Electron 与 Renderer 边界

`IPC_CHANNELS` 新增唯一 main→renderer business event channel。`createWindow()` 为每个窗口订阅 manager，经 `webContents.send` 发送已验证 frame，并在窗口关闭时取消。preload 只暴露：

```ts
subscribeBusinessEvents(listener: (event: unknown) => void): () => void
```

preload 内部只监听固定 channel，不暴露 `ipcRenderer`。Renderer action 解析共享 schema 后再调用业务 listener。组件只订阅 action，不导入 Electron。

## 7. FeedWorkspace 协调

组件增加一个稳定订阅 effect；回调通过 ref/useEffectEvent 读取最新 selection、entries 和 opened snapshot，避免每次渲染重连全局监听。订阅建立后立即发起一次静默事实协调，覆盖 loader→listener 的时间窗。

处理 entries 事件时：

1. 以 sequence/eventId 拒绝旧或重复事件。
2. 提升 reading mutation generation，使更早发出的本地命令响应不能覆盖事件后的事实。
3. 立即应用 counts；若事件包含当前 opened Entry 的 state，只更新其状态，不替换 `entry` 正文快照。
4. 对已加载行应用同一 `entryMatchesReadingSelection` 和排序规则；离开当前范围只删除中栏行，不清空 opened Entry。
5. 后台以当前 scope/tag/search 条件重读首个窗口、全局 counts、Feed/Folder unread counts。旧上下文响应丢弃；事件接管首窗时解除旧 load-more pending，重读期间保留现有列表且不显示 initial loading。Duplicate 视图对尚未打开的 member 使用独立确认 state override，不能依赖当前 Reading 列表恰好已有完整 Entry。

scope 事件没有无界 items，直接进行步骤 2、3、5；若当前 opened Entry 明确属于事件 scope，可按 `mark-read` 与 committed timestamp 更新其 read state，否则等待下次显式读取，不猜测成员关系。

静默协调成功不 toast。失败复用可见 Notice/error 状态并保留最后确认 UI；不能吞错或清空正文。

## 8. 竞态与回滚

- bus sequence 以 SQLite transaction 返回顺序为准；Renderer 只接受递增序列。
- 本地 mutation response 与事件是两个独立确认通道，逻辑必须幂等；事件提升 generation 后，迟到 HTTP response只能触发事实重读，不能回写旧 state。
- 较旧 batch success 仍可基于 action 已验证的精确请求/响应 IDs 完成选择清理与本地成功反馈，但不能回写 state/counts/list；较旧 single/batch rejection 不得在更新 event 后写入过时 Notice。
- 快速切 scope/search/tag 时，静默重读绑定 reading context/list generation；旧结果不落地。
- rollback 只需移除事件 contracts、server bus/SSE、manager stream 与 Renderer subscription；不改 SQLite schema，不影响现有同步 HTTP 命令事实。

## 9. 验证边界

- Contracts：strict parse 和非法联合。
- Server：真实临时 SQLite + 真实 Hono stream，证明 commit 后发布、失败不发布、认证和 SSE 顺序。
- Desktop unit：chunk parser、manager generation/abort、preload/action boundary、FeedWorkspace 状态与竞态。
- Full chain：官方 MCP client 调用真实 MCP → business API → SQLite → SSE → Desktop subscription，验证已读/未读往返与 UI 上下文保持。
- Package E2E：真实 app.asar/sidecar 连接事件流，关闭无孤儿进程；不需要视觉改版截图。
