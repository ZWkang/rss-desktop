# `@agent-collab/contracts`

Agent Collab 的跨进程运行时契约包。当前提供 API 信封、服务索引、健康检查和桌面应用元数据 schema，并从 Zod schema 推导 TypeScript 类型。

这个包不依赖 Electron、Hono、SQLite 或其他工作区包。

```bash
bun run --filter @agent-collab/contracts test
bun run --filter @agent-collab/contracts typecheck
```
