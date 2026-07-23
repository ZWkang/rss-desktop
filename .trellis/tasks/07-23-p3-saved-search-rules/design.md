# P3 保存搜索与规则设计

## 1. Architecture and ownership

```text
EntryQuery builder / Saved Search manager / Rule manager
  → Desktop action
    → oRPC IPC
      → authenticated loopback HTTP
        → SavedSearchService / RuleService
          → frozen AdvancedSearch EntryQuery compiler/evaluator/explanation
          → SavedSearchRuleRepository
            → SQLite migration 014

Feed transaction commits EntryChangeSet + current revisions + default tags
  → post-commit pending rule candidates(inserted + revised only)
    → Advanced Search publishes current indexGeneration
      → RuleEvaluationService
        → evaluation transaction
          → append-only run/items + current RuleDecision
```

- `packages/contracts` 拥有 SavedSearch、Rule、preview/apply/history 与审计的跨边界 schema；EntryQuery AST
  始终由进阶检索区块拥有。
- `packages/server/src/saved-search/` 只编排 Saved Search CRUD/执行；执行委托现有 EntryQuery service。
- `packages/server/src/rule/` 拥有 Rule CRUD、priority/rule-set version、确定性 subset validation、preview、
  apply/replay 与稳定错误。
- `packages/server/src/db/saved-search-rule-repository.ts` 拥有 migration `014` 后的 SQL、事务和完整性检查。
- Desktop 不能获得 SQLite、loopback token/port 或内部 AST row。子任务提供独立 actions/components；父任务
  统一挂载共享工作台、route/app 和 Feed refresh 热区。

## 2. Reused `EntryQueryV1` contract

Saved Search 与 Rule 原样保存进阶检索冻结的 exact AST：

```ts
type EntryQueryV1 = {
  queryVersion: 1;
  text: {
    value: string;
    retrieval: 'lexical' | 'semantic' | 'hybrid';
  } | null;
  filter: EntryFilterNode | null;
  sort: { kind: 'relevance' } | { kind: 'created-at'; direction: 'asc' | 'desc' };
  limit: number;
  cursor?: string;
};

type EntryFilterNode =
  | { type: 'scope'; scope: ReadingScope }
  | { type: 'tags-all'; tagIds: string[] }
  | { type: 'all'; children: EntryFilterNode[] }
  | { type: 'any'; children: EntryFilterNode[] }
  | { type: 'not'; child: EntryFilterNode };
```

- text/filter 至少一项；有 text 只能 relevance sort；无 text 必须有 filter 且使用 created-at sort。
- `tags-all` 是非空、唯一、code-unit 排序的稳定 Tag IDs；`all/any/not` 的展平、stable JSON 排序、去重和
  queryHash/filterHash 只由进阶检索 canonicalizer 拥有。
- 保存前把 cursor 移除并 canonicalize，SQLite 保存 canonical JSON。读取时重新 parse，任何损坏都按
  integrity error 失败，不返回空查询。
- Saved Search 接受完整 lexical/semantic/hybrid `EntryQueryV1`。
- Rule 先通过相同 schema，再由薄 validator 只允许 filter-only 或 lexical text，明确拒绝 semantic/hybrid；
  不派生第二套 AST。
- Rule 对单 Entry 的 matched 结论复用进阶检索 current Entry/current `baseRevisionId` evaluator；文本原因复用
  `SearchHit.ranking.lexical` 的 matched fields/excerpt，filter 原因复用完整递归 `EntryFilterTrace`。
- 未命中 Rule 也要返回同形 query trace：lexical clause 明确 `matched=false`，filter trace 保留 any/not 的
  false 分支；不得从 SQL 文本或总分猜原因。
- 未知 queryVersion 返回 `ENTRY_QUERY_VERSION_UNSUPPORTED`，不静默升级 JSON；显式编辑保存后才可写新版。

## 3. Shared domain contracts

### 3.1 Saved Search

