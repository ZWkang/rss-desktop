# `@agent-collab/server`

RSS 阅读器的本地 Feed 服务。当前包含服务索引、健康检查、Bearer 认证、结构化错误、请求日志、安全 HTTP 获取、RSS/Atom/JSON Feed 解析、标准化、去重和 SQLite 持久化查询。

## 当前能力

- `POST /api/feed-discovery` 识别直接 Feed，或从网站公开的 `<link rel="alternate">` 声明返回候选；不会猜测 `/feed`、`/rss` 等路径。
- `/api/feeds` 与 `/api/entries` 支持订阅创建、列表、详情、单来源/全局条目分页和手动刷新。
- `/api/opml/preview`、`/api/opml/import`、`/api/opml/export` 与 `GET /api/folders` 支持严格 XML 预检、确认后真实订阅、嵌套文件夹持久化和确定性导出。文件夹目前由 OPML 导入创建，只提供只读查询。
- `GET /api/media` 通过公网地址与媒体类型校验获取远程图片；`GET /api/media/cache` 和 `DELETE /api/media/cache` 提供磁盘缓存状态与清空操作。

`startServer()` 在 SQLite 和监听端口就绪后启动运行期 scheduler，按共享常量每 30 分钟检查持久化到期的来源，并在关闭时先停止调度。手动与自动刷新复用同一个 `FeedService` single-flight、Entry 去重和诊断状态机。

刷新会持久化 ETag/Last-Modified 并发送条件请求；真实 304 返回 `not-modified`，完整检查无新增返回 `unchanged`。公开 Feed 诊断包括最近检查/成功时间、最近 HTTP 状态、连续失败次数和稳定错误，私有 HTTP 验证器不会暴露给桌面端。

尚未实现 WebSub、摘要 Feed 的网页正文提取、文件夹编辑、阅读状态/收藏/归档、全文搜索和 AI 数据，也没有对应占位路由。

产品阶段以根目录 [BLUEPRINT.md](../../BLUEPRINT.md) 为准，服务端目标边界见 [ARCHITECTURE.md](../../ARCHITECTURE.md)。

```bash
bun run --filter @agent-collab/server dev
bun run --filter @agent-collab/server test
```

开发环境默认监听 `127.0.0.1:8787`，数据库路径为 `data/agent-collab-dev.sqlite`。`test` 与 `production` 环境必须显式提供 `DATABASE_PATH`。

桌面生产路径不使用这个开发数据库：Electron 主进程从 `userData` 派生数据库路径，生成每次启动的访问凭据，并启动随应用打包的 Bun runtime 与服务入口。
