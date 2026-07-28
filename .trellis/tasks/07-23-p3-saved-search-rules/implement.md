# P3 保存搜索与规则实施计划

## 0. Dependency gate

- [ ] revision/web-content/tags/advanced-search 已依次合入 migration `010..013`；当前分支下一迁移确实是 `014`。
- [ ] current revision identity 与
  `EntryChangeSet { insertedEntryIds, revisedEntryIds, unchangedEntryIds }` 已冻结并具有 Feed commit 后消费点。
- [ ] Tag ID、normalized portable identity、Tag delete reference count 扩展点已冻结。
- [x] 进阶检索规划已冻结 `EntryQueryV1`、`queryVersion=1`、canonicalizer、
  `SearchHit`/`EntryFilterTrace`、indexGeneration、search page/cursor 和 unsupported-version 错误；实现时仍须
  确认其代码已合入。
- [ ] 父任务确认 contracts/route/app/IPC/FeedWorkspace/Sidebar/Entry/Article/Feed refresh 与 reading-data v2
  热区的唯一 integrator。

任一门未满足立即停止产品代码；不得复制 AST/evaluator/index、用 `009` 临时表、重编号 migration、把
decision 映射到 reading state 或增加 fallback。

## 1. Contracts first

1. 为 SavedSearch、Rule、RuleSetState、RuleDecision、decision status、run/item/history、target、preview、
   apply/reorder 和 action result 增加合法与关键非法 contract tests。
2. definition 直接组合冻结的 `EntryQueryV1`；Rule trace 复用 `SearchHit.ranking.lexical` 与递归
   `EntryFilterTrace`，不重定义 query/tag clause。
3. 覆盖 strict object、正整数 version/priority、boolean/timestamp、keep/exclude、唯一非空 IDs、counts
   一致性、matched/unmatched 判别联合、pending/failed/succeeded 互斥字段和未知 queryVersion。
4. 扩展 Feed create/refresh result 的 rule evaluation status，并保持既有 inserted/revised counts 兼容。
5. 扩展 `TAG_IN_USE` detail 的 Saved Search/Rule 引用计数，更新生产者和所有消费者。

最窄验证：

```bash
bun run --filter @agent-collab/contracts test
bun run --filter @agent-collab/contracts typecheck
```

## 2. Migration 014 and integrity

1. 先构造真实只应用到 `013` 的文件库，保存 P2 states/positions、010 revisions、011 web content、012 tags 和
   013 state/manifest/FTS/embedding/query facts。
2. 新增 `014_saved_search_rules` 的 definitions、rule-set、tag refs、runs/items/current decisions 表及约束/
   索引，包括 pending rule evaluations。
3. 增加启动 integrity：canonical JSON/schema/version、tag refs 与 AST 引用精确相同、priority 唯一、
   singleton rule-set、run status/count invariant、decision→run/item/revision identity。
4. 覆盖重复 initialize、close/reopen、Entry/definition 删除边界、Tag RESTRICT、损坏 JSON、孤儿 refs/items、
   重复 priority、坏 counts 和 migration trigger 失败。
5. 初始化或 integrity 失败保持 sidecar `stage=migration`，关闭连接；不得删除坏 row 或返回空 definitions。

## 3. Saved Search slices

按一个公共行为一个 Red → Green → Refactor：

- [ ] name normalization + create/list/read；
- [ ] normalized-name conflict、expectedVersion update/delete 和完全相同 no-op；
- [ ] `EntryQueryV1` canonical JSON/queryVersion 跨重启稳定；
- [ ] tag refs 与 definition 同事务替换，缺失 Tag 零写入；
- [ ] execute 委托冻结 EntryQuery service，回显 definition version/queryVersion；
- [ ] 证明 execute/分页/失败不会写 definition、run、decision、reading state 或 position。

Repository 使用真实 SQLite。Service 测试只可替换 repository/EntryQuery service 边界，不能 mock canonicalizer
来绕过 AST 合同。

## 4. Rule CRUD, rule-set version and ordering

- [ ] create/list/read/update/delete；同名、缺失、过期 expectedVersion 与完全相同 no-op。
- [ ] Rule-compatible validator 明确拒绝 `semantic/hybrid`，只允许 filter-only/lexical；
  Saved Search 保持完整 `EntryQueryV1`。
- [ ] 单条 create/update 的重复 priority 返回稳定 409 并零写入。
- [ ] semantic edit/delete/enable/disable/priority 递增 rule-set version；纯 rename 不递增 semantic version。
- [ ] 完整 reorder 先验证 ID set/expectedRuleSetVersion，再用单 transaction 安全写 `1..N`；任何错误整批回滚。
- [ ] rule query tag refs 与 JSON 同事务维护；Tag 删除引用计数精确区分 Saved Search 与 Rule。

