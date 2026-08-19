# 本地业务事件与桌面静默同步执行计划

## 1. Contracts 与事件总线

- [ ] Red：为 stream ready、entries change、scope change 与空 ID、非法 sequence、未知字段、不一致 items 增加严格契约测试。
- [ ] Green：新增聚焦的 business event contracts 并从根入口导出。
- [ ] Red：以真实临时 SQLite 验证成功/幂等成功按 transaction 顺序发布、失败零发布。
- [ ] Green：实现 server-owned in-process event bus，并让 ReadingService 三类 mutation 在 repository 成功后统一 publish。

## 2. 认证 SSE endpoint

- [ ] Red：真实 Hono 流测试覆盖 401、ready-first、single/batch/scope event、SSE id 对齐、取消清理与无敏感字段。
- [ ] Green：新增 `/api/events`，挂载到现有认证 `/api` 下，并以严格 frame 编码订阅 event bus。
- [ ] 更新服务索引端点清单，不把 token、内部连接或未来事件写入公共能力面。

## 3. Desktop main-process stream

- [ ] Red：独立 parser 测试覆盖任意 chunk、CRLF/LF、多事件、非 SSE、ready 缺失、id mismatch、非法 JSON、sequence gap/duplicate。
- [ ] Green：为 LocalServiceManager 增加唯一认证 event stream、ready 门禁、AbortController 与 generation-safe 清理。
- [ ] Red：真实子进程/坏流 fixture 覆盖启动阻断、运行期 interrupted、对应 sidecar 终止、正常 stop 和旧 generation 迟到回调。
- [ ] Green：将事件流纳入 local service 生命周期且不实现自动重连/fallback。

## 4. IPC 与 Renderer action

- [ ] Red：preload/bridge 测试覆盖固定 channel、订阅/取消和不暴露 ipcRenderer/连接秘密；action 覆盖合法 parse 与非法事件显式失败。
- [ ] Green：新增固定 main→renderer channel、per-window manager subscription、最小 preload API 和类型化 action。

## 5. FeedWorkspace 静默协调

- [ ] Red：外部 mark-read 使未读行移除、counts 更新，但 opened article、滚动和焦点保持且无 toast/loading。
- [ ] Green：抽取/复用 Reading event coordinator，立即应用确认 state/counts 并静默重读当前事实。
- [ ] Red：外部 mark-unread 让未加载 Entry 进入范围；batch/scope 触发正确重读；Feed/Folder counts 更新。
- [ ] Green：复用 scope/tag/search 与请求 generation，覆盖进入/离开范围和稳定排序。
- [ ] Red：重复/旧 sequence、本地 mutation 迟到响应、快速切换 scope/tag/search、首次订阅窗口和重读失败行为。
- [ ] Green：完成 event/mutation/list generation 协调；失败保留最后确认事实并显示可见错误。

## 6. 真实闭环与门禁

- [ ] 真实官方 MCP client → MCP → authenticated business API → SQLite → SSE → Desktop subscriber 完成 unread → read → unread 往返。
- [ ] `bun run --filter @agent-collab/contracts test`
- [ ] `bun run --filter @agent-collab/contracts typecheck`
- [ ] `bun run --filter @agent-collab/server test`
- [ ] `bun run --filter @agent-collab/server typecheck`
- [ ] `bun run --filter @agent-collab/mcp test`
- [ ] `bun run --filter @agent-collab/mcp typecheck`
- [ ] `bun run --filter @agent-collab/desktop test`
- [ ] `bun run --filter @agent-collab/desktop typecheck`
- [ ] `bun run --filter @agent-collab/desktop package`
- [ ] `bun run --filter @agent-collab/desktop test:e2e`
- [ ] `bun run check`
- [ ] `bun run check:residue`
- [ ] `git diff --check`
- [ ] 确认无 Renderer token/端口、token query、WebSocket、事件持久表、静默断流、自动重启、成功 toast、正文 payload 或未接通领域占位事件。

## 风险与回滚点

- Contracts/event envelope 完成后先验证所有生产者/消费者，再进入 Electron 生命周期。
- SSE parser 与 manager 生命周期保持独立模块，发现 framing 或 generation 问题可单独回滚，不修改 Reading repository/SQLite schema。
- Renderer 协调优先抽取可测试纯函数；若 FeedWorkspace 集成回归，可保留 server event 链并回滚组件订阅，不伪装整体验收通过。
