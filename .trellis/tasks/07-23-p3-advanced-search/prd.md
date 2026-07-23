# P3 进阶检索

## Goal

在唯一的本地搜索产品入口中，为已保存文章提供可解释的中文/英文词法检索、本地向量检索和确定性混合排序；同时保留 P2 基础搜索的公开兼容面，并让索引、模型或运行时不可用时的真实状态对用户可见。

## Background

- P2 已提供 `GET /api/reading/search?query=&limit=&cursor=`、`reading.searchEntries` 和六字段 `instr` contains；它包含归档文章，按 `Entry.createdAtMs DESC, id DESC` 分页，且不属于 `ReadingScope`。
- 当前数据库最后一个迁移是 `009_entry_search_documents`。父任务已预留 `010` 修订、`011` 网页正文、`012` 标签、`013` 进阶检索；本任务只能在前三个依赖合入后追加 `013`。
- 当前 Bun SQLite 运行时编译了 FTS5，但同时启用了 `OMIT_LOAD_EXTENSION`。FTS5 默认 `unicode61` 把连续 Unicode 字母视为一个 token，不能直接承担中文词语切分；运行时也不能假设可加载 `sqlite-vec`。
- 上游契约已经收敛为：current revision 的稳定 `baseRevisionId`；按当前 revision 选择的网页正文/Feed 回退正文；Tag 的稳定 ID 与多标签 AND 语义。进阶索引只消费这些事实，不创建平行 revision/content/tag 模型。

## Requirements

### R1. 唯一入口与 P2 兼容

- 左栏仍只有一个搜索入口，不创建“基础搜索/高级搜索”两套产品。
- 现有 `SearchEntriesQuery`、`SearchEntriesResponse`、`GET /api/reading/search`、`reading.searchEntries` 和 migration `009` 的行为保持兼容。
- P3 新增同一路径的 `POST /api/reading/search`，只接受 version 1 `EntryQuery`。旧 GET 是用户明确调用的兼容能力，不得成为 POST 失败时的 fallback。

### R2. 版本化结构查询

- `EntryQuery` 明确携带 `queryVersion: 1`，最多一个文本检索条件，并使用递归 filter AST 组合现有 `ReadingScope` 与 Tag AND 条件。
- filter AST 支持 `all`、`any`、`not`、`scope`、`tags-all`；Tag ID 非空、唯一并按 code-unit 排序。`scope` 完整复用 P2 的 archived、Folder 递归和集合语义。
- 文本检索显式选择 `lexical | semantic | hybrid`。带文本只允许 relevance sort；无文本时必须有 filter，并按 Entry created time 显式升/降序。
- AST  canonicalization、查询 hash 和 filter hash 与系统 locale 无关；规则任务可以保存同一 AST，但规则命中不得使用 semantic/hybrid。

### R3. 确定性中文/英文词法检索

- 词法文档对 title、author、Feed title、summary、当前有效正文和 Tag 名分别建列，不跨字段拼接制造假命中。
- 文本先执行稳定 Unicode 规范化，再用固定版本、固定词典的中文分词器预分词；预分词结果以空格分隔写入 FTS5。不能把默认 `unicode61` 或 trigram 当作中文词语分词。
- 词法结果使用固定 BM25 列权重，并暴露 rank、BM25 值、命中字段和纯文本片段。

### R4. 固定的本地向量能力

- P3 固定使用本地打包的 `Xenova/bge-small-zh-v1.5` quantized ONNX revision，输出 512 维 L2-normalized Float32 embedding。
- 查询使用模型推荐的中文 retrieval instruction；文档不加 instruction。正文按模型 token 稳定分块，Entry 的语义得分取当前版本全部 chunk 的最高 cosine。
- 模型、tokenizer、ONNX/WASM 运行时和 hash 校验必须完全离线。查询和索引重建都不得下载模型或访问任何网络。

### R5. 当前事实投影

- 每个索引文档绑定 current `baseRevisionId`、当前有效 `contentSnapshotId`（可空）、正文来源和规范化 Tag ID 集合。
- 有效正文严格消费正文任务的优先级：当前 revision 的成功网页快照，其次 Feed `contentHtml`、`contentText`、summary；不得借用旧 revision 网页正文。
- Feed 修订、有效正文、Feed 标题、Tag 名/assignment 或 Entry 删除变化时，只把受影响 Entry 标为 dirty；阅读状态变化只使查询游标 generation 失效，不重算文本 embedding。
- 索引是派生数据，可从 revision/content/tag/reading 事实重建，不进入阅读数据备份，也不得覆盖原始 Entry 或用户状态。

