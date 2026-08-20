# `@agent-collab/server` 规范

## 分层

- `src/config/`：把进程环境解析成严格的 `ServerConfig`。
- `src/db/`：SQLite 连接、schema 和迁移。
- `src/feed/`：URL policy、真实 HTTP 获取、格式解析、标准化和服务编排。
- `src/net/`：Feed 与媒体共用的 HTTP(S) URL、公网地址和逐跳重定向基础策略。
- `src/media/`：受控远程图片抓取、请求合并和磁盘 LRU 缓存。
- `src/folder/`：Folder CRUD、安全删除、子树移动和 Feed 归属变更的服务编排。
- `src/reading/`：七类阅读范围、计数、单篇/显式批量状态命令、范围全部已读、正文/时间线位置和 anchor window 的服务编排。
- `src/events/`：进程内 versioned 业务事件总线；当前只在 Reading transaction 成功返回后发布确认事实。
- `src/search/`：本地六字段规范化、parse5 文本提取、projection materialization/完整性校验与搜索服务编排。
- `src/reading-data/`：version 1 阅读数据 export、零副作用 preview、稳定身份 resolve 与单事务 restore 的服务编排。
- `src/http/`：统一响应构造。
- `src/middleware/`：请求上下文、日志和错误映射。
- `src/routes/`：Hono 路由组合。
- `scripts/build-sidecar.ts`：bundle 服务入口并复制、验证当前官方签名 Bun runtime。
- `src/app.ts`：组装纯 Hono 应用；`src/server.ts` 才负责监听端口和生命周期。

不要让路由直接读取 `process.env`、创建数据库连接或启动监听器。

## 配置

`packages/server/src/config/env.ts` 是唯一环境变量入口。原始值先由 Zod 解析，再转换成内部配置。开发环境可以使用明确的本地默认数据库；`test` 和 `production` 缺少 `DATABASE_PATH` 时必须失败，不能静默落到开发文件。

## HTTP 约定

- 中间件顺序保持为请求上下文、请求日志、全局错误处理，再挂载路由。
- 每个响应携带请求标识；成功响应遵循共享契约，错误使用 `createErrorResponse`。
- 未知路由返回明确的 `NOT_FOUND` 和 404，不返回 HTML 或固定成功文本。
- 新端点必须同时更新根服务索引中的 `endpoints`，并增加 Hono `app.request` 测试。
- `/api/feeds`、`/api/entries`、`/api/reading`、`/api/reading-data`、`/api/media` 与 `/api/events` 由 `LOCAL_API_TOKEN` bearer 凭据保护。Feed/阅读/媒体错误使用稳定代码；未知错误继续抛给全局错误处理，不能吞成无更新、空列表或空缓存。
- `/api/events` 必须先发送严格 ready frame，再按提交 sequence 输出 SSE；只为该 pathname 调用 Bun per-request `server.timeout(request, 0)`。订阅者失败不能把已经提交的 mutation HTTP 改写为失败。完整约束见[本地业务事件与桌面静默同步闭环](../shared/business-event-sync.md)。

参考：`packages/server/src/app.ts`、`src/middleware/request-context.ts`、`src/middleware/error-handler.ts`。

## 远程媒体

- `fetchMediaResource()` 只接受无凭据的公开 HTTP(S) URL，每次重定向重新校验地址；默认超时 `15_000ms`、最多 5 次重定向、响应上限 `20 MiB`。
- 只允许 JPEG、PNG、GIF、WebP、AVIF，并同时校验响应 `content-type` 与 magic bytes；SVG、HTML、未知或类型不符的正文必须拒绝。
- 发往源站的请求只带媒体 `Accept` 和应用 `User-Agent`，不得转发浏览器 Cookie、Referer、Authorization 或其他用户凭据。
- `MEDIA_CACHE_PATH` 在 test/production 必填，由 Electron `userData/media-cache` 注入 sidecar。`MEDIA_CACHE_MAX_BYTES` 固定为 `1_073_741_824`，按 `lastAccessedAtMs` 做 LRU；写入使用临时文件加 rename，同一 URL 的并发 miss 只发一次上游请求。
- 清空操作只能删除缓存目录中符合命名规则的 `.bin`、`.json` 和临时文件；解析、删除、淘汰或索引错误必须显式失败。

## SQLite

