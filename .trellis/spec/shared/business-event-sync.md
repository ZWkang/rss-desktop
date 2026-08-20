# 本地业务事件与桌面静默同步闭环

## 1. Scope / Trigger

- 触发条件：新增或修改业务写入后的跨进程同步、`GET /api/events`、业务事件 schema、Electron sidecar 事件流、main→preload 通知、Renderer Reading 状态协调或相关生命周期。
- 目标：让 Desktop、MCP、CLI 等调用方共享同一业务写入口；数据库提交后的权威事实通过认证 SSE 到达已打开 Desktop，并在不打断阅读上下文的前提下同步界面。
- 当前事件领域只包含已经接通的 Reading 单篇、显式批量与范围 `mark-read`。新领域必须先有真实 mutation、消费者和验收用例，不能提前创建占位事件。

真实链路：

```text
Desktop / MCP / CLI
  → authenticated Reading HTTP command
  → ReadingService → SQLite transaction commit
  → BusinessEventBus
  → authenticated GET /api/events (SSE)
  → Electron LocalServiceManager
  → fixed main→preload channel
  → Renderer schema parse
  → FeedWorkspace confirmed patch + silent reread
```

## 2. Signatures

### Contracts

```ts
const BUSINESS_EVENT_VERSION = 1;

type BusinessEventReadyFrame = {
  version: 1;
  kind: 'stream.ready';
  eventId: string;
  sequence: number;
  occurredAtMs: number;
  connectionId: string;
};

type ReadingEntriesChangedBusinessEvent = {
  version: 1;
  kind: 'reading.entries-changed';
  eventId: string;
  sequence: number;
  occurredAtMs: number;
  requestId: string;
  change:
    | { type: 'entry'; entryId: string; command: ReadingEntryCommand; result: ReadingEntryCommandResult }
    | { type: 'batch'; entryIds: string[]; command: ReadingEntryCommand; result: ReadingBatchCommandResult };
};

type ReadingScopeChangedBusinessEvent = {
  version: 1;
  kind: 'reading.scope-changed';
  eventId: string;
  sequence: number;
  occurredAtMs: number;
  requestId: string;
  change: {
    scope: ReadingScopeCommandScope;
    command: 'mark-read';
    committedAtMs: number;
    result: ReadingScopeCommandResult;
  };
};
```

### Server / HTTP

```ts
type BusinessEventBus = {
  currentSequence(): number;
  createReadyFrame(): BusinessEventReadyFrame;
  publish(payload: BusinessEventPayload): BusinessEvent;
  subscribe(listener: (event: BusinessEvent) => void, onError: (error: unknown) => void): () => void;
};

GET /api/events
Authorization: Bearer <per-launch LOCAL_API_TOKEN>
Content-Type: text/event-stream
```

每个 SSE frame 使用 `event: business-event`，并要求 SSE `id` 精确等于 JSON payload 的 `eventId`。Bun listener 只对 pathname 精确为 `/api/events` 的请求调用 `server.timeout(request, 0)`；普通 HTTP 保留默认 idle timeout。

### Desktop

```ts
type LocalServiceManager = {
  subscribeBusinessEvents(listener: (event: BusinessEvent) => void): () => void;
  // existing start/request/stop/status methods omitted
};

type AgentCollabDesktopBridge = {
  platform: NodeJS.Platform;
  subscribeBusinessEvents(listener: (event: unknown) => void): () => void;
};
```

唯一 IPC channel 为 `agent-collab:business-event`。Renderer action 必须再次调用 `businessEventSchema.parse`，组件不能直接导入 Electron 或连接本地 SSE。

## 3. Contracts

