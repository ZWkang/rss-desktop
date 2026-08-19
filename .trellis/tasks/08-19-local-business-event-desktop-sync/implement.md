# 本地业务事件与桌面静默同步执行计划

## 1. Contracts 与事件总线

- [x] Red：为 stream ready、entries change、scope change 与空 ID、非法 sequence、未知字段、不一致 items 增加严格契约测试。
- [x] Green：新增聚焦的 business event contracts 并从根入口导出。
- [x] Red：以真实临时 SQLite 验证成功/幂等成功按 transaction 顺序发布、失败零发布。
- [x] Green：实现 server-owned in-process event bus，并让 ReadingService 三类 mutation 在 repository 成功后统一 publish。

## 2. 认证 SSE endpoint

- [x] Red：真实 Hono 流测试覆盖 401、ready-first、single/batch/scope event、SSE id 对齐、取消清理与无敏感字段。
- [x] Green：新增 `/api/events`，挂载到现有认证 `/api` 下，并以严格 frame 编码订阅 event bus。
- [x] 更新服务索引端点清单，不把 token、内部连接或未来事件写入公共能力面。

## 3. Desktop main-process stream

- [x] Red：独立 parser 测试覆盖任意 chunk、CRLF/LF、多事件、非 SSE、ready 缺失、id mismatch、非法 JSON、sequence gap/duplicate。
- [x] Green：为 LocalServiceManager 增加唯一认证 event stream、ready 门禁、AbortController 与 generation-safe 清理。
- [x] Red：真实子进程/坏流 fixture 覆盖启动阻断、运行期 interrupted、对应 sidecar 终止、正常 stop 和旧 generation 迟到回调。
- [x] Green：将事件流纳入 local service 生命周期且不实现自动重连/fallback。

## 4. IPC 与 Renderer action

- [x] Red：preload/bridge 测试覆盖固定 channel、订阅/取消和不暴露 ipcRenderer/连接秘密；action 覆盖合法 parse 与非法事件显式失败。
- [x] Green：新增固定 main→renderer channel、per-window manager subscription、最小 preload API 和类型化 action。

## 5. FeedWorkspace 静默协调

- [x] Red：外部 mark-read 使未读行移除、counts 更新，但 opened article、滚动和焦点保持且无 toast/loading。
- [x] Green：抽取/复用 Reading event coordinator，立即应用确认 state/counts 并静默重读当前事实。
- [x] Red：外部 mark-unread 让未加载 Entry 进入范围；batch/scope 触发正确重读；Feed/Folder counts 更新。
- [x] Green：复用 scope/tag/search 与请求 generation，覆盖进入/离开范围和稳定排序。
- [x] Red：重复/旧 sequence、本地 mutation 迟到响应、快速切换 scope/tag/search、首次订阅窗口和重读失败行为。
- [x] Green：完成 event/mutation/list generation 协调；失败保留最后确认事实并显示可见错误。

## 6. 真实闭环与门禁

- [x] 真实官方 MCP client → MCP → authenticated business API → SQLite → SSE → Desktop subscriber 完成 unread → read → unread 往返。
- [x] `bun run --filter @agent-collab/contracts test`
- [x] `bun run --filter @agent-collab/contracts typecheck`
- [x] `bun run --filter @agent-collab/server test`
- [x] `bun run --filter @agent-collab/server typecheck`
- [x] `bun run --filter @agent-collab/mcp test`
- [x] `bun run --filter @agent-collab/mcp typecheck`
- [x] `bun run --filter @agent-collab/desktop test`
- [x] `bun run --filter @agent-collab/desktop typecheck`
- [x] `bun run --filter @agent-collab/desktop package`
- [x] `bun run --filter @agent-collab/desktop test:e2e`
- [x] `bun run check`
- [x] `bun run check:residue`
- [x] `git diff --check`
- [x] 确认无 Renderer token/端口、token query、WebSocket、事件持久表、静默断流、自动重启、成功 toast、正文 payload 或未接通领域占位事件。

`bun run check` 首轮的最终格式阶段曾被并行 theme 任务的未格式化测试文件阻断；该文件由其所有者完成格式化后，最终全仓复验通过，本任务未修改并行文件。

## 7. Trellis Check 自修复

- [x] 事件 contract 绑定 command 后置状态；scope 事件补充 repository 实际采用的 `committedAtMs`。
- [x] subscriber throw 与真实 SQLite trigger rollback 都证明已提交 HTTP 不伪失败、失败/回滚零事件。
- [x] SSE ready 复用 startup deadline；握手期 stop 不误报，运行期失败等待 SIGTERM 并在超时后 SIGKILL。
- [x] normal stop 回到 manager 既有 pre-start `starting` 语义，不残留虚假的 ready，也不新增未定义 stopped 状态。
- [x] Bun listener 只对 `/api/events` 调用 per-request `timeout(request, 0)`，空闲 SSE 超过默认十秒仍保持连接；普通 HTTP timeout 不变。
- [x] 修复 event 接管后的 load-more pending、旧 workspace counts、batch event-before-response、迟到 rejection 与 ArticleTopbar focus 竞态。
- [x] scope mark-read 更新可证明属于范围的 opened state；未打开 Duplicate member 使用独立确认 state override。
- [x] 整理事务后发布、认证 SSE、main/preload secret boundary 与 Renderer generation 规则，交由主会话通过 `trellis-update-spec` 写入长期规范。

Reviewer 当前复验：Contracts 106、Server 374、MCP 17、Desktop 307、CLI 5 与 root 27 tests 通过，lint/typecheck/format/residue/diff 通过。沙箱内 `codesign` 因无法访问 macOS Code Signing subsystem 误报签名失败；主会话在沙箱外验证锁定 Bun 1.2.19 `valid on disk` 且保留 Developer ID/Apple 信任链，随后重新 package、本次 app.asar E2E 3/3、根 `bun run check` 全部退出 0。

## 8. 运行期空闲断流修复

- [x] Red：通过真实 `startServer` 与认证 `/api/events` 建立 SSE，读取 ready 后保持至少 11 秒无业务事件，证明当前连接被 Bun 默认 idle timeout 关闭。
- [x] Green：只对 `/api/events` request 禁用 Bun idle timeout；普通 HTTP 请求保持 server 默认值，不新增 heartbeat/fallback/自动重连。
- [x] Regression：真实空闲 SSE 超过 10 秒仍保持连接，主动 abort 后完成清理；LocalServiceManager 聚焦测试稳定通过。
- [x] Package E2E：从本次重新生成的 app.asar 启动隔离 packaged app，三条真实流程通过并完成 Electron/sidecar 清理。
- [x] Live：精确关闭旧的异常 Electron/forge 进程，重新构建并启动开发实例；Electron、sidecar 跨过原断流窗口后持续存活，启动业务请求均为 200 且无新 `server_shutdown`。

真实 `startServer` 红测在 Bun 1.2.19 下约 12 秒打印默认 10 秒 idle timeout 并以 `ECONNRESET` 断流；修复后同一认证连接空闲 15 秒仍保持，随后主动 abort/cancel 和 server close 完成。开发实例重启后跨过同一窗口仍保持 Electron 与 sidecar 双进程存活，服务请求恢复。

## 风险与回滚点

- Contracts/event envelope 完成后先验证所有生产者/消费者，再进入 Electron 生命周期。
- SSE parser 与 manager 生命周期保持独立模块，发现 framing 或 generation 问题可单独回滚，不修改 Reading repository/SQLite schema。
- Renderer 协调优先抽取可测试纯函数；若 FeedWorkspace 集成回归，可保留 server event 链并回滚组件订阅，不伪装整体验收通过。
