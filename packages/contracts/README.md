# `@agent-collab/contracts`

RSS 阅读器的跨进程运行时契约包。当前只提供 API 信封、服务索引、健康检查和桌面应用元数据 schema，并从 Zod schema 推导 TypeScript 类型。

Feed、文章、阅读状态和搜索契约尚未实现；只有数据第一次跨越 HTTP 或 IPC 边界时才会加入。

这个包不依赖 Electron、Hono、SQLite 或其他工作区包。

产品阶段以根目录 [BLUEPRINT.md](../../BLUEPRINT.md) 为准，跨边界演进条件见 [ARCHITECTURE.md](../../ARCHITECTURE.md)。

```bash
bun run --filter @agent-collab/contracts test
bun run --filter @agent-collab/contracts typecheck
```