- `version` 固定为 1；identity 原始输入先拒绝任意 CR/LF，再 trim 并要求非空；`sequence` 为正整数，`occurredAtMs/committedAtMs` 为合法非负毫秒时间。
- bus 初始 sequence 为 1；ready 使用当前 sequence；每个 publish 先递增再发布。事件在分发前 schema parse 并 deep-freeze。
- 单篇事件的 result state 必须属于请求 Entry；批量 response ID 集合必须与请求精确相同。每个 command 必须由最终 state 证明：例如 `mark-read → isRead=true`、`archive → archived+read+not-later`。
- ReadingService 只在 repository transaction 成功返回后 publish；校验失败、SQLite trigger 回滚、目标缺失或其他异常都产生零事件。调用方身份不参与 publish 判断。
- subscriber listener 抛错时，bus 移除该 subscriber 并调用其 error handler，但不把已经提交的业务 HTTP 改写为失败。
- SSE 位于现有 Bearer auth 之后；token 只放 Authorization header，不进入 URL、payload、Renderer、日志或公共错误。事件不得含正文、summary、Feed URL、数据库路径或任意 Error 序列化。
- LocalServiceManager 在 spawn 前建立一次单调 startup deadline；sidecar-ready、可 abort 的 health 与 SSE-ready 逐段只消费剩余预算，之后才能进入 `ready`。stop 必须主动 abort 当前 generation 的 startup wait 并清理 timer/listener。
- 真实子进程的 stage-specific timeout 测试必须先用 socket/marker 证明已经进入目标阶段，再断言对应 `stage` 与错误；不能用亚百毫秒总预算假定并发测试环境中的 spawn/ready 必然完成。共享 deadline 回归应让两个连续阶段各自的延迟小于总预算、延迟之和大于总预算，并证明第二阶段已开始但未 ready，不能只靠脆弱的墙钟上限推断没有补充预算。
- 已接受的业务事件按 schema-normalized 完整 payload 幂等：相同 eventId、sequence、payload 的重复帧返回空增量且不推进 sequence；相同 ID 的冲突 payload、相同 sequence 的不同 ID 和重复 ready 仍失败。
- 流启动失败进入 `failed(stage='event-stream')`；运行期 EOF、解析错误或 sequence gap 进入 `interrupted(stage='event-stream')`。对应 sidecar 先 SIGTERM 并等待，超时 SIGKILL；失败清理不能吞掉。
- ready 后进程退出与 socket 断流可能在同一轮发生；child `exit` 拥有 `runtime` 归因优先级。manager 必须记录自己为事件流清理实际请求过的 `SIGTERM` / `SIGKILL`：只有 exit signal 与请求集合匹配，或受控 handler 以 code 0 退出，才保留 `event-stream`；外部信号或非零退出必须稳定覆盖为 `runtime`，不能依赖回调到达顺序或毫秒 grace。
- 正常 stop 先 abort SSE，再终止 sidecar并等待 completion，不发布 interrupted；旧 generation 的 stream/exit 不能覆盖新状态。首版不自动重连、不 replay、不退化为 Reading 轮询。
- Renderer 以 event sequence 与各自 mutation/list/count generation 协调。事件到达后，旧 HTTP success 不再写 state/counts/list；精确校验过的本地 batch success 只可完成选择清理和本地成功反馈。旧 failure 不得在更新事件后写入 Notice。
- 外部成功是静默同步：可更新顶部状态、列表和 counts，但不显示成功 toast、不进入首屏 loading、不自动选择下一篇；当前 opened Entry 的正文快照、scroll 和焦点保持。
- 事件让 Entry 新进入未加载窗口、scope 事件不携带无界 items，或 membership 无法仅靠局部事实确定时，后台重读当前 scope/tag/search 的首窗和相关 counts。重读绑定 context/list/count generation，失败保留最后确认列表/正文并显示可见错误。

## 4. Validation & Error Matrix

| 条件 | 结果 |
| --- | --- |
| 缺少或错误 Bearer token | `/api/events` 返回 401，不建立 subscriber |
| 首帧不是 ready、SSE id 不匹配、JSON/schema 非法、sequence 跳跃/倒退、冲突 duplicate、重复 ready 或截断 EOF | 启动期 `failed/event-stream`；运行期 `interrupted/event-stream`，终止对应 sidecar |
| 相同 eventId、sequence、payload 的业务事件重复帧 | 幂等忽略，输出空增量且不推进 sequence |
| ready 在 `startupTimeoutMs` 内未到达 | abort stream、进入 `failed/event-stream`、终止 sidecar |
| 认证 SSE 空闲超过 Bun 默认 10 秒 | 连接保持；仅该 request 关闭 idle timeout |
| 正常 Desktop stop / app quit | abort + 等待流结束 + 终止 sidecar；无 interrupted、无孤儿进程 |
| ready sidecar 退出且 socket 同时断开 | 稳定进入 `interrupted/runtime`；断流回调不得覆盖为 `event-stream` |
| sidecar 忽略 SIGTERM | shutdown timeout 后 SIGKILL；清理错误保留在生命周期 error |
| Reading transaction 回滚或命令失败 | HTTP 按原错误失败，事件数量不变 |
| subscriber 写流抛错 | 坏 subscriber 被移除/关闭；已提交 mutation HTTP 仍成功 |
| command 与 event state 矛盾或 batch ID 不一致 | contracts parse 失败，不向外发送或应用 |
| 外部事件晚于本地请求、早于旧 HTTP response | event 事实胜出；旧 response 不倒写 state/counts/list/Notice |
| event 打断 load-more 或快速切 scope | 旧分页失效且 pending 被清；旧 silent reread 不进入新上下文 |
| scope mark-read 让 opened unread Entry 离开列表 | 列表行移除，右栏 state 按 committedAtMs 更新，正文/scroll/focus 保留 |

