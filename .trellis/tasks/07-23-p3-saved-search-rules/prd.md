# P3 保存搜索与规则

## Goal

让用户把进阶检索的结构化查询保存为可重复打开的长期入口，并用确定、可预览、可审计的规则为本地文章产生
`keep/exclude` 独立决策，而不改写原文和阅读状态。

## Background

- 当前 P2 只有一次性字符串搜索；保存搜索和规则都尚未实现。
- 父任务固定 migration 顺序为 `010` 修订、`011` 网页正文、`012` 标签、`013` 进阶检索、
  `014` 保存搜索/规则、`015` 近重复。本任务只能在 `010..013` 合入后实现。
- 进阶检索任务已冻结 `EntryQueryV1`（`queryVersion=1`）、canonical serialization、`SearchHit`、
  递归 `EntryFilterTrace`、indexGeneration 与查询执行；本任务只能复用，不能维护第二套过滤语法。
- 修订任务拥有 current revision identity 与
  `EntryChangeSet { insertedEntryIds, revisedEntryIds, unchangedEntryIds }`。标签任务拥有稳定 Tag ID 和便携
  normalized-name identity。
- 保存搜索是纯查询。规则只形成独立 RuleDecision；默认阅读范围、P2 状态、Saved Search 结果不能被规则
  静默改写。

## Requirements

- R1：使用 migration `014`，且必须位于已合入的 `013` 后。Saved Search 与 Rule 原样保存同一个严格
  `EntryQueryV1`（`queryVersion=1`），并调用进阶检索冻结的 canonicalizer/query evaluator、
  `SearchHit`/`EntryFilterTrace`；不复制平行 AST、解析器、索引或游标语义。
- R2：Saved Search 提供创建、列表、读取、带 expectedVersion 更新/删除和执行。名称按
  `NFKC → trim → Unicode 空白折叠 → locale-independent lowercase` 建立同类唯一键；query 和名称均未变化
  的更新幂等并保留 version/updatedAt。执行等价于直接提交所保存的 EntryQuery，纯读取且不写运行历史、
  RuleDecision、阅读状态或位置。
- R3：Rule 提供创建、列表、读取、带 expectedVersion 更新/删除、启停和原子排序。每条 Rule 具有非空名称、
  version、全局唯一正整数 priority、enabled、EntryQuery 与唯一 decision `keep | exclude`；语义变化递增
  rule-set version，纯重命名只递增 Rule version。
- R4：所有 Rule 按 priority 升序求值，只采用第一条匹配的 enabled Rule；命中后不评估更低优先级。所有
  enabled Rule 都不匹配时该 Entry 没有当前 RuleDecision。重复 priority、缺失 Rule、过期 expectedVersion、
  非完整/重复排序集合都必须零写入并返回稳定冲突。
- R5：Rule 使用 `EntryQueryV1` 的确定性本地子集，只允许 filter-only 或
  `text.retrieval="lexical"`，并只消费已持久化 current revision/effective content、Feed/Folder、
  阅读状态和 Tag ID。创建或更新 `semantic/hybrid` Rule 时显式拒绝；Saved Search 仍可使用完整
  lexical/semantic/hybrid `EntryQueryV1`。
- R6：preview 接受明确 Entry IDs 或全部历史 Entry 目标，零写入返回 candidateCount、ruleSetVersion、
  `queryVersions=[1]`、current indexGeneration、分页 items 和 nextCursor。每个 item 绑定 current
  `evaluatedRevisionId`/indexGeneration，按实际执行顺序列出 evaluated Rules，并复用 lexical evidence 与递归
  `EntryFilterTrace` 给出逐 clause 原因；命中项给出 matched Rule 和 would-be decision，未命中项明确为
  unmatched。
- R7：显式 apply 只处理明确 Entry IDs；history replay 处理当前全部历史 Entry。二者都在提交时重新读取
  Rule、current indexGeneration、revision、状态和标签，不信任 preview，并要求 idempotency key。相同 key
  永远返回原 succeeded/failed run；相同 key 配不同输入显式冲突。失败后的显式重试使用新 key 并通过
  `retryOfRunId` 关联旧失败，从而保留完整审计。
- R8：成功评估在一个 SQLite transaction 内追加运行与逐 Entry 审计，并更新当前 RuleDecision；未命中会
  清除该 Entry 的旧当前 decision，但审计历史保留。任一候选失败则该运行的 decisions/items 零提交，并在
  独立失败记录中保留稳定错误，不允许 partial success。