### R6. Migration 013 与可发布 generation

- migration `013_advanced_search` 只追加索引 generation/state、dirty queue、document manifest、FTS5 文档和 embedding chunk 存储，不修改或删除 migration `009`。
- 词法和向量索引分别拥有 `building | ready | failed | unavailable` 状态；只有覆盖当前文档 revision 且通过全量完整性校验的 generation 才能发布。
- 重建期间或失败后不得把旧 generation 伪装成当前结果。failed 保留稳定错误与 request id；重试必须通过显式 rebuild 命令触发。

### R7. 排序与解释

- lexical 按 BM25 升序，semantic 按 cosine 降序，hybrid 使用等权 Reciprocal Rank Fusion：`k=60`，lexical/semantic 权重均为 `1.0`。
- hybrid 对两个完整候选排名做融合，不设置会静默漏结果的固定 top-k candidate cap。
- 同分项固定按 lexical rank、semantic rank、Entry created time、Entry ID 破同分；相同数据库与 generation 必须得到字节稳定的顺序。
- 每个 `SearchHit` 包含当前 `ReadingEntry`、overall rank、融合/单路分数、索引来源、词法/语义证据和递归 filter trace；不得暴露 raw HTML 或向量 BLOB。

### R8. 游标身份

- 游标必须绑定 canonical text/query hash、filter hash、sort 和 opaque index generation，并记录最后 rank/Entry ID。
- query、filter、sort、current facts 或已发布索引 generation 任一变化，旧游标都返回稳定错误；不得跨查询复用或按新结果猜测续页。

### R9. HTTP、IPC 与 Desktop

- Server 提供 POST query、GET status 和 POST rebuild；所有请求/成功响应都由 `@agent-collab/contracts` 解析，并登记到 service index。
- Desktop 新增 `reading.queryEntries`、`reading.getSearchStatus`、`reading.rebuildSearchIndex`，action 再次解析 schema 并验证 query/index identity。
- 现有输入框继续作为唯一入口；显式提交后展示 mode、结果解释、building/failed/unavailable、重建进度与真实重试。快速查询、清空、导航切换和 generation 变化必须使旧响应失效。
- 搜索仍不读写 scope position，不显示 scope-wide command，不自动打开首条结果；命中的归档文章继续复用现有正文与状态命令。

### R10. 失败必须显式

- FTS5、中文分词器、词典、模型、WASM/ONNX runtime、模型文件、索引 generation 或完整性任一不可用时，返回对应稳定状态/错误。
- semantic/hybrid 不得静默退回 lexical，lexical/hybrid 不得静默退回 P2 contains；用户只能通过显式选择另一个已经 ready 的 mode 发起新查询。
- 坏索引、损坏 embedding、维度/hash 不符、dirty 覆盖不全和发布竞态不得返回 partial/empty success。

### R11. 依赖门

- 产品实现前，migration `010`、`011`、`012` 及其冻结契约必须已进入本分支；若实际字段或事务消费点未稳定，停止实现并回到父任务协调。
- `@node-rs/jieba@2.0.1`、`@huggingface/transformers@4.2.0`、固定模型资源必须先通过 Bun dev、sidecar bundle、macOS packaged Electron、离线和双架构资源验证。任一失败都阻断业务实现，不换成隐藏替代品。

## Observable Behavior Slices

