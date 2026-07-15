# `@agent-collab/server`

RSS 阅读器的本地 Feed 服务。当前包含服务索引、健康检查、结构化错误、请求日志、安全 HTTP 获取、RSS/Atom/JSON Feed 解析、标准化、去重和 SQLite 持久化查询。

当前只接受明确的公开 HTTP(S) Feed URL，并支持创建、列表、详情、条目分页与手动刷新。网页自动发现、OPML、后台调度、条件请求、正文提取、阅读状态和搜索尚未实现，也没有对应占位路由。

产品阶段以根目录 [BLUEPRINT.md](../../BLUEPRINT.md) 为准，服务端目标边界见 [ARCHITECTURE.md](../../ARCHITECTURE.md)。

```bash
bun run --filter @agent-collab/server dev
bun run --filter @agent-collab/server test
```

开发环境默认监听 `127.0.0.1:8787`，数据库路径为 `data/agent-collab-dev.sqlite`。`test` 与 `production` 环境必须显式提供 `DATABASE_PATH`。

桌面生产路径不使用这个开发数据库：Electron 主进程从 `userData` 派生数据库路径，生成每次启动的访问凭据，并启动随应用打包的 Bun runtime 与服务入口。
