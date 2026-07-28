# P3 文章修订追踪设计

## 1. 现有事实与边界

- `packages/server/src/db/schema.ts:148` 的最后一个迁移是 `009_entry_search_documents`，因此本任务使用父任务预留的 `010_entry_revisions`。
- `packages/server/src/db/feed-repository.ts:166` 已把成功刷新、Feed metadata、validators、新 Entry、reading state 和 search document 放入同一 transaction。
- `packages/server/src/db/feed-repository.ts:219` 当前对每个刷新 Entry 使用 `INSERT OR IGNORE`；同一 `(feed_id, source_key)` 的变化被静默保留为旧内容。
- `packages/server/src/feed/service.ts:228` 每次解析都会生成新的临时 Entry UUID；修订必须按 `(feedId, sourceKey)` 找到已有 Entry 并保留其稳定 `entry.id`。
- `packages/server/src/search/materializer.ts:78` 会从当前 `entries` 严格重建和校验搜索投影；修订事务必须同步覆盖该投影，不能留下旧搜索文档。
- `packages/server/src/search/document.ts:39` 已使用 parse5 提取 HTML 文本并跳过 `script/style/template/noscript`。修订 hash 与 diff 复用同一安全提取规则，但不复用搜索专用 lowercase 规范化。
- `packages/desktop/src/components/article-topbar.tsx:100` 是文章顶部共享热区；按父任务约束，本子任务提供 Dialog 与 optional mount contract，父任务负责最终挂载。

## 2. 唯一拥有者与数据流

```text
Feed fetch / parse
  → FeedService 临时 Entry[]
  → FeedRepository 唯一写事务
      → 按 (feed_id, source_key) 读取已有 Entry + current revision
      → semantic projection + SHA-256
      → EntryChangeSet(inserted / revised / unchanged)
      → inserted: Entry + initial revision + reading state + search document
      → revised: new revision + current Entry snapshot + replace search document
      → unchanged: 不写 Entry / revision / reading state / search document
      → Feed metadata + validators
  → commit
  → FeedService / 后续 P3 consumer 只消费 EntryChangeSet
```

`FeedRepository` 是 classification 与 revision 写入的唯一拥有者。不得在单次写方法增加临时 callback、通用事件总线或未来规则 hook；后续标签、规则、正文和聚合任务只通过下述构造期 transaction consumer 或已提交的 revision identity 消费。

Checkpoint A 的唯一扩展点是 `createFeedRepository(connection, { transactionConsumers })`：

- consumer 必须同步并按注入顺序运行，接收同一个 `Database` transaction context、`feedId` 和冻结的 `EntryChangeSet`；返回 Promise 会显式失败。
- create 与 refresh 都在 Entry/revision/reading/search 写入完成后、transaction commit 前调用 consumer。
- 任一 consumer 抛错时，Feed metadata、validators、Entry、revision、reading state、search projection 与 consumer 自身写入全部回滚。
- 后续标签等任务只能通过这个扩展点消费分类结果，不得做 post-commit repair，也不得平行修改 Feed Entry insert/update。

## 3. Migration 010 与 revision identity

`010_entry_revisions` 新增 `entry_revisions`：

| Column | Contract |
| --- | --- |
| `id` | 稳定 revision ID，主键 |
| `entry_id` | 引用 `entries(id) ON DELETE CASCADE` |
| `sequence_no` | 从 1 开始的本地连续整数 |
| `content_hash` | semantic projection 的 SHA-256 小写十六进制 |
| `source_kind` | 当前只允许 `feed`；网页正文由 migration 011 的独立表拥有 |
| `source_updated_at_ms` | Feed 提供的 `updatedAtMs`，可空，不决定 current |
| `discovered_at_ms` | 本地成功提交该版本的时间 |
| `is_current` | `0/1`；每篇 Entry 恰有一个 current |
| snapshot columns | `url/title/author/summary/content_html/content_text/published_at_ms/updated_at_ms` |

约束与索引：