| Slice | Public interface | Input / action | Expected outcome | Real boundary / mock boundary |
| --- | --- | --- | --- | --- |
| B1 兼容 | P2 GET / IPC | 现有 query/cursor fixture | response 与 contains、归档、createdAt/id 分页完全不变 | Hono + 真实 migration 009；不 mock repository |
| B2 迁移 | `createDatabase().initialize()` | 真实只应用到 012 的文件库 | 追加 013，旧事实与 009 保留，状态明确为待构建 | 真实 SQLite；不 mock migration/FTS5 |
| B3 词法 | POST EntryQuery lexical | 中文、英文、字段权重、Tag、归档与过滤 AST | 分词、BM25、trace、排序和分页稳定 | 真实 FTS5/Jieba/SQLite |
| B4 语义 | POST EntryQuery semantic | 本地模型、长正文、多 chunk、无字面同义查询 | 512 维 exact cosine 排名与最佳 chunk 可解释 | 真实 tokenizer/ONNX；不 mock inference |
| B5 混合 | POST EntryQuery hybrid | 词法/语义交叉候选与大量同分 | 等权 RRF 与完整候选融合稳定 | 真实两路 rank；不 mock fusion |
| B6 generation | status/rebuild/query | 初建、内容变化、阅读状态变化、并发 rebuild、坏索引 | 只有当前 generation 可查；坏 cursor/竞态显式失败 | 真实文件 SQLite + 可控 worker |
| B7 不可用 | status/query/rebuild | 缺模型、坏 hash、缺 native/WASM、FTS5 缺失 | mode-specific unavailable/failed；零 fallback | 真实资源缺失/损坏 fixture |
| B8 Desktop | query/status/rebuild actions + 搜索视图 | 快速查询、mode 切换、building、失败、重建、翻页 | 旧响应失效，错误与 request id 可见，不自动选文 | action/IPC 可注入；组件不 mock 状态机 |
| B9 打包 | packaged Electron | 无网络环境下重启、检索与重建 | 真实资源可读、查询零网络、结果跨重启稳定 | 真实 `app.asar`、sidecar、SQLite |

## Acceptance Criteria

- [ ] AC1（R1）：现有 GET、IPC/action、migration 009 和 P2 contracts 回归通过；POST 任一失败均未调用 contains repository。
- [ ] AC2（R2/R8）：version 1 AST 的合法/非法、canonicalization、scope/Tag 组合、query/filter/sort/generation 游标绑定和跨游标拒绝均有 contracts 与真实 route 测试。
- [ ] AC3（R3）：中文短词、长词、混合中英文、大小写、兼容字符、标点、字段隔离、Tag 和 BM25 权重均有真实 FTS5/Jieba fixture；默认 unicode61 不是生产分词路径。
- [ ] AC4（R4）：固定模型 revision/hash、512 维、CLS pooling、L2 normalization、384-token body window/64-token overlap、query instruction 和 exact cosine 都由 golden fixture 锁定；模型推理与查询网络计数为 0。
- [ ] AC5（R5/R6）：真实 `012 → 013`、幂等 initialize、关闭重开、增量 dirty、发布竞态、完整重建、Entry 删除及 revision/content/tag/state 变化均保持索引与当前事实一致；009 和全部用户事实不变。
- [ ] AC6（R7）：lexical/semantic/hybrid 的完整候选、等权 RRF、同分、中文解释、最佳 chunk 与纯文本 filter trace 字节稳定；SearchHit 不含 raw HTML/embedding。
- [ ] AC7（R6/R10）：building/failed/unavailable/corrupt/dimension mismatch/hash mismatch/资源缺失分别产生稳定 status/error；不存在 semantic → lexical、lexical → contains 或 stale generation fallback。
- [ ] AC8（R9）：Desktop 覆盖唯一搜索入口、mode、loading/empty/building/failed/unavailable/rebuild、initial/load-more error、快速查询、generation 失效、归档状态命令和无 position/scope command。
- [ ] AC9（R11）：依赖 POC 在开发 sidecar、bundle、macOS packaged Electron 和禁网条件通过，并验证平台资源没有从用户 PATH、cache 或 CDN 读取。
- [ ] AC10：contracts/server/desktop 最窄测试、真实 SQLite、sidecar build、`bun run check`、`bun run check:residue`、desktop package、真实 packaged Electron E2E 与 `git diff --check` 全部通过。
- [ ] AC11：向 saved-search/rules 子任务交付冻结的 queryVersion/AST、revision/content/tag 绑定、SearchHit explanation、sort/cursor/index generation 和 migration 013 输出；下游没有建立第二套 query 语法。

## Out of Scope

- 修改或删除 P2 GET contains、把 Search 加入 `ReadingScope`、搜索时间线位置或 scope-wide command。
- 自动联网下载模型、远程 embedding、云向量数据库或运行时动态加载 SQLite 扩展。
- sqlite-vec/ANN、训练或微调模型、cross-encoder reranker、用户自定义模型/权重。
- 历史 revision 全文检索；P3 只索引 current revision，历史版本继续通过修订详情查看。
- 保存搜索、规则执行/审计、近重复聚合、P4 问答和 P5 跨来源主题追踪的实际实现。