- R9：每个成功审计 item 至少记录 entryId、evaluatedRevisionId、evaluatedIndexGeneration、rule-set version、
  按顺序检查过的 Rule ID/version/priority 快照、各 Rule 的 `queryVersion=1`、lexical/filter trace、matched
  Rule、decision 和 evaluatedAt。每个运行记录 trigger、规范化输入范围、幂等 identity、retryOfRunId、候选/
  匹配/keep/exclude/unmatched 数和失败信息。
- R10：当前 RuleDecision 只有在 `evaluatedRevisionId` 等于 Entry current revision、
  `evaluatedIndexGeneration` 等于当前 advanced-search indexGeneration 且 evaluated rule-set version 等于当前
  rule-set version 时有效。revision、正文、标签、阅读状态、Feed/Folder 或 Rule 语义/priority/enable/delete
  改变会使旧决策显式 stale；stale 决策不作为当前结果使用，也不删除历史。
- R11：Feed 创建/刷新提交后，在独立事务中持久化
  `insertedEntryIds + revisedEntryIds` 的待评估 revision identity；unchanged Entry 不入队。Tag 默认项必须已在
  Feed transaction 内完成。进阶检索发布覆盖这些 current revisions 的 generation 后触发 Rule evaluation；
  filter-only/lexical Rules 仍必须在同一 current generation 求值。入队、索引或自动评估失败不回滚已确认
  Feed 内容，但 Feed/搜索状态、Rule pending/failed history 与显式 replay 入口必须暴露真实状态，不能报告
  规则已成功或回退旧索引。
- R12：RuleDecision 是独立派生事实。它不得删除 Entry、归档、标已读/未读、收藏、稍后读、改标签、改订阅，
  也不得让默认 ReadingScope、P2 搜索或 Saved Search 静默排除文章。Desktop 通过明确的规则预览、当前结果
  与运行历史界面展示 keep/exclude/stale/failed。
- R13：Saved Search / Rule 对 Tag ID 的引用在独立 reference 表中维护并由外键阻止悬空删除。父任务集成时
  Tag 删除错误增加 Saved Search / Rule 引用计数；便携 reading-data version 2 把 Tag ID 转换为 normalized
  Tag name，导入无法解析时显式报告。
- R14：Saved Search 与 Rule definition 属于用户事实，交付父任务统一 reading-data version 2；
  RuleDecision、运行审计、搜索索引和 revision 是本地派生/历史数据，不进入便携文档，可由显式 replay
  重建。
- R15：Desktop action/IPC 对所有 success 再解析并绑定请求身份、expectedVersion、idempotency key 和
  preview cursor；失败保留最后确认列表、编辑内容、预览和 request id。子任务交付独立管理/预览/历史组件，
  父任务是 Sidebar、FeedWorkspace、EntryList/Article 与 router/app 共享热区的唯一 integrator。
- R16：不使用模型判断 Rule 命中，不新增定时主题跟踪、告警、简报、通知、自动发现来源、外部 webhook/
  email、P4 AI 阅读动作或 P5 情报工作流，也不为这些能力预留端点、表、命令或不可用按钮。

## Observable Behavior Slices

| Slice | Public interface | Input / action | Expected outcome | Real boundary / mock boundary |
| --- | --- | --- | --- | --- |
| B1 迁移 | `createDatabase().initialize()` | 真实只应用到 `013` 的文件库 | `014` 表、约束、索引、refs 与 singleton rule-set state 正确；重开幂等且 `010..013` 事实不变 | 真实临时 SQLite；不 mock migration |
| B2 Saved Search | Saved Search repository/HTTP | CRUD、同名、过期 version、执行 | canonical EntryQuery 跨重启不变；冲突零写入；执行结果等价于直接 query 且数据库无额外写入 | Hono `app.request` + 真实 SQLite/evaluator |
| B3 Rule order | Rule repository/HTTP | 重复 priority、完整 reorder、启停、删除 | priority 唯一；first match 决定；语义变更递增 rule-set version 并使旧 decision stale | 真实 SQLite；不 mock order/transaction |
| B4 Preview | preview HTTP | 明确 IDs / 全历史 + overlapping Rules | 零写入；逐 Rule/逐 clause 原因稳定；命中后停止；未命中列全 | 真实 evaluator + SQLite，调用前后逐表快照 |
| B5 Apply/replay | evaluation HTTP | preview 后事实变化、重复 key、失败注入 | apply 重新求值；成功审计+current decision 原子提交；相同 key 幂等；失败无 partial decision | 真实 SQLite trigger；不 mock transaction |
| B6 Feed change | Feed create/refresh + index publish integration | inserted/revised/unchanged 混合 | commit 后只入队 inserted/revised；current generation 发布后评估并记录 revision/generation；失败保留 Feed 且显式可 replay | 真实 Feed transaction、EntryChangeSet、013 generation 与 Rule repository |
| B7 Desktop | Rule/Saved Search action、IPC、standalone components | CRUD、打开 Saved Search、preview/apply、历史/stale/error | 请求响应身份绑定；无旧响应串位；失败保留已确认事实；无隐式 reading mutation | action/IPC 可 mock loopback；组件 mock action，不 mock状态机 |
| B8 Portability handoff | reading-data version 2 | export/preview/restore definitions | definitions 用 portable Tag identity；decisions/audit 不导出；unmatched 显式 | 父任务真实 serializer/SQLite 集成 |

