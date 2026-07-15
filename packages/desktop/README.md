# `@agent-collab/desktop`

RSS 阅读器的 Electron 桌面应用，包含隔离 preload、oRPC MessagePort IPC、随包本地服务生命周期、React renderer、主题和窗口控制。

产品阶段以根目录 [BLUEPRINT.md](../../BLUEPRINT.md) 为准，桌面端目标边界见 [ARCHITECTURE.md](../../ARCHITECTURE.md)。

```bash
bun run --filter @agent-collab/desktop start
bun run --filter @agent-collab/desktop test
bun run --filter @agent-collab/desktop package
bun run --filter @agent-collab/desktop test:e2e
```

当前首页提供真实的 Feed URL 添加、来源选择、手动刷新、持久化统计和抓取/解析诊断。主进程自动管理应用资源中的 Bun runtime 与服务入口，Renderer 不持有本地端口、访问凭据或数据库路径。文章列表、阅读器、阅读状态和搜索界面属于后续阶段，当前没有占位入口。
