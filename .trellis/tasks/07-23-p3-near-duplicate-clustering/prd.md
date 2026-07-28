# P3 近重复文章聚合

## Goal

基于文章的稳定修订识别精确重复与文档级近重复内容，把多个来源组织为可解释、可重建的聚合视图，同时完整保留每篇原始 Entry 及其独立阅读事实。

## Background

- 父任务把本任务安排在 P3 Wave 4，固定使用 migration `015`，并要求消费已经稳定的 revision/content 契约。
- 当前 Entry 以 `(feed_id, source_key)` 保持来源内唯一，阅读、收藏、稍后读、归档和位置均以 Entry 为独立用户事实。
- P2 搜索已经提供确定性文本规范化和 HTML 纯文本提取；P3 进阶搜索可能提供版本化向量，但运行时不能假设 SQLite 向量扩展可用。
- 聚合用于帮助用户辨认“同一文档的多个来源或轻微改写”，不是 P5 的事件、主题、观点或跨来源情报聚类。

## Requirements

### R1. 稳定输入与版本化特征

- 每条特征和每个成员必须绑定一个不可变的 `entryRevisionId`，不得直接把可变 Entry 行当作内容版本。
- migration `015` 只新增近重复特征、候选索引、构建世代、聚合和成员等派生表，不修改或覆盖 Entry、revision、正文、搜索索引及阅读状态表。
- 正文规范化、候选特征、评分阈值和聚合算法分别拥有显式版本；任一版本变化都要求新世代重建，不能把旧特征当作新结果。

### R2. 确定性正文规范化

- 聚合输入按“同 revision 的已确认网页正文 → Feed `contentText` → 从 Feed `contentHtml` 安全提取的文本”选择；摘要或标题不能单独触发自动聚合。
- HTML 提取复用服务端 `parse5` 文本边界并跳过 `script/style/template/noscript`，不执行脚本、不加载资源、不访问网络。
- 精确重复使用保留文本顺序的规范化正文摘要；近重复使用语言无关、版本固定的 Unicode 字符 shingle，必须覆盖中文、英文、兼容字符、空白、标点和极短正文 fixture。

### R3. 候选召回与相似度

- 精确摘要相同的不同 Entry 直接形成精确重复候选；近重复候选由固定种子 MinHash + LSH 主链召回，再对原始 shingle 集合计算完整、可复现的 Jaccard、containment、长度比和标题支持度。
- 阈值采用保守的文档级规则并固化在算法版本中；标题相同、URL 相同、同来源或向量接近都不能单独形成近重复。
- 进阶搜索向量只允许作为显式启用、版本兼容的附加候选召回源；确定性主链在没有模型或扩展时仍是完整产品能力。已启用的向量召回失败必须使本次构建失败，不得静默忽略。
- 聚合使用确定性 complete-link 规则，避免 A≈B、B≈C 但 A≉C 的链式误合并；所有排序和并列结果使用稳定 revision identity 收口。

### R4. 派生聚合与独立用户事实

- group 是可从稳定 revision/content 重建的派生数据；聚合不得合并、删除或改写任何 Entry。
- 一个 group 只包含每个 Entry 的当前稳定 revision；Entry 产生新 revision 后，旧成员只在旧构建世代中保留，下一成功世代重新判断。
- 展开成员后的已读、收藏、稍后读、归档、标签和阅读位置仍属于各自 Entry；针对代表项或成员的命令只影响明确选中的 Entry，不提供“共享状态”或隐式批量操作。

### R5. 代表项与可解释性

- 代表项按正文来源完整度、规范化正文长度、元数据完整度、发布时间和 revision identity 的固定顺序选择，不依赖查询时刻或当前阅读状态。
- 每个 group 返回 `groupId`、`generationId`、`algorithmVersion`、`kind`、代表项、完整 `members`、组内最低分 `score`、结构化 `reasons` 和去重后的全部来源。
- 每个 member 返回原始 Entry/Feed 来源、绑定 revision、相对代表项的分数和原因；Desktop 可展开任一成员并打开对应原文。

### R6. 独立 group 分页

- 聚合列表使用 group 自己的稳定排序与游标；游标至少绑定 `generationId + representativeTime + groupId`，不得复用 Entry/Reading/Search cursor。
- 每页以 group 为单位，group 内返回全部成员，不对成员做隐式截断。构建世代变化时旧游标显式返回稳定冲突错误，不能在新旧世代之间继续分页。

### R7. 原子重建与诊断

- 正文选择、稳定 current revision、规范化版本、特征版本或算法版本变化时可启动重建。
- 重建写入新的 staging generation，完成特征/成员覆盖和完整性校验后再原子切换 active generation；失败不得部分覆盖上一成功世代。
- 有上一成功世代时，接口返回该世代并同时明确标记 `stale` 和最近构建失败；从未成功构建时返回 `DUPLICATE_GROUPS_UNAVAILABLE`。这两种状态都不能伪装为空结果或最新成功。
- 索引、向量适配器、数据库完整性或契约解析失败必须保留稳定错误码和 request id，并让测试失败。

