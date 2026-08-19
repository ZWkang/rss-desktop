# Multica 实时同步参考与本项目取舍

## 结论

Multica 的 CLI 不直接控制网页。CLI 通过与 Web 共用的 HTTP mutation 修改服务端事实；handler/service 在成功写入后发布领域事件；事件总线把事件广播到 workspace WebSocket；前端收到事件后精确 patch 或 invalidate 查询缓存。

可复用的原则是“所有写入来源共享业务 mutation 与领域事件”，不是复制它的云端多 workspace/Redis/WebSocket 拓扑。

## 源码证据

- `<multica-root>/server/cmd/multica/cmd_issue.go`：CLI `issue update` 最终调用统一 `PUT /api/issues/:id`。
- `<multica-root>/server/internal/handler/issue.go`：数据库更新成功后发布 `issue:updated`，payload 携带服务端确认快照与 membership 变化标志。
- `<multica-root>/server/internal/events/bus.go`：进程内同步领域事件总线。
- `<multica-root>/server/cmd/server/listeners.go`：非个人事件统一投影后广播到 workspace scope。
- `<multica-root>/packages/core/realtime/use-realtime-sync.ts`：不按 actor id 过滤自身事件；mutation 与实时 handler 以幂等协调避免同用户多标签页丢事件。
- `<multica-root>/packages/core/issues/ws-updaters.ts`：已加载缓存做精确 patch，成员关系无法可靠判断时 invalidate/refetch。

## 本项目事实

- 业务 sidecar 与 Desktop 都在本机，首版只有单向 server→Desktop 通知。
- 本地服务使用每次启动生成的 `LOCAL_API_TOKEN`；秘密只存在 Electron main process。
- Renderer 当前没有 React Query，全局 Reading 状态由 `FeedWorkspace` 与 request generation 管理。
- MCP 已通过同一认证业务 HTTP command 写 Reading state，最小闭环只包含单篇已读/未读。

## 取舍

- 选择认证 SSE 而非 WebSocket：满足单向通知并复用现有 HTTP/auth；Renderer 不直连。
- 建立通用 versioned envelope，但首版只实现真实 Reading mutation 事件，不创建未来领域占位。
- entries 事件携带确认 state/counts；membership 不可判定或新进入未加载窗口时静默重读服务端事实。
- 不做 Redis、事件表或历史 replay。sequence 只保证单进程连接顺序；新连接以当前事实协调。
- 断流不静默退化成轮询。事件流是 Desktop ready 依赖，异常显式进入 failed/interrupted 并清理对应 sidecar。