## Acceptance Criteria

- [ ] AC1（R1-R2）：真实 `013 → 014` 升级与关闭重开后，Saved Search 保留 byte-stable canonical
  EntryQuery/queryVersion；执行与直接查询同结果/解释/分页，且运行前后除读取外无数据库变化。
- [ ] AC2（R2-R4）：Saved Search 与 Rule 名称/expectedVersion/priority 冲突均有 contracts/repository/route
  证据；重复 priority、非完整 reorder、过期版本和同 idempotency key 异输入均为零写入稳定错误。
- [ ] AC3（R3-R5）：多个重叠 Rule 严格按唯一 priority first-match；disabled 跳过、较低规则不执行；
  semantic/hybrid 在保存 Rule 时拒绝，完整 lexical/semantic/hybrid `EntryQueryV1` 仍可作为 Saved Search。
- [ ] AC4（R6）：preview 对明确 IDs 与全部历史目标都绑定 current revision/rule-set/query version，返回逐
  Rule/逐 clause 原因；逐表快照证明 Saved Search、Rule、run、item、decision 和 reading facts 均零写入。
- [ ] AC5（R7-R10）：显式 apply/history replay 覆盖 preview 后 Rule/revision/generation/state/tag 变化、成功、
  未命中、重复 key、异输入冲突、linked retry 和 SQL 失败；current decision、append-only audit、stale 语义
  和整批原子性有真实 SQLite 证据。
- [ ] AC6（R9-R11）：新 Entry 与 revised Entry 在 Feed commit 后入队，并只在覆盖 current revision 的
  indexGeneration 发布后评估；unchanged 不重复；Tag 默认项可见；入队/索引/规则失败不回滚 Feed，但状态、
  运行历史和重放入口都明确显示 pending/failed。
- [ ] AC7（R12）：RuleDecision 只含 keep/exclude，默认 ReadingScope、搜索、Saved Search、read/star/later/
  archive、Tag 和订阅事实逐项不变；stale/failed/unmatched 不伪装为有效 exclude。
- [ ] AC8（R13-R14）：Tag 重命名保持本地 query 引用有效；仍被 Saved Search/Rule 引用的 Tag 删除被阻断并
  返回两类新增引用计数；父任务收到 version 2 portable identity 与“definition in / audit out”清单。
- [ ] AC9（R15）：Desktop action/IPC 拒绝畸形或错配 success；独立组件覆盖 loading/empty/error/retry、
  expectedVersion 冲突、priority 冲突、preview zero-write 提示、apply 锁定、历史分页、stale 和快速切换。
- [ ] AC10：contracts/server/desktop 最窄测试、真实 SQLite migration/evaluation、`bun run check`、
  `bun run check:residue`、`git diff --check` 通过；父任务完成真实挂载后再运行 desktop package 与 packaged
  Electron E2E。

## Dependency Gates

- 产品代码开始前，revision、web-content、tags 与 advanced-search 任务必须依次合入 migration `010..013`；
  本分支不得复制临时 migration 或重编号 `014`。
- 必须消费冻结的 current revision identity、EntryChangeSet、Tag ID/portable identity、`EntryQueryV1`、
  `queryVersion=1`、`SearchHit`/`EntryFilterTrace` 和 indexGeneration。上游 shape 缺失或变化时返回父任务
  checkpoint，不做兼容副本。
- 父任务保留 contracts 公共 EntryQuery 区、server app/routes、Desktop router/FeedWorkspace/Sidebar/
  EntryList/Article、Feed refresh 聚合和 reading-data version 2 的最终集成所有权。

## Out of Scope

- 定时或后台主题跟踪、告警、简报、通知、外部操作、来源发现建议。
- AI/模型规则判断、向量 query embedding 规则、自动打标签、改订阅和任意脚本/webhook。
- 把 exclude 映射为删除、归档或已读，以及默认全局隐藏 excluded Entry。
- P4 单篇 AI 与 P5 个人情报工作流、多人共享、跨设备同步。
- 为未来动作、调度器或任意规则语言创建占位 schema、表、端点、命令或按钮。
