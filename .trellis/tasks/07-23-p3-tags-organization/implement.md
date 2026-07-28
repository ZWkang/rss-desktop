# P3 标签与批量整理实施计划

## 0. Dependency gate

- [ ] Confirm revision task is merged into this branch and freezes `EntryChangeSet { insertedEntryIds, revisedEntryIds, unchangedEntryIds }`.
- [ ] Confirm the revision-owned Feed transaction exposes a same-transaction consumer point before commit. If only a post-commit result exists, stop and return to parent Checkpoint A.
- [ ] Confirm migrations `010` and `011` are present immediately before the reserved `012`; do not copy or renumber sibling migrations.
- [ ] Re-read parent task checkpoints and the task artifacts in this directory before editing product code.

## 1. Contracts first

- [ ] Add strict Tag, EntryTagAssignment and FeedDefaultTag schemas/types with timestamp/version constraints and relationship refinements.
- [ ] Add CRUD, single/batch assignment, Feed default and backfill preview/confirm request/response/action-result schemas.
- [ ] Extend only `ReadingEntriesQuery` with canonical optional tagIds; keep ReadingScope, positions, scope commands and ReadingEntryCommand unchanged.
- [ ] Add valid/invalid contract tests: normalization boundary, empty/duplicate IDs, unknown fields, response identity uniqueness, count constraints and malformed typed errors.

Validation:

```bash
bun run --filter @agent-collab/contracts test
bun run --filter @agent-collab/contracts typecheck
```

## 2. Migration 012 and normalization

- [ ] Add `012_tags_organization` after the merged `011` with the three tables, foreign keys, checks and reverse indexes from design.md.
- [ ] Add a pure, tested Tag name normalization helper; repository persists only its canonical display/name key result.
- [ ] Build a real file database through `011`, seed P2/revision/web-content facts, upgrade to `012`, close/reopen and verify migration idempotency and all old facts.
- [ ] Cover Entry/Feed ownership cascades and Tag `ON DELETE RESTRICT`.

Validation:

```bash
bun test packages/server/src/db/tag-migration.test.ts
bun run --filter @agent-collab/server typecheck
```

## 3. Tag repository and service slices

Implement one public behavior at a time with a failing test before production code:

- [ ] create/list with stable ordering and duplicate-name conflict;
- [ ] rename with idempotent same name, version increment, collision and stale version;
- [ ] delete with expectedVersion and typed Entry/default reference counts;
- [ ] get one Entry's current Tag/assignment pairs;
- [ ] single Entry add/remove across multiple tagIds;
- [ ] explicit multi-Entry/multi-Tag add/remove with prevalidation, idempotency, real affectedCount and total rollback;
- [ ] Feed default list/add/remove without historical side effects;
- [ ] historical preview, conflict-aware confirm, zero candidate and idempotent repeat.

Use real SQLite for repository behavior. Service tests may substitute only the repository boundary when testing mapping/clock behavior; never mock SQLite in migration/repository/integration tests.

## 4. EntryChangeSet integration

- [ ] Plug the tag consumer into the revision-owned same-transaction consumer point without modifying its public shape.
- [ ] Read defaults once in the transaction and apply them only to insertedEntryIds belonging to the Feed.
- [ ] Prove revised/unchanged Entry tags and all P2 state/positions remain unchanged.
- [ ] Inject a Tag assignment failure and verify Entry, revision, search/materializer and default assignment facts all roll back together.
- [ ] Cover concurrent default mutation/refresh serialization and close/reopen persistence.

## 5. Reading query composition

- [ ] Parse repeated tagId query params and canonicalize to sorted unique tagIds.
- [ ] Validate all tags before querying.
- [ ] Add the all-tags predicate to the existing ReadingRepository scope/status predicate.
- [ ] Bind tagIds into cursor encode/decode and reject missing/different filter cursors.
- [ ] Cover all seven P2 scopes, archived semantics, Folder recursion, collection sorting, stable multi-page ties, no-tag regression and missing Tag errors.
- [ ] Keep counts, scope commands, positions and anchor windows unchanged and free of tag fields.

