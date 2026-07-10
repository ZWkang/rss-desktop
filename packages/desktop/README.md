# `@agent-collab/desktop`

Agent Collab 的 Electron 桌面控制台骨架，包含隔离 preload、oRPC MessagePort IPC、React renderer、主题和窗口控制。

```bash
bun run --filter @agent-collab/desktop start
bun run --filter @agent-collab/desktop test
bun run --filter @agent-collab/desktop package
bun run --filter @agent-collab/desktop test:e2e
```

当前首页只显示真实应用元数据和仓库能力边界，不包含尚未接通的协作操作。