### R8. 手动纠正边界

- 本任务不实现手动合并、拆分、忽略或永久确认，也不创建不可用按钮或占位端点。
- 将来如加入纠正，必须作为独立、可迁移的用户事实，以稳定 revision pair 表达并在重建后应用；不得直接手改派生 group/member 行。本任务不为该路线预留空表或可选字段。

## Observable Behavior Slices

| Slice | Public interface | Input / action | Expected outcome | Real boundary |
| --- | --- | --- | --- | --- |
| B1 精确重复 | 纯函数 + SQLite materializer | 两个不同 Entry 的稳定 revision 产生相同规范化正文 | `kind=exact`、分数为 `1`、原因指向精确正文摘要 | 真实 normalization 与 SQLite，不 mock 核心算法 |
| B2 近重复 | 纯函数 + SQLite materializer | 轻微改写正文跨过版本化阈值 | 形成 complete-link group，所有 pair 都满足阈值，返回度量原因 | 固定 fixture、真实 shingle/MinHash/score |
| B3 非重复与短文本 | 聚合查询 | 同标题、同 URL、主题相近或只有摘要，但正文证据不足 | 不形成 group，不返回假阳性 | 固定 fixture |
| B4 独立事实 | group HTTP/IPC/action | 展开 group 并操作一个 member | 全部来源可见；只改变该 Entry 的阅读事实 | 真实 SQLite + 现有 reading repository |
| B5 重建 | rebuild service | current revision、正文或算法版本变化 | 新世代原子替换；旧游标冲突；旧 Entry/状态不变 | 真实文件型 SQLite、关闭重开 |
| B6 构建失败 | rebuild service + group HTTP | staging 写入、可选向量或完整性校验失败 | 保留上一成功世代并显式 stale；无成功世代则 unavailable | 注入明确失败点，不伪造成功 |
| B7 Desktop 聚合视图 | 类型化 IPC/action + 组件 | 用户打开聚合、展开成员、选择原文 | 显示代表项、分数、原因和全部来源，不自动共享状态 | action schema parse + 组件测试；最终由父任务集成 |

## Acceptance Criteria

- [x] AC1（R1-R3，B1-B3）：精确重复、近重复、非重复、中文/英文、兼容字符、标点/空白、短文本和同标题不同正文 fixture 的结果在重复运行、重启和不同插入顺序下完全一致。
- [x] AC2（R1-R4，B4-B5）：migration `015` 从真实 `014` 文件库升级、重复 initialize 和关闭重开均幂等；Entry、revision、正文、搜索投影、阅读状态、标签和位置逐项保持。
- [x] AC3（R3，B2-B3）：候选漏召回与误召回由 fixture 固定；完整评分再次拒绝只因 MinHash/向量接近而不满足阈值的候选，complete-link 不产生链式误合并。
- [x] AC4（R5-R6，B4/B7）：Contracts、HTTP、IPC 和 action 严格返回 members/score/reasons/全部来源；代表项选择和 group cursor 稳定，旧世代 cursor 明确冲突。
- [x] AC5（R4-R5，B4/B7）：Desktop 能展开任一成员并回到原 Entry/原文；单篇状态命令只更新目标 Entry，其他成员及其阅读状态不变。
- [x] AC6（R7，B5-B6）：重建只在完整校验后切换 active generation；失败时上一成功世代、失败诊断和 stale 状态同时可观察，从未成功时显式 unavailable。
- [x] AC7（R3/R7）：没有向量模型或 SQLite 向量扩展时确定性主链完整通过；显式启用且运行失败的向量召回不会被静默跳过。
- [x] AC8：Contracts、Server、Desktop 包级测试，真实 SQLite 集成，`bun run check`、`bun run check:residue`、`git diff --check`、desktop package 与真实 `app.asar` E2E 全部通过。

## Dependency Gate

- 实现开始前必须取得 revision tracking 已冻结的稳定 revision identity/current-revision 读取接口，以及 web content 已冻结的 revision-bound 正文选择语义。
- migration `010..014` 的顺序和真实 `014` 升级 fixture 必须已可用；本任务不得临时复制上游表、重编号 migration 或修改 Feed 写事务。
- 进阶搜索向量不是启动依赖；只有其版本、维度、document/revision identity 和可用性错误契约均已冻结时，才可接入附加召回。
- Desktop 组件和 action 可在本任务实现；`FeedWorkspace` 等共享热区的最终挂载由父任务统一集成。

## Out of Scope

- P5 事件语义聚类、主题跟踪、观点比较、跨来源情报、简报和告警。
- P4 模型调用、模型生成的相似性结论或 AI 自动合并。
- 手动纠正、跨设备同步、删除来源、共享阅读状态和聚合级批量状态命令。
- 为尚未稳定的 revision、网页正文、向量扩展或父任务 UI 热区建立临时兼容层、占位端点或不可用入口。
