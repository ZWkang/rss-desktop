# P3 近重复文章聚合设计

## 架构边界

```text
stable current revision + revision-bound effective content
  → versioned normalization
  → exact digest + char-5 MinHash bands
  → deterministic candidate recall
  → full shingle score + conservative threshold
  → complete-link groups in staging generation
  → integrity validation
  → atomic active-generation switch
  → HTTP → typed IPC/action → Desktop group/member view
```

- Contracts 拥有 group query/cursor、generation/freshness、member/source、score/reason、success/error schema。
- Server 拥有正文选择、特征、候选、评分、SQLite 派生表、generation 构建与 group 查询。
- Desktop 只通过类型化 IPC/action 消费，不获得数据库、模型、扩展、端口或 token。
- FeedRepository、revision/content 权威表和 reading repository 不由本任务改写；父任务统一合并共享 route、IPC 与 `FeedWorkspace` 热区。

## Migration `015`

`015_near_duplicate_groups` 在真实 `014` 后追加以下概念表，最终列名以已合并的 revision/content identity 为准：

| Table | Purpose | Ownership |
| --- | --- | --- |
| `entry_duplicate_features` | revision-bound normalization/feature version、正文来源/长度、exact digest、shingle/signature payload | 可重建派生 |
| `entry_duplicate_feature_bands` | 固定 band digest 到 revision 的候选索引 | 可重建派生 |
| `duplicate_group_generations` | algorithm versions、status、started/completed、active/stale 和最近失败诊断 | 构建状态 |
| `duplicate_groups` | generation 内 group identity、kind、representative revision、group score/order time | 可重建派生 |
| `duplicate_group_members` | group/member revision、score-to-representative、结构化 reasons | 可重建派生 |

约束：

- feature 以 `(entry_revision_id, feature_version)` 唯一；band 以版本、band index、digest、revision 唯一。
- group 以 `(generation_id, group_id)` 唯一；member 以 `(generation_id, group_id, entry_revision_id)` 唯一。
- representative 必须同时存在于 member；一个 revision 在同 generation 最多属于一个 group。
- 所有 revision 外键服从上游 retention 语义；上游删除 revision 前必须先处理派生引用，不能级联删除 Entry 或用户事实。
- 不创建 manual override、AI cluster 或 shared reading state 表。

## Deterministic Algorithm

### Normalization

- `document-v1`：选择 revision-bound confirmed web / feed text / safely extracted feed HTML；NFKC → lowercase → 去零宽格式字符 → Unicode whitespace collapse → trim。
- exact digest：对 `document-v1` 文本 SHA-256；正文至少 80 Unicode code points。
- `char5-minhash128-v1`：punctuation/symbol → space → collapse；生成 code-point char-5 unique shingles。正文至少 200 code points 且至少 40 shingles。
- 所有版本、下限、seed、band layout 和阈值为代码常量并进入 generation identity，不从本机环境或时间读取。

### Recall and Score

- exact digest equality 直接产生 score `1`。
- near recall 使用固定 128 seeds 的 MinHash、32×4 LSH；可选 advanced-search vector 只能追加 candidate。
- full score 对真实 shingle 集计算：
  - `jaccard = intersection / union`
  - `containment = intersection / min(sizeA, sizeB)`
  - `lengthRatio = min(lengthA, lengthB) / max(lengthA, lengthB)`
  - `titleSupport = normalizedTitleChar2Intersection / normalizedTitleChar2Union`
- near edge 要求 `titleSupport >= 0.50`，且 `jaccard >= 0.82` 或同时满足 `containment >= 0.94 && lengthRatio >= 0.72`。
- MinHash estimate、URL equality 或向量距离不能作为最终 score，也不能绕过完整规则。

标题使用相似正文相同的 Unicode 规范化并生成 code-point char-2 unique shingles；不依赖空格分词，保证中文和英文标题走同一确定性规则。

### Group and Representative

- 按 revision id 排序进行 complete-link merge，只有跨两个集合的每个 pair 都有合格 edge 才合并。
- `groupId` 由 clustering version 与排序后的 revision ids 派生；只有至少两个成员的集合持久化。
- group score 为 pairwise 最低 score；member score/reasons 相对代表项返回。
- 代表项按 `contentSourceRank DESC, normalizedLength DESC, metadataCompleteness DESC, effectivePublishedAt ASC, revisionId ASC` 选择；缺失发布时间使用 Entry created time，仅作稳定并列排序。

## Contracts and Data Flow