## 6. HTTP and server composition

- [ ] Add isolated tag routes for CRUD, Entry commands, Feed defaults and backfill.
- [ ] Parse every request and success response with shared schemas; map typed 400/404/409 errors with request ID and let unexpected failures reach the global handler.
- [ ] Add route tests through `app.request`, including auth, invalid JSON, unknown routes, conflicts and zero-write failures.
- [ ] Expose tag endpoints in the service index. Coordinate final app/router constructor registration with the parent integrator instead of resolving merge conflicts through duplicate wiring.

Validation:

```bash
bun run --filter @agent-collab/server test
bun run --filter @agent-collab/server typecheck
```

## 7. Desktop boundary and standalone components

- [ ] Add tag oRPC handlers/path builders and actions; parse responses again and verify requested Entry/Tag ID sets exactly.
- [ ] Add Tag CRUD manager, Entry tag picker, explicit batch Tag dialog, Feed default panel and backfill preview/confirm dialog as standalone components.
- [ ] Reuse installed shadcn primitives; load `shadcn` only if a missing primitive must be added and `vercel-react-best-practices` for non-trivial React state.
- [ ] Unit-test loading/empty/error/retry, keyboard Escape/focus return, explicit selection, locked confirm, stale response invalidation and failure state retention.
- [ ] Do not directly edit parent-owned FeedWorkspace/Sidebar/ArticlePane/SelectionActionBar/SourceDetailPane integration hot spots on this branch.

Validation:

```bash
bun run --filter @agent-collab/desktop test
bun run --filter @agent-collab/desktop typecheck
```

## 8. Parent integration handoff

- [ ] Record the exact tag components/actions/routes/dependencies the parent must register.
- [ ] Hand off tag filter UI rules: AND semantics, page invalidation, no scope position restore and no cross-page scope command while active.
- [ ] Hand off reading-data version 2 facts and portable identities; do not modify the version 1 schema in this child.
- [ ] Parent integration verifies visible Tag CRUD, article/batch tagging, Feed defaults/backfill and actual packaged Electron keyboard flows.

## 9. Full validation and rollback points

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

Parent integration additionally runs:

```bash
bun run --filter @agent-collab/desktop package
bun run --filter @agent-collab/desktop test:e2e
```

Rollback points:

- Contract/filter defects: revert only the current red-green slice before advancing.
- Migration defect: return to pre-012 test fixture; never edit an already released migration ID in place.
- EntryChangeSet atomicity defect: stop at dependency gate and return to parent Checkpoint A; do not add post-commit repair or silent retry.
- Renderer integration conflict: leave standalone components/actions intact and let the parent perform the only hot-spot merge.

## 10. Pre-start review checklist

- [x] PRD has no unresolved product questions and preserves AND/no-placeholder decisions.
- [x] design.md separates child ownership from parent integration and reading-data v2.
- [x] implement.jsonl/check.jsonl contain only real spec/research entries and no seed row.
- [x] `task.py validate`, formatter, JSONL parsing, residue and diff checks pass.
- [x] Task is `in_progress`, but product implementation remains blocked until Section 0 dependency gates pass.

## 11. 归档验收映射（2026-07-27）

| 验收面 | 当前证据 |
| --- | --- |
| 契约与查询语义 | `tag-contracts.test.ts`、`tag-reading-repository.test.ts` 覆盖严格 Tag identity、AND 过滤与七类阅读范围 |
| 迁移与持久化 | `tag-migration.test.ts`、`tag-repository.test.ts`、`tag-feed-consumer.test.ts` 覆盖 `011→012`、重开、CRUD、批量 assignment 与 Feed 默认标签 |
| HTTP/Desktop | `routes/tags.test.ts`、tag action/IPC/component 与 `FeedWorkspace` 生产挂载测试通过 |
| 实现提交 | `d0409c6` 可从当前基线到达 |

- [x] PRD 当前行为验收由生产代码和聚焦测试覆盖。
- [x] 全仓、package 与 packaged E2E 门通过后归档。
