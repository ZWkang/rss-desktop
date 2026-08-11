# 仓库现状证据

## 当前运行链路

```text
Renderer action
  -> oRPC / preload MessagePort
  -> Electron main IPC handler
  -> LocalServiceManager.request()
  -> Bearer-authenticated loopback HTTP
  -> packages/server route/service/repository
  -> SQLite / controlled network boundary
```

证据：

- `packages/desktop/src/main.ts`：Electron ready 后创建 `LocalServiceManager`，创建窗口并异步启动本地 sidecar；`before-quit` 负责关闭 sidecar。
- `packages/desktop/src/local-service/manager.ts`：每次启动生成随机 `LOCAL_API_TOKEN`，以 `SERVER_HOST=127.0.0.1`、`SERVER_PORT=0` 启动 Bun sidecar，并在请求时注入 Bearer token。
- `packages/server/src/middleware/local-api-auth.ts`：存在 token 时，所有路由都需要 timing-safe Bearer 认证。
- `packages/server/src/app.ts` 与 `packages/server/src/routes/`：已经存在 Feed、Folder、Entry、Reading、Search、Tag、Rule、Duplicate、OPML 和 reading-data 等业务 HTTP 路由。
- `packages/desktop/src/ipc/*/handlers.ts`：大部分桌面业务操作已经通过本地 HTTP API 执行，并在边界解析 `@agent-collab/contracts` schema。

## 当前缺口

- `packages/cli/src/cli.ts` 只实现 `help`、`version` 和未知参数错误；没有连接发现、认证、JSON 输出或业务命令。
- 仓库没有 MCP SDK、MCP server package、transport、tool registry 或协议测试。
- 本地 sidecar 的随机端口和 token 只存在于 Electron main 内存中，外部进程当前没有受控发现机制。
- 当前 HTTP endpoint 列表是服务索引，不是带输入/输出 schema、风险等级和 Agent 语义的公共能力 registry。
- 文件导入导出依赖 Electron main 的原生文件对话框与 pending session；窗口、外链、主题、语言也属于桌面原生边界，不能直接等同于无人值守业务工具。

## 首版 Reading 能力证据

- 现有 `GET /api/reading/entries?scope=unread` 使用共享 query/response schema 和稳定 cursor，但返回的 `ReadingEntry` 包含 `summary`、`contentHtml` 与 `contentText`；Agent 默认响应必须主动投影，不能直接透传。
- `GET /api/reading/counts` 返回五类权威计数；单篇 `POST /api/reading/entries/:entryId/commands` 已返回确认后的 state 与 counts。
- Reading repository 的 `mark-read` 使用 `COALESCE(read_at_ms, ?)`，`mark-unread` 写 `NULL`；重复命令已有真实幂等语义。
- `GET /api/entries/:entryId/content` 只读取现有 effective content；`POST .../content/extraction` 会联网并写快照，因此首版 `includeContent` 只能调用前者。

## Desktop 设置与可见状态证据

- Settings 已有 `advanced` 分区，但 `SettingsShell` 当前除 appearance 外都渲染 ComingSoon；没有通用配置持久化层。
- Home 左栏 footer 已固定显示 avatar、本地数据库/版本/平台、现有 business `ServiceStatusBadge` 和设置按钮；MCP 必须增加独立入口而不能替换该 badge。
- Home 已通过真实 IPC 定时轮询 business sidecar 状态；MCP 可以复用轮询模式，但必须使用独立契约、独立状态和请求代次。
- Electron Forge 当前把 business Bun runtime 与 JS entry 打进 extra resources；独立 MCP sidecar 应复用同一随包 runtime，并新增真实 MCP entry resource。

## 初步架构约束

- 公共能力的唯一语义应落在跨包契约与真实业务 API 上，而不是复制 Renderer action 或 server repository。
- CLI 与 MCP 应作为公共能力的适配器；Skill 应组合原子能力，不拥有新的隐藏执行路径。
- MCP 是否必须是独立常驻进程、采用何种 transport，以及外部认证材料如何交付，仍属于产品和安全决策，不能从现有代码自动推出。
- 首版能力范围需要产品确认；仓库证据只能证明哪些能力已存在，不能决定哪些写操作应该授权给 Agent。