### Query

`GET /api/duplicate-groups?limit=&cursor=` 返回 group page。`limit` 限制 group 数，成员总是完整返回。

独立 cursor 编码并签名/验证：

```text
generationId + representativeTime + groupId
```

排序为 `representativeTime DESC, groupId DESC`。cursor 畸形返回 `400 INVALID_REQUEST`；active generation 改变返回 `409 DUPLICATE_GROUP_GENERATION_CHANGED`。

### Response

每个 group 至少包含：

- `groupId/generationId/algorithmVersion/kind/score`
- `representative`：Entry + reading state + revision identity + source
- `members[]`：Entry + reading state + revision identity + source + score + reasons
- `sources[]`：按 feed/entry source identity 去重后的全部来源
- `freshness`：`fresh | stale`
- stale 时的最近构建失败 `{ code, message, failedAtMs }`

`reasons` 是拒绝未知字段的判别联合：

- exact normalized content digest；
- near Jaccard；
- near containment + length ratio；
- title support；
- 可选 vector 只记录“候选来源”，不宣称它决定聚合。

member 的 Entry 与 reading state ID 必须匹配；representative/member/source identities 在 Desktop action 解析后再次校验请求与响应 generation。

## Rebuild State Machine

```text
active G(n)
  → create staging G(n+1)
  → build features/candidates/groups
  → validate complete coverage and recomputed scores
  → atomic switch G(n+1) active
  → retire old derived generations by explicit maintenance
```

- revision/content 变化只标记 duplicate projection dirty，不回滚已提交的权威内容。
- 构建 failure 记录到 staging/diagnostic；active 指针不变。
- 有 active generation 时查询返回上一确认数据 + `stale` + 失败诊断；没有 active 时返回 unavailable。
- 这是显式 last-confirmed-data 状态，不是静默 fallback。任何 integrity failure 都不能返回空 group page。
- 旧 generation 的 cursor 不跨 active switch；客户端清空 group page、展示变更提示后才能从第一页重读。
- startup 验证 active generation 的外键、版本和 group/member 完整性；损坏的 active generation 阻止 group service ready，不按空集合处理。

## Optional Vector Boundary

- 默认 `candidateSources = deterministic`，无需模型、网络、原生扩展或 loadable SQLite extension。
- 只有进阶搜索提供同 revision identity、固定模型/维度/版本和显式 availability contract 后，才允许配置 `deterministic+vector`。
- `deterministic+vector` 下的 unavailable/version mismatch/query failure 使新 generation 失败；不得退回 deterministic 后仍标记构建成功。
- 无论候选来自哪里，完整 deterministic score 都是唯一成组判据。

## Desktop Boundary

- 子任务提供独立 group IPC/action 和可测试 group/member 组件；父任务负责把入口挂入共享阅读工作台。
- 收起状态显示代表项、来源数、kind/score；展开显示每个来源、member score/reasons 和打开原文动作。
- 打开 member 后继续使用现有 Entry 阅读与单篇 reading command；代表项变化不迁移状态。
- initial/load-more/rebuild-stale/generation-changed/unavailable 分开显示；load-more 失败保留已有 groups，generation changed 不混合旧页。
- 本任务不创建编辑 group、共享已读或批量改变全部 member 的按钮。

## Error Matrix

| Condition | Result |
| --- | --- |
| query/cursor 非法 | `400 INVALID_REQUEST` |
| cursor generation 已过期 | `409 DUPLICATE_GROUP_GENERATION_CHANGED` |
| 从未有成功 generation | `503 DUPLICATE_GROUPS_UNAVAILABLE` |
| 上一 generation 可用但新构建失败 | `200` last confirmed groups + `freshness=stale` + structured failure |
| active generation 损坏、revision/member/source/state 不一致 | `500 INTERNAL_SERVER_ERROR`，不返回 partial groups |
| 显式向量候选源 unavailable/version mismatch | rebuild failure，active 不切换 |
| Desktop 收到 malformed/mismatched success | action 拒绝，保留最后确认 UI |

## Compatibility and Rollback

- migration 只前向新增；回滚功能时停止 route/IPC 和重建触发，不删除 Entry/revision/content/reading facts。
- 派生 generation 可以在确认无读者后显式清理；不得在失败路径自动清空 active。
- manual correction 不在 schema 中预留；未来作为独立用户事实、备份版本和 precedence 设计。
- 不调用 P4/P5 模型，不产生 event/topic/stance identity。
