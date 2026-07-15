# `@agent-collab/contracts`

RSS 阅读器的跨进程运行时契约包。当前提供 API 信封、服务索引、健康检查、桌面应用元数据、本地服务生命周期、Feed、Entry、创建/刷新/查询结果和稳定错误 schema，并从 Zod schema 推导 TypeScript 类型。

阅读状态、搜索和 AI 派生数据契约尚未实现；只有数据第一次真实跨越 HTTP 或 IPC 边界时才会加入。

这个包不依赖 Electron、Hono、SQLite 或其他工作区包。

产品阶段以根目录 [BLUEPRINT.md](../../BLUEPRINT.md) 为准，跨边界演进条件见 [ARCHITECTURE.md](../../ARCHITECTURE.md)。

```bash
bun run --filter @agent-collab/contracts test
bun run --filter @agent-collab/contracts typecheck
```