## 5. Good / Base / Bad Cases

- Good：官方 MCP client 标记当前未读文章已读，SQLite 提交后 sequence 递增；Desktop 立即更新 counts/顶部状态并移除未读行，正文、滚动和焦点保持；标记回未读后静默重读让文章重新进入列表。
- Good：本地 batch 的 SSE 比 HTTP response 先到。事件拥有业务事实，迟到 response 只清除已确认 IDs 的选择并显示本地操作反馈，不回写旧 state。
- Base：应用无业务写入，认证 SSE 空闲 11 秒以上仍保持；关闭应用后 stream subscriber、Electron 与 sidecar 都被清理。
- Base：窗口未加载某个 Entry，外部 mark-unread 使其进入当前范围；silent first-window reread补齐成员，不靠局部 state 拼造完整 Entry。
- Bad：Renderer 使用 `EventSource('http://127.0.0.1:<port>/api/events?token=...')`，泄漏连接秘密并绕过 main process。
- Bad：业务 route 在调用 service 前或 catch/finally 中发布事件，导致回滚也通知成功。
- Bad：stream 断开后静默改成每秒轮询列表、自动重连或继续展示 ready，掩盖一致性保证已丢失。
- Bad：用变化的 aria label 作为状态按钮 React key；外部事件翻转状态时 DOM 被卸载，用户焦点丢失。

## 6. Tests Required

- Contracts：ready/entry/batch/scope 合法帧；空 ID、未知字段、非法 sequence/time、command-state 矛盾、batch ID 不一致必须失败。
- Event bus/Reading service：真实 SQLite 成功、幂等成功、scope、target 缺失、真实 trigger rollback；失败零事件；subscriber throw 后 mutation HTTP 仍 200。
- SSE route：真实 auth 401、ready-first、SSE id、连续 sequence、single/batch/scope、取消后 subscriber count 为 0、无 token/正文泄漏。
- Bun listener：真实 socket 读取 ready 后空闲 11 秒，stream 仍未结束；普通 HTTP timeout 配置不改变。
- Parser/manager：任意 byte chunk、CRLF/LF、多 frame、identical/conflicting duplicate、单一 startup deadline、health hang/abort、content type、id mismatch、坏 JSON、gap/truncated EOF、stop during ready/health/SSE handshake、runtime EOF、忽略 SIGTERM、normal stop、旧 generation。真实进程 timeout 用例必须通过阶段 marker 证明失败发生前已进入预期 health/SSE 阶段；共享 deadline 用两个阶段延迟之和超过总预算来验证，不使用亚百毫秒预算或单独的 elapsed 上限作为阶段归因证据。
- IPC/action：main 只发送固定 channel；窗口关闭精确 unsubscribe；preload 不暴露 `ipcRenderer`；action 二次 parse，非法 event 显式抛错。
- Renderer：真实 unread 外部 mark-read 保持 opened DOM/scroll/topbar focus/no toast/loading；mark-unread 新进入；scope opened、load-more pending、duplicates override、SSE-first batch、旧 counts、迟到 success/rejection、重复/旧 event、快速 context 切换和 silent reread failure。
- 集成：官方 MCP client → MCP → Bearer business API → SQLite → SSE，验证 ready seq1、read/idempotent/unread/idempotent 的连续 sequence、SSE id 与最终列表/counts。
- 打包：沙箱外验证官方 Bun code signature，重新 package 生成 app.asar，再跑 Desktop E2E；旧 app.asar 不能作为当前源码证据。

## 7. Wrong vs Correct

### Wrong

```ts
// transaction 是否提交未知，且 caller-specific 路径容易漏发。
if (caller === 'mcp') eventBus.publish({ kind: 'reading.entries-changed', ...payload });
return repository.setReadState(entryId, command, now());
```

```tsx
// response 可能比更新的 SSE 晚到，直接覆盖权威事件。
const result = await commandReadingEntry(entryId, request);
setEntries((current) => applyResult(current, result));
```

### Correct

```ts
const result = repository.setReadState(entryId, command, now()); // transaction 已成功返回
eventBus.publish({
  kind: 'reading.entries-changed',
  requestId: correlation.requestId,
  change: { type: 'entry', entryId, command, result },
});
return result;
```

```tsx
// 事件拥有提交事实；所有异步结果必须同时绑定 context 与 generation。
if (contextVersion !== readingContextVersion.current) return;
if (mutationVersion !== readingMutationRequestVersion.current) return;
applyConfirmedBusinessEvent(event);
void silentlyReloadCurrentWindow(event.sequence);
```
