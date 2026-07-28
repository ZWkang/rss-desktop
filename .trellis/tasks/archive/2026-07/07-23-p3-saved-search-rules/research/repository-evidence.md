# P3 保存搜索与规则：仓库证据与依赖冻结点

## 当前基线

- `packages/server/src/db/schema.ts:148-178` 的当前最后迁移是 `009_entry_search_documents`；父任务已预留
  `010` 修订、`011` 网页正文、`012` 标签、`013` 进阶检索、`014` 保存搜索与规则。
- `packages/contracts/src/index.ts:416-456` 当前把阅读范围查询与 P2 字符串搜索分开；搜索只有
  `query/limit/cursor`，尚无可保存的结构化查询。
- `packages/server/src/db/search-repository.ts:45-93` 当前搜索在六个投影字段上执行 `instr` OR，并按
  `created_at_ms DESC, id DESC` 分页；它没有规则、保存搜索或解释语义。
- `packages/desktop/src/components/feed-workspace.tsx:166-176` 当前只有
  `{ kind: "search"; query }` 的临时搜索选择；持久化 Saved Search 与 Rule 管理都尚未接入。
- `packages/desktop/src/actions/reading.ts:50-59` 与
  `packages/desktop/src/ipc/reading/handlers.ts:36-46,118-132` 证明现有边界是
  Renderer action → oRPC IPC → 认证 loopback HTTP，新增能力必须沿用该链路并再次解析共享契约。

## 已冻结的上游语义

### 修订

- 修订任务使用 migration `010`，为每个当前 Entry 提供稳定 current revision identity。
- `EntryChangeSet { insertedEntryIds, revisedEntryIds, unchangedEntryIds }` 精确分区一次 Feed 写入。
- 规则评估只能在 Feed 写事务提交后消费 inserted/revised Entry；不能把 RuleDecision 塞回 Feed
  transaction，也不能让规则失败回滚已经确认的原始 Entry。
- 决策必须记录 `evaluatedRevisionId`。当前 revision 改变后，旧决策只能作为历史审计，不得继续冒充
  当前有效决策。

### 标签

- Tag 使用稳定本地 ID；显示名规范化为 `NFKC → trim → Unicode 空白折叠`，唯一键再执行
  locale-independent lowercase。
- EntryQuery 中的本地标签条件使用 Tag ID；Tag 重命名不改变 identity。
- 便携文档不得导出本地 Tag ID，必须把引用转换为规范化标签名；无法解析的便携引用显式报告。
- migration `014` 必须持久化 Saved Search / Rule 对 Tag 的引用关系并阻止删除仍被引用的 Tag；父任务集成时
  扩展 Tag 删除引用计数，不能把损坏的 query JSON 留给运行时兜底。

### 进阶检索

- 进阶检索已冻结 `EntryQueryV1`：`queryVersion: 1`，可选 `text { value, retrieval }`、可选递归
  `filter`、显式 `sort`、`limit 1..100` 与可选 cursor；text/filter 至少有一项。
- `EntryFilterNode` 只有 `scope(ReadingScope)`、`tags-all`、`all`、`any`、`not`。`tags-all` 使用非空、唯一、
  code-unit 排序的稳定 Tag ID 且固定为 AND；组合节点由进阶检索 canonicalizer 展平、排序并拒绝重复。
- Saved Search 可以保存完整 `EntryQueryV1`。Rule 仍保存同一 schema，但创建/更新必须拒绝
  `semantic/hybrid`；首版规则只允许 lexical/filter，零模型判断、零网络。
- `SearchHit` 绑定 current `baseRevisionId`、同 revision effective content、Tag IDs 和
  `indexGeneration`；解释复用 lexical ranking evidence 与递归 `EntryFilterTrace`，不解析 SQL。
- query cursor 绑定 queryHash/filterHash/sort/indexGeneration/last rank+Entry ID。Rule preview 的组合 cursor
  也必须绑定同一 current indexGeneration，不能跨 current facts/index generation 拼页。
- migration `013` 提供 state/dirty/manifest/FTS/embedding chunks；本任务只增加 Saved Search / Rule
  envelope、持久化和审计，不复制索引表、AST 或 evaluator。

## 本任务已确认的产品决定

- Saved Search 是纯查询：创建、编辑、打开和分页不会写 RuleDecision、运行历史或阅读状态。
- Rule 只输出独立 `RuleDecision = keep | exclude`；不删除 Entry、不归档、不改变已读/收藏/稍后读，也不执行
  订阅、网络、通知或其他外部操作。
- Rule priority 是全局唯一正整数；服务端按 priority 升序，只采用第一条匹配的 enabled Rule。重复 priority
  以稳定冲突显式拒绝；较低优先级规则不再参与该 Entry 的最终决定。
- 预览零写入，返回从高到低实际检查的规则以及逐 clause 原因；命中后停止，未命中时返回全部 enabled
  Rule 的失败原因。
- apply 与 history replay 都重新读取当前事实并重新评估，不信任 preview；成功时 RuleDecision 与审计记录
  同事务提交，失败时保留明确失败运行记录。
- 每项审计至少绑定 `evaluatedRevisionId`、`evaluatedIndexGeneration`、Rule ID/version、rule-set version、
  queryVersion、决定和解释。
- 默认阅读范围、P2 搜索和 Saved Search 不会因为 `exclude` 被隐式过滤；规则结果通过显式规则结果/历史界面
  查看，避免把独立决策伪装成归档或删除。

## 依赖门

产品代码开始前必须同时满足：

1. migration `010` 到 `013` 已依次合入当前分支。
2. current revision identity 与 `EntryChangeSet` 已冻结并可消费。
3. Tag identity、Tag reference/delete 集成点与 migration `012` 已合入。
4. 进阶检索的 `EntryQueryV1`、`queryVersion=1`、canonical serialization、`SearchHit`/
   `EntryFilterTrace`、indexGeneration 与 per-entry evaluator 已合入。
5. 父任务确认共享 contracts、route/app、IPC/router 与 Desktop 工作台热区的唯一 integrator。

任何一项缺失都停止产品实现；不得复制临时 AST、重编号 migration、把规则塞进阅读状态，或增加静默 fallback。