```ts
SavedSearch = {
  id: string;
  name: string;
  version: number;
  query: EntryQueryV1;
  createdAtMs: number;
  updatedAtMs: number;
};
```

- 对象 strict；ID/name 非空，version 正整数，timestamp 非负安全整数。
- `normalizedName` 与 `queryJson` 是 SQLite 内部字段，不作为可编辑的平行事实暴露。
- Create `{ name, query }`；Update `{ expectedVersion, name, query }`；Delete `{ expectedVersion }`。
- List 按 normalized name、ID 稳定排序。相同 normalized name 返回 `SAVED_SEARCH_NAME_CONFLICT`。
- Execute `/api/saved-searches/:id/entries?limit=&cursor=` 使用该对象当前 version 的 query；响应回显
  savedSearchId/version/queryVersion、queryHash、filterHash、indexGeneration，并复用 SearchHit page。
  执行纯读取。

### 3.2 Rule and rule-set

```ts
Rule = {
  id: string;
  name: string;
  version: number;
  priority: number;
  enabled: boolean;
  decision: "keep" | "exclude";
  query: EntryQueryV1;
  createdAtMs: number;
  updatedAtMs: number;
};

RuleSetState = {
  version: number;
  updatedAtMs: number;
};
```

- priority 为全局唯一正整数；list 固定 `priority ASC, id ASC`。
- Create/Update 与 Saved Search 使用同样名称/expectedVersion 规则。semantic fields 是
  priority/enabled/decision/query；任一变化递增 Rule version 与 RuleSetState.version。
- 纯重命名只递增 Rule version，不使现有 decisions stale；删除、启停、decision/query/priority 变化和
  reorder 都递增 RuleSetState.version。
- Reorder `{ expectedRuleSetVersion, ruleIds }` 必须包含全部现存 Rule ID 恰好一次；在一个 transaction
  临时避开唯一键后按数组顺序写 `1..N`。缺失、重复、陌生 ID 或过期版本整批回滚。
- 单条 create/update 的重复 priority 返回 `RULE_PRIORITY_CONFLICT`；不自行挪动其他 Rule。

### 3.3 Rule evaluation and decision

Preview item 是严格判别联合：

- matched：entryId、evaluatedRevisionId、ruleSetVersion、evaluatedRules、matchedRule、decision。
- unmatched：同样的 identity，加全部 evaluatedRules，matchedRule/decision 不存在。

`evaluatedRules` 按 priority 保存实际检查过的 Rule snapshot：

```ts
{
  ruleId;
  ruleVersion;
  name;
  priority;
  queryVersion: 1;
  matched;
  queryTrace: {
    text: {
      retrieval: "lexical";
      matched: boolean;
      matchedFields: SearchField[];
      excerpt: string | null;
    } | null;
    filter: EntryFilterTrace | null;
  };
}
```

命中后数组终止；未命中则包含全部 enabled Rule。disabled Rule 不出现在 evaluatedRules。

当前 RuleDecision：

```ts
RuleDecision = {
  entryId: string;
  evaluatedRevisionId: string;
  evaluatedIndexGeneration: string;
  evaluatedRuleSetVersion: number;
  ruleId: string;
  ruleVersion: number;
  queryVersion: number;
  decision: "keep" | "exclude";
  runId: string;
  decidedAtMs: number;
};
```

读取当前 decision 时必须同时比较 Entry current revision、advanced-search current indexGeneration 与当前
RuleSetState.version；任一不一致返回 `stale` 状态和旧审计引用，但不能作为当前 keep/exclude 使用。无历史
row 为 `unevaluated`，存在待发布/待评估项为 `pending`，最近运行失败且未产生当前决定时为 `failed`，成功
无匹配为 `unmatched`。

## 4. Migration 014

`014_saved_search_rules` 在 `013` 后新增：