## 5. Deterministic evaluator and preview

1. 用 overlapping keep/exclude Rules 先冻结 priority ASC、disabled skip、first match stop、unmatched all-rules。
2. 对 current revision/effective content、状态、Feed/Folder 和 Tag fixtures 调用真实 per-entry evaluator，
   断言 lexical trace、递归 `EntryFilterTrace`、baseRevisionId、indexGeneration 与 queryVersion。
3. 实现 entry-ids 与 all-entries target 验证、stable candidate order、summary counts 与
   target/rule-set/query/indexGeneration/inputSnapshotHash bound cursor。
4. preview 使用只读 snapshot；对 `014` 全表和 P2/user facts 做前后快照，证明零写入。
5. 覆盖空规则集、0 candidates、缺 Entry/current revision/state/tag、坏/跨 snapshot cursor、未知
   queryVersion、lexical building/unavailable/failed 和 integrity error；均显式失败或严格 unmatched，不
   fallback semantic/P2 contains，不返回 partial explanation。

## 6. Apply, history replay and audit

- [ ] canonical target + indexGeneration + idempotency key/input hash；同 key/same input 永远返回原
  succeeded/failed run，异输入冲突。
- [ ] 成功 transaction 原子写 succeeded run、每 Entry matched/unmatched item 和 current decision upsert/delete。
- [ ] preview 后 Rule/revision/indexGeneration/state/tag 改变时 apply 重新求值并记录提交时 identity。
- [ ] Rule semantic version、current revision 或 indexGeneration 改变后，旧 decision 只返回 stale，不影响
  默认列表。
- [ ] 真实 trigger 分别拒绝 run/item/decision write，断言成功 facts 全回滚；随后独立 failed run 有稳定错误且无
  items/decisions。
- [ ] failed same-key retry 保持原 failed run；显式新 key + retryOfRunId 形成 linked attempt，旧审计不覆盖。
- [ ] history replay 覆盖全部当前 Entry、未命中清旧 current decision、删除 Rule 后审计 snapshot 仍可读。
- [ ] 不增加任意 entry 数量、turn、时间或历史保留 cap。

## 7. Feed, index-generation and automatic evaluation

1. 消费冻结 EntryChangeSet，不改 FeedRepository transaction 与 change-set shape。
2. Feed commit 且 default Tag materialization 完成后，在独立 transaction 只 upsert inserted/revised current
   revision 到 pending；unchanged-only 不写 pending/run。
3. 接入 advanced-search current generation publish callback；覆盖 pending revision 后才评估，重启复用同一
   worker 恢复，不新增第二 scheduler。
4. 自动 run key 稳定绑定 entries/revisions/indexGeneration/rule-set/queryVersion；重复 publish callback 幂等。
5. 成功 run 原子清除匹配 revision 的 pending；lexical building/unavailable/failed 保留明确状态且零 fallback。
6. Feed response 只报告 `not-needed | pending | failed-to-enqueue`；实际 succeeded/failed 由 Rule
   status/history 显示。
7. 使用受控真实 Feed 连续产生 inserted、revised、unchanged，索引发布及关闭重开后验证
   pending/decision/audit/stale。
8. 注入 enqueue/index/rule 失败，证明 Feed facts 保留、pending/failed 可见且没有热循环或静默 success。

## 8. HTTP and server composition

- [ ] 增加 Saved Search CRUD/execute、Rule CRUD/reorder、preview/apply/history/current-decision 独立 routes。
- [ ] 所有 request/success 在 route boundary 用共享 schema 解析；稳定 400/404/409 与 request ID，未知错误交
  全局 handler。
- [ ] bearer auth、invalid JSON/query/cursor、not found、version/priority/idempotency conflict、integrity
  500 和 zero-write failure 用 `app.request` 覆盖。
- [ ] service index 登记 endpoints。最终 app/router/FeedService constructor 由父任务合并，不以重复 wiring
  解决冲突。

验证：

```bash
bun run --filter @agent-collab/server test
bun run --filter @agent-collab/server typecheck
```

## 9. Desktop boundary and standalone components

- [ ] 增加 Saved Search / Rule IPC handlers、path builders 和 actions；schema parse 后校验 ID/version、完整
  reorder ID set、target/cursor、idempotency key 与 entry/revision identities。
