# `@agent-collab/server`

RSS 阅读器的本地服务基础层。当前只包含服务索引、健康检查、结构化错误、请求日志和 SQLite 迁移基础设施。

Feed 发现、抓取、解析、文章存储和搜索尚未实现，也没有对应占位路由。

产品阶段以根目录 [BLUEPRINT.md](../../BLUEPRINT.md) 为准，服务端目标边界见 [ARCHITECTURE.md](../../ARCHITECTURE.md)。

```bash
bun run --filter @agent-collab/server dev
bun run --filter @agent-collab/server test
```

开发环境默认监听 `127.0.0.1:8787`，数据库路径为 `data/agent-collab-dev.sqlite`。`test` 与 `production` 环境必须显式提供 `DATABASE_PATH`。
