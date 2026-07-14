# `@agent-collab/desktop`

RSS 阅读器的 Electron 桌面应用骨架，包含隔离 preload、oRPC MessagePort IPC、React renderer、主题和窗口控制。

产品阶段以根目录 [BLUEPRINT.md](../../BLUEPRINT.md) 为准，桌面端目标边界见 [ARCHITECTURE.md](../../ARCHITECTURE.md)。

```bash
bun run --filter @agent-collab/desktop start
bun run --filter @agent-collab/desktop test
bun run --filter @agent-collab/desktop package
bun run --filter @agent-collab/desktop test:e2e
```

当前首页只显示真实应用元数据和工程能力边界，尚未包含订阅管理、文章列表、阅读器或搜索界面。
