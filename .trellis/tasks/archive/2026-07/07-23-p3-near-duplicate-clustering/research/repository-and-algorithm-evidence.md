# 近重复聚合：仓库证据与算法取舍

## 仓库证据

- `packages/server/src/db/schema.ts:37-53`：Entry 保留各自 `feed_id/source_key/url/content_*`，来源内唯一；当前迁移列表到 `009`（`:148-178`）。父任务已经为近重复预留 `015`，因此本任务只能在 `010..014` 稳定后追加 migration。
- `packages/server/src/db/schema.ts:80-113`：阅读状态是一对一关联 Entry 的独立表；聚合不能把多个 Entry 的阅读事实折叠到一个 group。
- `packages/server/src/search/document.ts:21-49`：P2 已有 `parse5` 文本提取、非正文子树跳过和 `NFKC/lowercase/whitespace` 规范化。近重复可复用边界，但需要自己的版本常量，不能让 P2 搜索规则的后续变化静默改变旧聚合。
- `packages/server/src/search/materializer.ts:57-128`：现有派生投影采用 transaction materialize + 全量完整性校验，缺失、损坏和孤儿均显式失败。本任务沿用“派生但严格”的原则，并增加 staging generation，避免重建中途覆盖上一成功事实。
- `packages/server/src/db/feed-repository.ts:358-370`：Entry、默认 reading state 和搜索 projection 当前在同一 Feed transaction 写入。父任务规定 revision tracking 独占该热区，本任务只能消费稳定 change-set/revision，不能再向这里追加 side effect。
- `packages/server/src/routes/search.ts:12-39` 与 `packages/desktop/src/actions/reading.ts:50-60`：HTTP 生产者和 Desktop action 都解析共享契约；group API 也应由 Contracts 定义，并在 action 层重新解析。
- `.trellis/spec/shared/local-search.md`：Search 是 Entry 结果视图，游标只绑定 Entry 时间/id。Group 是不同实体，必须使用独立 generation-bound cursor。
- `.trellis/spec/shared/reading-state.md`：阅读命令只接受明确 Entry identity。聚合展开后也只能复用该单篇事实，不能新增隐式共享状态。

## 问题重述与不变量

问题不是“把主题相似的文章放在一起”，而是“在不丢失来源和用户事实的前提下，稳定辨认同一文档的多个副本或轻微改写”。

必须同时满足：

1. 输入是不可变 revision，而不是随刷新变化的 Entry 当前内容。
2. 算法在没有模型、网络和 SQLite 扩展时仍可完整运行。
3. 重建结果与插入顺序、查询时刻和机器环境无关。
4. 假阳性比漏掉边缘近重复更危险，因此阈值保守。
5. group 可删除重建，Entry 和阅读状态不可由聚合写入。

## 正文选择与规范化

### 输入层级

按 revision 绑定关系选择唯一正文：

1. 已确认成功且明确绑定该 revision 的网页正文；
2. Feed `contentText`；
3. 从 Feed `contentHtml` 安全提取的文本。

只有标题或摘要的条目不自动聚合。这样会保守地漏掉摘要 Feed 的少量重复，但不会因模板摘要、栏目标题或相同 URL 误合并；网页正文任务完成后可重建补齐。

### 版本

- `normalizationVersion = document-v1`
- `featureVersion = char5-minhash128-v1`
- `clusteringVersion = complete-link-v1`

精确正文：HTML 提取后执行 NFKC、Unicode lowercase、移除零宽格式字符、折叠 Unicode 空白、trim；保留标点与文本顺序，再计算 SHA-256。

相似正文：从精确正文额外把 Unicode punctuation/symbol 连续段替换为空格并再次折叠；生成 Unicode code-point 5-gram 集合。正文少于 200 个 code point 或少于 40 个不同 shingle 时不进入近重复判断；精确重复至少需要 80 个 code point，避免通用短提示形成 group。

这些下限是算法版本的一部分，不是运行时可变配置。调整时必须升级版本并重建。

## 候选召回与完整评分

### 确定性主链

1. 相同 SHA-256 正文摘要直接成为 exact candidate。
2. 对 char-5 shingle 计算 128 个固定种子的 MinHash 值。
3. 按 32 bands × 4 rows 写入 band digest；共享任一 band 的 revision pair 进入 near candidate。
4. 对候选读取完整 shingle 集，重新计算精确 Jaccard、containment、长度比和标题 char-2 shingle Jaccard；MinHash 估值不能直接成为最终分数。

标题先复用相似正文的 Unicode 规范化，再生成 code-point char-2 unique shingles，使中文和无空格标题也有确定结果。near edge 需要标题支持度 `>= 0.50`，并满足以下任一正文规则：

- Jaccard `>= 0.82`；或
- containment `>= 0.94` 且长度比 `>= 0.72`。

返回的主 `score` 是完整 shingle Jaccard；`reasons` 同时列出 exact digest 命中或 Jaccard/containment/length/title 的实际数值和阈值。URL、Feed、作者和发布时间只用于解释与代表项并列排序，不参与“单独成组”。

### 可选向量

向量只可以追加候选 pair，不能跳过完整确定性评分。没有向量能力是合法配置，不属于 fallback；一旦配置为启用，模型/维度/特征版本不匹配或查询失败都使本次 generation 失败并保留上一成功世代的显式 stale 结果。

MVP 不以向量为依赖门。等进阶搜索冻结 revision identity、模型、维度、向量版本和 unavailable 错误后，才接入同一 candidate-source 接口。

## 聚合、代表项与 ID

- exact pair 的 score 为 `1`。
- near pair 按完整评分决定边；聚合按稳定 revision id 排序执行 deterministic complete-link merge，任何两个成员都必须存在合格边，避免传递链误合并。
- 只有成员数 `>= 2` 的集合形成 group。
- `groupId = hash(clusteringVersion + sorted(entryRevisionIds))`；它是 generation 内稳定派生 identity，成员变化时允许变化。
- group score 为全部成员 pair score 的最小值；member score/reasons 相对代表项返回。
- 代表项排序：正文来源完整度（confirmed web > feed text > feed HTML）、规范化正文长度、作者/发布时间完整度、最早有效发布时间、revision id。阅读状态不参与选择。

## 重建与失败状态

重建创建 staging generation，依次写入 feature/band/group/member 并验证：

- 每个 member 指向存在且属于一个 Entry 当前稳定 revision；
- 每个 group 至少两个 member，代表项属于 group；
- group/member score 和 reasons 与当前算法版本重新计算一致；
- 不存在跨 generation 引用、孤儿或重复 member；
- 可选向量在启用时版本完全匹配。

校验通过后用一个短 transaction 切换 active generation。失败记录结构化诊断并保持上一 active generation：

- 有上一成功：list 返回 `freshness=stale`、上一 generation 和最近失败；
- 无上一成功：返回 `503 DUPLICATE_GROUPS_UNAVAILABLE`；
- 旧 generation cursor 遇到切换：返回 `409 DUPLICATE_GROUP_GENERATION_CHANGED`。

## 手动纠正边界

当前不实现纠正。直接编辑 group/member 会在重建时丢失，也会把用户事实混进派生表。未来如需要，正确形态是独立任务新增 revision-pair 的 `same-document` / `not-same-document` 用户断言、冲突优先级、备份恢复与 UI；重建读取这些断言，但仍不修改 Entry。当前任务不预留表、字段、按钮或端点。