- `UNIQUE(entry_id, sequence_no)`。
- partial unique index：每个 `entry_id` 在 `is_current = 1` 时最多一行。
- revision ID 由 `entry.id + sequenceNo + contentHash` 的长度明确序列化结果计算 SHA-256；相同已提交版本跨重开不变化，事务重试也不会产生另一 identity。
- Feed/Entry 删除沿现有外键级联删除 revision；P3 不提供单独删除 revision 的公共接口。

迁移语句只建表和索引。首次应用 migration 010 时，`initializeDatabase()` 在记录
010 已应用前于同一 transaction 运行 `materializeEntryRevisions()`；010 已记录后的启动只运行
revision 完整性校验，再运行现有 `materializeEntrySearchDocuments()`：

1. 只在首次 009 → 010 升级中，对没有 revision 的旧 Entry 以当前快照回填 sequence 1、`source_kind=feed`、`discovered_at_ms=created_at_ms`；010 已完成后缺失 revision 属于损坏，不能自动重建。
2. 逐 Entry 重新计算 hash，断言恰有一个 current、sequence 连续、current snapshot 与 `entries` 完全一致。
3. 拒绝缺失、损坏、孤儿、多 current、sequence gap 或 identity/hash 不一致；整个 materializer 使用真实 transaction，失败阻止 sidecar ready 并关闭连接。

## 4. Semantic projection 与修订判定

hash 的唯一输入是带字段名的稳定 JSON：

```text
url
title
author
summary
publishedAtMs
bodyText
```

- 字符串执行 `NFKC`、CRLF → LF、连续 Unicode 空白折叠和 trim；保留大小写。
- `bodyText` 优先取 `contentHtml` 的安全可见文本；无 HTML 时取 `contentText`，再无则为空。
- `null` 与非空值保持可区分；字段独立序列化，禁止拼接后跨字段抵消。
- 排除临时/身份字段 `id/feedId/sourceKey/createdAtMs`、Feed metadata 与 `updatedAtMs`。
- 排除 HTML 标签、属性、脚本和纯表现空白；因此来源只改时间戳或 HTML 表现时为 unchanged，且不覆盖最近确认的 raw snapshot。

同一 sourceKey 的处理：

- 无已有 Entry：保留临时 Entry ID，写 sequence 1，加入 `insertedEntryIds`。
- hash 等于 current：不改 Entry/revision/search/reading，加入 `unchangedEntryIds`。
- hash 不同：保留已有 Entry identity 和 `createdAtMs`，旧 current 改为 0，按 `MAX(sequence_no)+1` 插入新 current，更新 `entries` 与 search document，加入 `revisedEntryIds`。
- 历史 A → B → A 会产生 sequence 3；current 始终是最新 `discoveredAtMs/sequenceNo`，不按来源时间排序。
- 本次 Feed 文档未包含的已有 Entry 保持原样，不进入 change-set。

三个数组按解析后的 Entry 顺序稳定返回，且必须精确分区、无重复。Feed public response 只暴露 counts；ID change-set 留在 Server 内部供后续 P3 任务消费。

## 5. 原子性与搜索一致性

插入路径：

```text
Entry → initial revision → reading state → search document
```

修订路径：

```text
old current off → new current revision → UPDATE entries → replace search document
```

两条路径与 Feed metadata/validators 位于当前 `successfulFetchTransaction`。任意 SQL、schema parse、hash、revision identity、reading state 或 projection 失败均回滚。修订不触碰 `entry_reading_states`、`entry_reading_positions`、`reading_scope_positions`，也不改变 `entries.created_at_ms`，所以阅读排序、游标和位置 identity 保持稳定。

Feed title 变化继续只更新 `feed_title_text`，不构成 Entry revision。revision 写后使用与 current Entry 对应的新 search document，并保留现有 coverage mismatch 阻断语义。

## 6. 查询、契约与错误

共享契约：

- `entryRevisionSummarySchema`：revision ID、Entry ID、sequence、source、source/discovery time、current。
- `entryRevisionSnapshotSchema`：summary + 原文 URL、title/author/summary、published/updated time；raw HTML 不跨边界。
- `entryRevisionPageSchema`：latest-first summaries + `nextCursor`，默认 20，范围 1..100。
- `entryRevisionDetailSchema`：snapshot、`previousRevisionId`、字段 diff。
- `entryRevisionDiffFieldSchema`：`url | title | author | summary | published-at | body`。
- `entryRevisionDiffSegmentSchema`：`equal | insert | delete` 与非空 text。

