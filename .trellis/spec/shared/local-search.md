# 本地基础搜索闭环

## 1. Scope / Trigger

- 触发条件：变更 Entry/Feed 可搜索字段、Feed 写事务、数据库初始化、搜索查询/游标、reading IPC/action 或左栏搜索 UI。
- P2 搜索只查询本地 SQLite 已保存内容，采用确定性普通包含匹配。它不是 `ReadingScope`，不保存时间线位置，也不包含网页全文抓取、FTS、分词、向量、embedding、相关度或高级语法。

## 2. Signatures

- SQLite：`entry_search_documents(entry_id PRIMARY KEY/FK, title_text, author_text, feed_title_text, summary_text, content_text, html_text)`；migration 为 `009_entry_search_documents`，位于 `008_reading_positions` 之后。
- Pure functions：`normalizeSearchText(value)`、`buildEntrySearchDocument(entry, feedTitle)`、`materializeEntrySearchDocuments(connection)`、`assertEntrySearchDocumentIntegrity(connection)`。
- Query：`searchEntries({ query, limit, cursor? }) -> { entries: ReadingEntry[], nextCursor }`。
- HTTP：`GET /api/reading/search?query=&limit=&cursor=`。
- Desktop IPC/action：`reading.searchEntries(query)` / `searchEntries(query)`。

## 3. Contracts

- 六个字段分别执行 `NFKC -> Unicode lowercase -> 连续空白折叠 -> trim`，再用 SQLite `instr(column, normalizedQuery) > 0` 做 OR 包含；字段不能预先拼接，避免跨字段边界假命中。
- `contentHtml` 使用 server 直接依赖的 `parse5` 解析 fragment，只收集文本节点并跳过 `script/style/template/noscript` 整个子树；解析过程不执行脚本、不加载资源、不读取网页。
- query 经 trim 后必须非空；limit 为 `1..100`。结果复用 `ReadingEntry`，包含 archived，固定按 `Entry.createdAtMs DESC, id DESC`；游标只编码 createdAt/id，不包含相关度。
- 009 migration 只创建 projection 表；database initialize 随后在真实 transaction 中补齐缺失文档，并逐 Entry+Feed 重新派生六字段做严格一致性校验。缺失、内容不一致、孤儿 projection、缺失或损坏 reading state 都是完整性错误，不能被 INNER JOIN 静默漏掉。
- 新 Entry、默认 reading state 与 search document 在同一 FeedRepository transaction 写入。Feed 标题变化时同 transaction 更新该 Feed 全部 projection，并要求更新行数等于该 Feed Entry 数；插入、重建或覆盖数不一致时整笔回滚。
- 搜索 HTTP/IPC/action 都解析共享 schema；搜索请求不得调用网络。启动 materialization 失败属于 migration/startup failure，必须阻止 `sidecar-ready` 并关闭数据库连接。
- Desktop 只有用户 Enter 或点击搜索按钮才提交 trim 后 query；空白不执行。search selection 独立于 ReadingScope/position/scope command；清空输入回收件箱并清除正文与显式选择，不自动打开首条结果。
- 快速提交新 query、清空或切换导航时，使旧搜索页和 load-more 响应失效。状态命令返回的条目仍按 createdAt/id 留在搜索结果，包括取消归档后的条目。

## 4. Validation & Error Matrix

| 条件 | 结果 |
| --- | --- |
| query 空白、limit 非法、cursor 畸形 | `400 INVALID_REQUEST`，保留 request id |
| 搜索无命中 | `200`，`entries=[]`、`nextCursor=null` |
| projection 缺失、损坏、孤儿或 reading state 缺失/损坏 | `500 INTERNAL_SERVER_ERROR`，不返回 partial results |
| materialization 解析/写入/校验失败 | sidecar startup `stage=migration`，无 ready，连接关闭 |
| 新 Entry projection 写失败或 Feed 标题 projection 覆盖数不符 | Feed transaction 全回滚，显式失败 |
| IPC success 结构畸形 | Renderer action 拒绝，不展示假空结果 |
| initial/load-more 搜索失败 | 初始错误可真实重试；load-more 保留已有结果与 request id |
| 较旧 query 响应晚到 | 丢弃，不覆盖当前 query/导航事实 |

严格一致性校验当前会在每次搜索重新派生全部本地文档，数据量大时有性能成本；优化必须保持同等完整性语义，不得改成抽样或静默跳过。

## 5. Good / Base / Bad Cases

- Good：标题、作者、Feed 标题、摘要、contentText、HTML 纯文本任一字段可独立命中；重启后从本地 projection 搜到已归档文章，点击后才打开正文。
- Base：中文、英文大小写、兼容字符、实体、空字段、同毫秒 createdAt、零结果和多页结果都有确定输出，不按相关度重排。
- Bad：跨字段拼接命中、script/style/template 文本命中、网络请求、projection 漏行/篡改、旧 query 覆盖新结果、搜索写入位置或任何 P3 占位都必须被测试捕获。

## 6. Tests Required

- Contracts：trim/non-empty query、limit/cursor/未知字段、ReadingEntry page 与 action error。
- Document：六字段独立 normalization、NFKC/case/空白/实体/嵌套 HTML、非正文子树完全跳过。
- Migration/materializer：真实 008 文件库升级到 009、reading/position facts 保留、backfill、幂等重开、缺失/损坏/孤儿 projection、失败无 ready 且连接可重开。
- FeedRepository：create/refresh 新 Entry 原子 projection、Feed 标题同步覆盖数、projection INSERT/UPDATE 失败时 Feed metadata、旧 projection、reading state 与新 Entry 全回滚。
- Search repository/route：六列各自命中、不跨字段、archived、createdAt/id 稳定分页、坏 cursor 优先 400、任一 Entry 完整性损坏阻断、network request count 为 0。
- Desktop：IPC URL 编码与 action parse；label/Enter/button/blank/clear/loading/empty/error/retry/load-more；快速 query 旧响应；无自动选择；归档结果状态命令；search 不调用 position API。
- 收尾：`bun run check`、`bun run check:public-hygiene`、desktop package、真实 `app.asar` 搜索 E2E、`git diff --check`，并确认无 Electron/sidecar 残留。

## 7. Wrong vs Correct

### Wrong

```ts
// INNER JOIN 会把缺失投影静默漏掉，并让调用方误以为“没有结果”。
return db.query('SELECT ... FROM entries INNER JOIN entry_search_documents USING (entry_id)').all();

// 只更新已有行，不检查 0 行覆盖，Feed 标题与投影可以分叉。
db.query('UPDATE entry_search_documents SET feed_title_text = ? WHERE feed_id = ?').run(title, feedId);
```

### Correct

```ts
assertEntrySearchDocumentIntegrity(connection);
assertReadingStateIntegrity(connection);
const changed = updateFeedSearchTitles(connection, feedId, normalizedTitle);
if (changed !== entryCount) throw new Error('search projection coverage mismatch');
```