| Table | Purpose |
| --- | --- |
| `saved_searches` | ID、唯一 normalized name、version、query version/canonical JSON、timestamps |
| `rules` | ID、唯一 normalized name、version、唯一 priority、enabled、decision、query version/canonical JSON、timestamps |
| `rule_set_state` | singleton row 与单调 semantic version |
| `saved_search_tag_refs` | `(saved_search_id, tag_id)`，两侧外键，Tag 删除 RESTRICT |
| `rule_tag_refs` | `(rule_id, tag_id)`，两侧外键，Tag 删除 RESTRICT |
| `rule_evaluation_runs` | trigger、规范化 target、idempotency identity/input hash、rule-set version、状态/计数/错误、timestamps |
| `rule_evaluation_items` | append-only per-entry matched/unmatched、evaluated revision、完整 Rule/explanation snapshot |
| `entry_rule_decisions` | 每 Entry 至多一个当前 matched decision，指向成功 run/item |
| `pending_rule_evaluations` | Feed commit 后待 current indexGeneration 覆盖的 Entry/revision identity |

关键约束：

- name key、priority、idempotency key 唯一；version/priority/count/timestamp 均非负或正整数。
- enabled 是 `0/1`；decision 仅 `keep/exclude`；run trigger 仅
  `feed-change | manual-apply | history-replay`；run status 仅 `succeeded | failed`。
- succeeded run 的 error 字段全空且 counts 完整；failed run 有稳定 code/message 且不允许 item/current
  decision；用 table CHECK 和启动 integrity 验证双重保证。
- audit 的 Rule snapshot 不以外键指向可删除 Rule；删除定义后历史仍完整。tag ref 表随 definition 级联删除。
- current decision 级联跟随 Entry 删除；run/items 作为 Entry 历史可以随 Entry 删除，不提供 P3 单独清理 API。
- pending 以 Entry ID 为键，只保留该 Entry 最新 current revision；revision 再变更会显式替换旧 pending
  identity，不评估过时版本。
- migration 不回填 decisions。旧 Entry 从 `unevaluated` 开始；只有显式 history replay 或后续 inserted/revised
  自动评估才写入。

真实升级测试从只应用到 `013` 的文件库开始，保留 P2 阅读事实、010 revisions、011 web content、012 tags
和 013 search/index facts；重复 initialize 只记录一次 `014`。

## 5. Name, tag-reference and optimistic concurrency

服务端统一规范化 Saved Search / Rule 名称：

```text
displayName = NFKC(input) → trim → collapse Unicode whitespace
normalizedName = locale-independent lowercase(displayName)
```

- 空名 `INVALID_REQUEST`；同类 normalized name 冲突分别返回稳定 409。
- query canonicalization 同时提取去重、code-unit 排序的 Tag IDs。definition 与 refs 在同一 transaction
  写入；任一 Tag 不存在返回 `TAG_NOT_FOUND`，不留下半更新 JSON/ref。
- Tag rename 保持 ID，所以本地 definitions 无需改写。Tag delete 先在同一 transaction 统计 entry/default/
  Saved Search/Rule 四类引用；任一非零返回扩展后的 `TAG_IN_USE`，不依赖运行时发现坏 AST。
- Update 先验证 expectedVersion，再 canonicalize/resolve tags。完全相同更新为 no-op；其他成功更新只递增一次。

## 6. Priority and first-match algorithm

每个 Entry 在一个一致数据库 snapshot 中：

1. 锁定 advanced-search current indexGeneration，并读取其 current revision/effective content、状态、
   Feed/Folder facts 与 Tag assignments。
2. 读取当前 RuleSetState 和 `enabled=1 ORDER BY priority ASC, id ASC`。
3. 对每条 Rule 调用冻结的 per-entry evaluator，收集 lexical query trace 与递归 `EntryFilterTrace`。
4. 第一个 matched Rule 形成 keep/exclude，并立即停止。
5. 全部未命中形成 unmatched；没有隐式 default decision。