HTTP：

- `GET /api/entries/:entryId/revisions?limit=&cursor=`
- `GET /api/entries/:entryId/revisions/:revisionId`

列表按 `sequence_no DESC, id DESC` 稳定分页，cursor 绑定 Entry ID 与最后 sequence/id，不能跨 Entry 复用。详情只能读取 route Entry 下的 revision；首版 `previousRevisionId=null` 且 diff 为空。稳定错误：

| Condition | Result |
| --- | --- |
| limit/cursor 非法或 cursor 跨 Entry | `400 INVALID_REQUEST` |
| Entry 不存在 | `404 ENTRY_NOT_FOUND` |
| Revision 不存在或不属于该 Entry | `404 ENTRY_REVISION_NOT_FOUND` |
| revision/current/hash/snapshot 完整性损坏 | `500 INTERNAL_SERVER_ERROR` |

生产 route 边界解析 response schema并登记到 service index。Desktop IPC/action 对 success 再解析，并额外校验响应 Entry/Revision 与请求完全一致。

## 7. 差异算法与安全

- 详情默认把目标版本与直接前一版本比较；P3 不支持任意两版本自由比较。
- 对六个独立字段使用确定性 Myers diff，token 为 Unicode code point，合并相邻同 kind 片段；字段间不拼接。
- nullable 字段先映射为空文本；首版不生成“全文新增”噪声，只显示“初始版本”。
- `body` 使用 semantic projection 的安全可见文本，绝不把 raw HTML 交给 diff 或 `dangerouslySetInnerHTML`。
- 相同输入必须产生字节相同的 segment 顺序；中文、emoji、组合字符、换行和空字段使用纯函数 fixture 覆盖。

## 8. Desktop 边界

本子任务新增 revision IPC namespace、action 与 `RevisionHistoryDialog`，但不直接编辑父任务声明的共享挂载热区：

- 打开 Dialog 后才读取第一页；切换版本才读取详情。
- Entry 改变、Dialog 关闭或新版本请求开始时使旧列表/详情响应失效。
- initial loading、empty、list error/retry、detail error/retry 分开；失败保留最近确认列表与所选版本。
- latest-first 展示 sequence、当前标记、`Feed` 来源、发现时间和可选来源更新时间。
- diff 以纯文本 `<del>/<ins>` 语义呈现；所选 revision 的 `url` 只通过现有 `openExternalLink` 打开。
- 查看历史不读取或写入 reading position，不更改当前 Article snapshot、选择或任何 reading command。

父任务 checkpoint A 冻结 optional mount props（打开动作、revision count/current summary），并作为唯一 UI integrator 把入口挂到 `ArticleTopbar`。合并前不得留下不可用按钮或未连接入口。

## 9. 兼容、恢复与保留

- migration 010 只前向新增表/索引，不重写旧 Entry、状态、位置或 projection。
- revision materialization 可从 current Entry 重建“缺失的首版”，但发现已有损坏 revision 时失败，不覆盖或猜测修复。
- P3 永久保留所有 revision，不增加隐式数量/时间 cap；未来清理需要独立 migration、用户可理解策略与备份语义。
- 阅读数据 version 1 继续只导出用户状态/位置，不导出 revision；revision 属于可从来源重新抓取但本地应持久保留的文章事实。version 2 是否纳入由父任务统一决策。

## 10. 父任务冻结点

Checkpoint A 必须记录并让其他子任务只读消费：

1. `010_entry_revisions` 与 revision ID/sequence/current 语义。
2. semantic projection 字段、规范化与 hash 算法。
3. `EntryChangeSet` 三数组的精确分区和稳定顺序。
4. current Entry、revision 与 search projection 的同事务一致性。
5. migration 011 只能以 `baseRevisionId` 绑定网页正文，不写 `feed` revision。
6. 父任务拥有 Article topbar 的最终入口挂载与共享 UI 冲突解决。