- [ ] 交付 standalone SavedSearchManager、RuleManager、RuleEvaluationPreviewDialog、
  RuleEvaluationHistoryDialog 和 decision detail/badge。
- [ ] 复用已安装 shadcn primitives；只有确实缺 primitive 才加载 `shadcn`，非平凡 React 状态加载
  `vercel-react-best-practices`，不做显著视觉重塑或装饰动画。
- [ ] 单测 loading/empty/error/retry、CRUD/version/priority conflict、preview pagination/zero-write 文案、
  locked apply、failed retry、stale/unmatched、focus/Escape 和快速切换旧响应失效。
- [ ] 本分支不直接编辑父任务声明的 Sidebar/FeedWorkspace/EntryList/Article/Feed refresh/router 共享挂载热区。

验证：

```bash
bun run --filter @agent-collab/desktop test
bun run --filter @agent-collab/desktop typecheck
```

## 10. Parent integration handoff

- [ ] 列出需注册的 contracts exports、repositories/services/routes、IPC/actions/components 与 constructor deps。
- [ ] 交付 Feed post-commit pending/enqueue contract、index publish consumer 和 Sidebar/Saved Search/Rule
  result 的 mount contract。
- [ ] 交付 Tag delete 新增引用计数及 reading-data v2 portable EntryQuery/Tag identity。
- [ ] 明确 definitions 导出、decisions/audit 不导出；restore 后需用户显式 preview/replay。
- [ ] 父任务验证默认 ReadingScope/search/Saved Search 不被 exclude 隐式过滤，RuleDecision 不改变任何
  reading/tag/subscription fact。

## 11. Full validation and rollback points

Focused and repository gates:

```bash
bun run --filter @agent-collab/contracts test
bun run --filter @agent-collab/contracts typecheck
bun run --filter @agent-collab/server test
bun run --filter @agent-collab/server typecheck
bun run --filter @agent-collab/desktop test
bun run --filter @agent-collab/desktop typecheck
bun run check
bun run check:residue
git diff --check
```

父任务真实挂载后追加：

```bash
bun run --filter @agent-collab/desktop package
bun run --filter @agent-collab/desktop test:e2e
```

Rollback points:

- `EntryQueryV1`/queryVersion/SearchHit/EntryFilterTrace/indexGeneration 不匹配：停止并回到进阶检索
  checkpoint；不加转换 fallback 或复制 schema/index。
- migration defect：回到真实 `013` fixture；已发布 `014` 只允许新前向 migration 修复。
- priority/idempotency/atomicity defect：回滚当前 red-green slice，保留失败测试；不放宽唯一约束或允许 partial。
- Feed/index integration defect：保留已确认 Entry 并暴露 pending/enqueue/index/failed 状态；不把 Rule 写回
  Feed transaction，不另建 scheduler。
- Renderer 集成冲突：保留 standalone components/actions，由父任务执行唯一共享热区合并。

## 12. Pre-start review

- [x] PRD 已收敛 first-match、唯一 priority、preview/apply、stale/failure、portable identity 与 out-of-scope。
- [x] design 明确 definitions、derived decisions/audit、Feed post-commit 与父任务集成边界。
- [x] 已按进阶检索 commit `303c768` 的 design §2/§12 对齐
  `EntryQueryV1`/`queryVersion=1`/`SearchHit`/`EntryFilterTrace`/indexGeneration。
- [x] implement.jsonl/check.jsonl 只有真实 spec/research 条目且无 seed row。
- [x] `task.py validate`、scoped Prettier、JSONL parse、residue 与 diff checks 通过。
- [x] Task 已 `in_progress`；Section 0 dependency gates 未满足前不写产品代码。

## 13. 归档验收映射（2026-07-27）

| 验收面 | 当前证据 |
| --- | --- |
| 契约与定义 | `saved-search-rule-contracts.test.ts` 覆盖保存搜索、规则、版本、优先级、preview/run/decision 与审计身份 |
| 迁移、持久化与执行 | `saved-search-rule-migration.test.ts`、repository、`rule-evaluation-repository.test.ts` 与 `evaluation-service.test.ts` 覆盖 `013→014`、CRUD、first-match、preview/apply、失败与重放 |
| HTTP/Desktop | `routes/saved-search-rules.test.ts`、saved-search/rule action/IPC/component 和 `FeedWorkspace` 规则历史/决策测试通过 |
| 实现提交 | `3a14edd` 可从当前基线到达 |

- [x] PRD 当前行为验收由生产代码和聚焦测试覆盖。
- [x] 全仓、package 与 packaged E2E 门通过后归档。
