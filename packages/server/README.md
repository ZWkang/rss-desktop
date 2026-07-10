# `@agent-collab/server`

Agent Collab 的中心控制面服务骨架。当前只包含服务索引、健康检查、结构化错误、请求日志和 SQLite 迁移基础设施。

```bash
bun run --filter @agent-collab/server dev
bun run --filter @agent-collab/server test
```

开发环境默认监听 `127.0.0.1:8787`，数据库路径为 `data/agent-collab-dev.sqlite`。`test` 与 `production` 环境必须显式提供 `DATABASE_PATH`。