唯一 priority 是数据库 invariant，ID 仅作为完整性诊断下的稳定次序，不解决 priority 冲突。任何重复 priority
都在 create/update/reorder 边界拒绝；启动 integrity 检测到损坏时 sidecar migration stage 失败。

## 7. Preview, apply and history replay

### 7.1 Target

共享 target 判别联合：

- `{ kind: "entry-ids", entryIds }`：非空唯一 IDs，不设任意条数 cap。
- `{ kind: "all-entries" }`：当前本地全部 Entry，供显式历史 replay。

Preview 另带 `limit 1..100` 与可选 cursor，固定按 `Entry.createdAtMs DESC, id DESC` 返回解释页。cursor 绑定
target fingerprint、ruleSetVersion、`queryVersions=[1]`、current indexGeneration、全体候选 evaluator
inputSnapshotHash 和最后 Entry 排序键；任一 facts/generation 变化都返回 `RULE_PREVIEW_STALE`，不拼接两个
不同预览 snapshot。

### 7.2 Zero-write preview

- Preview 在只读 snapshot 中验证 target、Rule queries、revision/state/tag 完整性并计算全部 summary counts，
  只分页返回 detail items。
- 预览不创建 run、不刷新 updatedAt、不写临时 token/缓存/decision。测试对 migration `014` 全表与 reading
  facts 做调用前后快照。
- Preview 只是当前事实说明，不是 apply authorization。UI 必须说明确认时重新计算。

### 7.3 Apply/replay transaction and idempotency

- `entry-ids` 触发 `manual-apply`；`all-entries` 触发 `history-replay`。
- 请求包含非空 idempotency key 与可选 `retryOfRunId`。服务端从 canonical target、current
  indexGeneration、当前 rule-set 与输入 key 计算 input hash。
- 已存在相同 key/hash：永远返回原 succeeded/failed run；相同 key/不同 hash：
  `RULE_RUN_IDEMPOTENCY_CONFLICT`。
- 成功 transaction 重新求值全部 candidates，插入 run/items，逐 Entry upsert matched decision 或删除 unmatched
  的旧 current decision，再以实际值写 counts 后 commit。
- 任一 integrity/evaluator/SQL 错误使该 transaction 整体回滚；catch 后在独立 transaction 插入或更新同一
  run identity 的 failed record。failed run 没有 items/decisions，错误 code/message 可审计和显式重试。
- 显式重试 failed run 使用新 key 与 `retryOfRunId`，形成新的 append-only run；目标或 retry link 错配显式
  拒绝，旧 failed audit 永不覆盖。

## 8. Feed, index-generation and automatic evaluation

- revision-owned Feed transaction 先完成 Entry/current revision/search projection，并让 tag consumer 在同事务
  为 inserted Entry materialize 默认标签。
- commit 后在独立 transaction upsert `insertedEntryIds + revisedEntryIds` 的 current revision identity 到
  pending；unchanged 与未出现 Entry 不入队。入队失败必须在 Feed response 明确暴露。
- advanced-search builder 发布覆盖 pending revisions 的 current indexGeneration 后，调用 RuleEvaluationService；
  不创建第二个轮询 scheduler。应用重启后现有 advanced-search worker 恢复时也检查 pending。
- filter-only 与 lexical Rules 作为同一有序 rule set 在同一个 current generation 求值。lexical building/
  unavailable/failed 时不回退 raw contains；pending 保留并显式显示对应 search status，failed 后只允许用户
  显式 replay。
- 自动 run key 由 trigger、排序后的 `{ entryId, currentRevisionId }`、indexGeneration、rule-set version 和
  `queryVersions=[1]` 稳定派生。重复 publish callback 返回同一 run。
- 成功 evaluation transaction 同时写 run/items/decisions 并删除精确匹配 revision 的 pending rows。Rule
  transaction 失败不回滚 Feed/index；failed run 留档，pending 转为 failed/replay-required，禁止热循环。
