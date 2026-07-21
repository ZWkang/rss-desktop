# `@agent-collab/contracts`

本地优先 RSS 阅读器的跨进程运行时契约源。当前所有类型都从 Zod schema 推导，覆盖：

- API 信封、服务索引、健康检查、桌面应用元数据、本地服务生命周期与稳定错误。
- Feed、Entry、单来源/全局条目分页，以及订阅创建、查询和刷新结果。
- 直接 Feed 与网页公开声明的 discovery 请求、候选和结果。
- Folder 层级、`Feed.folderId`、OPML 预检/导入/导出，以及 Electron 文件会话结果。
- `lastHttpStatus`、`consecutiveFailureCount`、`lastError` 和 `updated | unchanged | not-modified` 抓取诊断，以及共享的 30 分钟刷新周期常量。
- 远程媒体缓存状态与缓存操作结果。

阅读状态、搜索和 AI 派生数据契约尚未实现；只有数据第一次真实跨越 HTTP 或 IPC 边界时才会加入。

这个包不依赖 Electron、Hono、SQLite 或其他工作区包。

产品阶段以根目录 [BLUEPRINT.md](../../BLUEPRINT.md) 为准，跨边界演进条件见 [ARCHITECTURE.md](../../ARCHITECTURE.md)。

```bash
bun run --filter @agent-collab/contracts test
bun run --filter @agent-collab/contracts typecheck
```