- 连接创建后立即启用 `PRAGMA foreign_keys = ON`。
- schema 变更以稳定迁移 ID 记录到 `schema_migrations`，一组语句在事务中执行。
- 当前存在 `folders`、`feeds`、`entries` 与 `entry_reading_states`：`folders.path_key` 是完整名称路径的 JSON 编码并全局唯一，`feeds.url` 唯一，`entries(feed_id, source_key)` 唯一，阅读状态以 `entry_id` 一对一引用 Entry。首次 Feed/Entry 写入与默认未读状态必须处于同一事务；命中既有 Entry 的刷新不得改写状态。
- `005_entry_reading_state` 将升级前已有 Entry 以自身 `created_at_ms` 回填为已读；缺失状态行是数据库完整性错误，查询不得用 `COALESCE` 或默认未读掩盖。不得提前创建没有契约和用例支撑的 AI、FTS、分词或向量表。
- `006_reading_collections` 必须位于 005 与 007 之间，向 `entry_reading_states` 增加 `starred_at_ms`、`saved_for_later_at_ms`、`archived_at_ms` 及对应 partial order indexes。迁移测试要手工构造只应用到 005 的真实文件库，再验证 006/007 顺序、旧状态保留、索引和重复 initialize；不能先运行当前完整 initialize 冒充旧库。
- `007_folder_editing` 补齐 Folder 层级约束。rename/move 必须在一个 transaction 内先给受影响子树写入临时唯一 key，再按 parent -> child 写入最终 `path_key`；同级重名、缺父级和移动成环显式失败，不能留下半搬迁子树。
- `008_reading_positions` 在 007 后创建 `entry_reading_positions` 与 `reading_scope_positions`。正文 progress 必须受 `0..1` check 约束；scope kind/ref 必须一致；Entry 删除级联正文位置并将 scope anchor 置空。迁移测试从真实只到 007 的文件库升级，验证旧 reading facts、幂等 initialize 与 close/reopen。
- `009_entry_search_documents` 在 008 后创建六列 NOT NULL 的 Entry projection。initialize 在 migration 后用真实 transaction 补齐旧 Entry，并逐行重新派生、校验缺失/篡改/孤儿 projection；失败按 migration stage 阻止 sidecar ready、关闭连接。真实 008 文件升级测试必须保留 reading/position facts 并验证幂等重开。
- `010_entry_revisions` 的旧 Entry 首版回填必须与 migration 010 schema 和 migration 记录处于同一 transaction；010 已记录后 initialize 只做完整性校验，缺失 revision 必须阻断启动，不能把已丢失历史静默重建为 sequence 1。
- OPML 确认导入先用一个 transaction 批量 get-or-create 全部显式 `folderPaths`，再逐项处理 Feed。任一路径创建失败时整批 Folder 回滚；后续 Feed 失败不删除已经确认的空文件夹层级。
- Folder 阅读范围使用同一个 recursive CTE predicate 覆盖目标 Folder 与全部后代，并复用于 page、scope unread count、mark-read preview 与 commit。不得为四条路径分别实现层级遍历。
- inbox/unread/feed/folder 查询统一排除 archived；favorite 包含已归档收藏，later 要求 saved-for-later 且未归档，archive 只含归档。前三个集合范围按各自 timestamp DESC、entry_id DESC 排序，其余范围按 Entry created time DESC、id DESC；游标必须绑定完整 scope，不能跨范围复用。
- 单篇与显式批量命令复用同一状态转换表。archive 原子设置 archived、将未读变为已读、清除 later、保留 starred；归档后仍允许显式 mark-unread/save-for-later 并保持 archived；unarchive 原子清 archived、恢复已读、清 later 并保留 starred。批量 transaction 先验证全部 Entry/状态存在再写，任一缺失整批回滚，`affectedCount` 按前后确认 state 的实际变化计算。
- 正文和 scope 位置 upsert 只在 progress/anchor 真正变化时更新，重复保存保持原 `updatedAtMs`。Feed 刷新命中既有 Entry 不得重置任何位置。
- anchor window 必须复用普通阅读页的 scope membership、过滤、排序列与游标编码；available 从 anchor 开始向旧条目读取并报告 `hasNewerEntries`，anchor 不属于当前 filter 时返回 unavailable。Feed/folder scope 先验证真实 ID，不能把不存在范围当空窗口。
- 每个 position/anchor HTTP success 都在生产路由边界解析共享 response schema；服务索引同步公开三个位置端点。
- 新 Entry、默认 reading state 与 search projection 共用 FeedRepository transaction；Feed 标题变化时更新全部既有 projection，并校验更新行数等于该 Feed 的 Entry 数。projection insert/update/覆盖不一致必须整笔回滚，不能提交部分 Feed facts。
- P3 `FeedRepository` 在构造边界接收有序的同步 transaction consumers；它们只在 Entry 分类、revision/current Entry、reading state 与 search projection 全部确认后、transaction commit 前运行，并获得同一 `Database`、`feedId` 和冻结的 `EntryChangeSet`。返回 Promise 或任一 consumer 失败都必须显式拒绝，并让 Feed metadata、validators 与全部 Entry 事实整笔回滚；后续任务不得改成 post-commit repair 或平行侵入 Entry insert/update。
- `016_feed_deletion_receipts` 只持久化 request ID、Feed ID、删除文章数和时间。Feed 删除必须在同一 transaction 内校验 preview count、清理 `reading_scope_positions` 的 Feed scope、无外键搜索副本和相关 duplicate generation，再删除 Feed 并写回执；任一步失败全部回滚。
- 搜索只对六个独立规范化列执行 `instr` 包含，包含 archived，并按 Entry createdAt/id 稳定分页。查询前严格验证全库 projection 与 reading state，坏 cursor 要先映射为 400；任何完整性错误返回 500，而不是 partial/empty success。搜索路径不得调用 fetch 或其他网络边界。
- 阅读数据 export/preview/restore 不读取或写入搜索 projection，且不得调用网络。Entry 以生产 Feed URL normalization + sourceKey 匹配，Folder scope 以 path key 匹配；preview 只建立计划，restore 在一个真实 SQLite transaction 内重新建立计划并应用。文档中的 `false/null` 是权威清除值，文档外本地事实不变，无法匹配项显式报告但不创建 Feed/Folder/Entry。

参考：`packages/server/src/db/client.ts`、`src/db/schema.ts`、`src/db/client.test.ts`。

## 验证

普通路由使用进程内请求测试；服务启动逻辑还要保留真实 socket 烟测。数据库测试使用临时文件或 `:memory:`，并验证迁移幂等性、事务回滚、唯一约束、重开查询和外键状态。Feed fetch 测试使用真实本地 HTTP server 与显式注入的测试网络策略，不 mock `fetch`，也不根据环境静默开放私网。