- Feed create/refresh success 增加严格 rule evaluation state：
  `not-needed | pending | failed-to-enqueue`；实际 `succeeded | failed` 通过 Rule status/history 在 generation
  发布后可见。Desktop 必须显示真实阶段，不能只 toast “规则成功”。
- revision 或 fact/index generation 变化后旧 decision 立即 stale。Entry 仍可正常阅读并显示
  pending/failed/stale；不得继续按旧 exclude 隐藏。

## 9. HTTP and Desktop boundary

HTTP（均受现有 bearer middleware 保护并登记 service index）：

| Method/path | Purpose |
| --- | --- |
| `GET/POST /api/saved-searches` | list/create |
| `GET/PATCH/DELETE /api/saved-searches/:id` | read/update/delete |
| `GET /api/saved-searches/:id/entries` | pure query execution |
| `GET/POST /api/rules` | ordered list/create |
| `GET/PATCH/DELETE /api/rules/:id` | read/update/delete |
| `PUT /api/rules/order` | complete atomic reorder |
| `POST /api/rules/evaluations/preview` | zero-write preview |
| `POST /api/rules/evaluations` | explicit entry apply/history replay |
| `GET /api/rules/evaluations` | latest-first run history |
| `GET /api/rules/evaluations/:runId` | run/items/explanations |
| `GET /api/entries/:entryId/rule-decision` | current/stale/failed/unmatched state |

Desktop 子任务交付：

- Saved Search 与 Rule IPC/actions，response parse 后校验对象 ID/version、完整 reorder ID set、run
  idempotency key、preview target/cursor 与 entry/revision identity。
- standalone `SavedSearchManager`、`RuleManager`、`RuleEvaluationPreviewDialog`、
  `RuleEvaluationHistoryDialog` 和 Entry decision badge/detail。
- 复用现有 shadcn Dialog/AlertDialog/Button/Input/Select/Checkbox/Badge/ScrollArea/Skeleton/Spinner；
  不新增不可用 primitive，不做高频装饰动画。
- 初始/空/错误/重试、priority/version conflict、preview loading/page、apply locked、failed/stale/unmatched 和旧
  请求失效分别测试；失败保留编辑输入、最后确认列表、preview 与 request id。

父任务唯一负责 Sidebar Saved Search 入口、FeedWorkspace/Entry/Article 挂载、Feed refresh 结果聚合、
server app/router 构造和 packaged Electron E2E。本子任务不以不可用按钮占用共享热区。

## 10. Reading-data version 2 handoff

便携用户事实：

- Saved Search：portable ID/name + `EntryQueryV1`；Tag clause 把本地 Tag ID 转为 normalized Tag name。
- Rule：portable ID/name、priority、enabled、decision + `EntryQueryV1`；同样使用 portable Tag identity。
- Restore 必须先解析全部 portable Tag references，再在一个 transaction 建立 definitions/order；缺失 Tag 明确
  unmatched，不创建空 Tag、不丢 clause。

不导出 RuleDecision、run/items、rule-set local version、revision ID 或索引。恢复后 definitions 是新的本地
rule set，历史 Entry 仍是 unevaluated，用户显式 preview/replay 后才产生本地审计。

## 11. Compatibility, rollback and trade-offs

- migration `014` 只前向增加。回滚代码不删除 definition/audit；已发布 migration 不原地修改。
- Rule first-match + unique priority 牺牲多动作合并，换取单一可解释结论；首版没有 allow/deny 合并矩阵。
- Decision 不隐式过滤默认范围，避免把规则错误伪装成删除/归档；用户通过明确规则结果界面查看和重放。
- Audit append-only；P3 不加数量/时间清理 cap。未来保留策略必须独立产品决策和 migration。
- preview 不持久化 token，避免“零写入”名不副实；apply 重算意味着预览后事实变化可见且可审计。
- 自动评估使用 Feed commit 后独立事务，保持原始 Entry 权威；部分完成通过严格状态暴露，而不是补偿写或静默
  fallback。
