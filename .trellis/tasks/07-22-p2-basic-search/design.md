# 本地基础搜索技术设计

## 1. Search projection

server 已直接依赖 `parse5@8.0.1`。新增纯函数 `buildEntrySearchDocument(entry, feedTitle)`：

- 对各字段分别执行 NFKC、Unicode lowercase、连续空白折叠与 trim。
- `contentHtml` 用 parse5 解析并遍历文本节点，跳过 `script/style/template/noscript` 等非正文子树；解析不执行脚本、不加载资源。
- 保留 title、author、feedTitle、summary、contentText、htmlText 六个独立规范化字段，查询用 OR 包含，避免拼接边界产生跨字段假命中。

## 2. Persistence and initialization

新增 `entry_search_documents`：以 `entry_id` 为 PK/FK，保存六个规范化字段。schema migration 只创建表/索引；server 启动在 database initialize 后运行幂等 materialization：在真实 transaction 中为缺失文档的既有 Entry 生成投影，任一解析/写入失败阻止 sidecar ready 并暴露错误。

新 Entry 先在内存生成 document，再与 Entry、reading state 同 transaction 插入。Feed 标题实际变化时同 transaction 重建该 Feed 的 `feed_title_text`；未来若来源内容允许 update，同一写路径必须同步整条投影。repository 读取发现 Entry 缺少 search document 时视为完整性错误，不静默跳过。

## 3. Public interface under test

- `searchEntriesQuerySchema = { query, limit, cursor? }`，query trim 后必须非空。
- `searchEntriesResponse` 返回 `ReadingEntry[]` 与稳定 nextCursor。
- HTTP `GET /api/reading/search`、desktop reading IPC/action `searchEntries`。
- 查询不伪装成通用 ReadingScope，避免位置存储或 scope command 意外接受 search。

SQL 对六列分别使用 `instr(column, $normalizedQuery) > 0`，JOIN entry/state/feed，包含 archived，按 Entry 入库时间倒序。query normalization 在 shared/server 单一纯函数边界完成；游标只编码 createdAt/id，不含相关度。

## 4. Desktop behavior

左栏顶部提供带 label 的搜索输入与明确提交动作。Enter 或搜索按钮提交 trim 后查询；查询中、空结果、初始失败和加载更多失败分开显示。点击结果复用现有“打开已加载正文并尝试标记已读”；清空输入/关闭结果回到收件箱并清空选择。

不展示搜索语法、相关度、建议、分词/向量文案或不可用筛选。搜索结果状态变化遵循 ReadingEntry 服务端确认规则，归档文章仍保留在结果中。

## 5. Mock boundaries

- HTML extraction/normalization：真实 parse5，无 DOM/browser mock。
- materialization/query：真实 SQLite；网络 fixture 断言搜索请求计数为零。
- route/IPC/action：只 mock相邻 transport，响应经 contracts。
- UI：mock search/reading actions；不 mock search algorithm 或把 fixture 结果当 server 验收。

## 6. Rollback

保留派生表。回滚版本忽略它；再次升级补齐缺失/过期投影。不得把删除投影作为搜索错误 fallback。
