# P3 标签与批量整理设计

## 1. Architecture and ownership

```text
Renderer tag components
  → tag action
    → oRPC tag handler
      → authenticated loopback HTTP /api/tags, /api/entries/*/tags, /api/feeds/*/default-tags
        → TagService
          → TagRepository
            → SQLite migration 012

Feed write transaction
  → revision-owned EntryChangeSet
    → tag consumer(insertedEntryIds only)
      → entry_tag_assignments

ReadingEntriesQuery(scope + sorted tagIds)
  → existing ReadingRepository scope predicate
    → AND tag membership predicate
      → existing ReadingEntry page
```

- `packages/contracts` owns every cross-HTTP/IPC shape. Tag、EntryTagAssignment、FeedDefaultTag remain separate schemas and types.
- `packages/server/src/tag/` owns name normalization, service orchestration and stable errors; `packages/server/src/db/tag-repository.ts` owns SQL and transactions.
- revision task continues to own Entry insert/update and `EntryChangeSet`; this task only plugs a tag consumer into its frozen same-transaction consumption point.
- existing ReadingRepository continues to own P2 scope membership, sorting and cursor pagination. Tags add one optional predicate and do not create a second repository or list model.
- Desktop receives no SQLite handle, token or loopback port. This child task owns tag IPC/action and standalone components; the parent is the only integrator of shared renderer hot spots.

## 2. Shared contracts

### 2.1 Domain schemas

```ts
Tag = {
  id: string;
  name: string;
  version: number;
  createdAtMs: number;
  updatedAtMs: number;
}

EntryTagAssignment = {
  entryId: string;
  tagId: string;
  assignedAtMs: number;
}

FeedDefaultTag = {
  feedId: string;
  tagId: string;
  createdAtMs: number;
}
```

- All objects are strict. IDs and names are non-empty; timestamps are non-negative safe integers; version is a positive safe integer.
- `normalized_name` is internal SQLite data and is not exposed as a second user-editable field.
- Entry tag list returns `items: [{ tag, assignment }]` and validates `tag.id === assignment.tagId` plus the requested Entry ID.
- Feed default list returns `items: [{ tag, defaultTag }]` and validates `tag.id === defaultTag.tagId` plus the requested Feed ID.

### 2.2 Mutation schemas

- `CreateTagRequest { name }`
- `RenameTagRequest { name, expectedVersion }`
- `DeleteTagRequest { expectedVersion }`
- `EntryTagCommand { tagIds, command: "add" | "remove" }`
- `EntryTagBatchCommand { entryIds, tagIds, command: "add" | "remove" }`
- `FeedDefaultTagCommand { tagIds, command: "add" | "remove" }`
- `FeedDefaultTagBackfillRequest { tagIds }`

`entryIds` and `tagIds` are non-empty and unique. Request parsing canonicalizes tagIds to code-unit sorted order once; response echoes the exact canonical Entry/Tag ID sets and command. Desktop action compares both sets before applying any result.

Entry mutation responses use `affectedCount` for changed `(entryId, tagId)` assignments. Backfill preview returns `candidateEntryCount` and `candidateAssignmentCount`; confirm returns `affectedEntryCount` and `affectedAssignmentCount`.

### 2.3 Reading query

`ReadingEntriesQuery` gains optional `tagIds`. Missing means the current P2 query exactly. Present means a non-empty unique sorted array; all listed tags must be attached to an Entry.

- HTTP uses repeated `tagId` query parameters in canonical order.
- Cursor payload includes the complete ReadingScope plus canonical tagIds, sort timestamp and Entry ID.
- A cursor created without tags or with a different tag set is invalid for the request.
- Tags do not extend `ReadingScope`, `ReadingAnchorWindowQuery`, reading positions, reading counts, scope commands or `ReadingEntryCommand`.

## 3. HTTP boundary

| Method and path | Purpose |
| --- | --- |
| `GET /api/tags` | List tags by normalized name then ID |
| `POST /api/tags` | Create a tag |
| `PATCH /api/tags/:tagId` | Rename with expectedVersion |
| `DELETE /api/tags/:tagId` | Delete with expectedVersion JSON body |
| `GET /api/entries/:entryId/tags` | List one Entry's tags and assignments |
| `POST /api/entries/:entryId/tags/commands` | Add/remove one Entry's tagIds |
| `POST /api/entries/tags/batch-commands` | Add/remove tagIds for explicit entryIds |
| `GET /api/feeds/:feedId/default-tags` | List current Feed defaults |
| `POST /api/feeds/:feedId/default-tags/commands` | Add/remove future defaults |
| `POST /api/feeds/:feedId/default-tags/backfill/preview` | Zero-write historical preview |
| `POST /api/feeds/:feedId/default-tags/backfill` | Confirm and recompute historical backfill |
| `GET /api/reading/entries?...&tagId=x&tagId=y` | Existing Reading page with tag AND filter |

All paths are bearer-protected by the existing local API middleware, appear in the service index, parse request and success response schemas at the route boundary, and preserve request IDs in stable errors.

## 4. Name identity and optimistic concurrency

The server is the only normalization owner:

```text
displayName = NFKC(input) → trim → collapse Unicode whitespace to one space
normalizedName = locale-independent lowercase(displayName)
```

- Empty displayName is `INVALID_REQUEST`.
- Create against an existing normalizedName is `TAG_NAME_CONFLICT` (409) and includes only the existing Tag ID in the typed error detail.
- Rename with the current expectedVersion updates name, increments version and sets updatedAtMs. An identical canonical name is idempotent and preserves version/timestamp.
- Rename collision is `TAG_NAME_CONFLICT`; stale expectedVersion is `TAG_VERSION_CONFLICT` (409).
- Delete first verifies Tag/version and counts both assignment tables in one transaction. Any reference returns `TAG_IN_USE` (409) with `entryAssignmentCount` and `feedDefaultCount`; no cascade is attempted.
- Unknown Tag, Entry or Feed is a typed 404. Unexpected SQLite/integrity errors continue to the global error handler as 500.

## 5. Migration 012

```sql
CREATE TABLE tags (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  normalized_name TEXT NOT NULL UNIQUE,
  version INTEGER NOT NULL CHECK (version >= 1),
  created_at_ms INTEGER NOT NULL CHECK (created_at_ms >= 0),
  updated_at_ms INTEGER NOT NULL CHECK (updated_at_ms >= 0)
);

CREATE TABLE entry_tag_assignments (
  entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE RESTRICT,
  assigned_at_ms INTEGER NOT NULL CHECK (assigned_at_ms >= 0),
  PRIMARY KEY (entry_id, tag_id)
);

CREATE TABLE feed_default_tags (
  feed_id TEXT NOT NULL REFERENCES feeds(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE RESTRICT,
  created_at_ms INTEGER NOT NULL CHECK (created_at_ms >= 0),
  PRIMARY KEY (feed_id, tag_id)
);
```

Additional indexes start with the reverse lookup keys used by delete checks and tag-filter queries:

- `entry_tag_assignments(tag_id, entry_id)`
- `feed_default_tags(tag_id, feed_id)`

The migration has no backfill: old entries begin without tags. Upgrade tests must start from a real file database applied through `011`, preserve revision/web-content and all P2 facts, reopen successfully, and prove repeated initialize records `012` exactly once.

## 6. Transaction flows

### 6.1 Manual single/batch assignment

1. Parse and canonicalize IDs.
2. Begin one repository transaction.
3. Resolve every requested Entry and Tag before any write.
4. Execute `INSERT ... ON CONFLICT DO NOTHING` or targeted delete for the Cartesian product.
5. Count actual relation changes, commit, and return canonical request identity plus affectedCount.

No arbitrary batch-size cap is introduced. Duplicate IDs are a contract error. Add preserves the original assignedAtMs when already present; remove/re-add receives a new server timestamp.

### 6.2 Future Feed defaults

Default add/remove uses the same prevalidate-then-mutate transaction pattern. It changes only `feed_default_tags`; existing Entry assignments are untouched.

The revision-owned successful Feed transaction must invoke the frozen consumer after Entry/revision facts are materialized and before commit:

```ts
consumeEntryChangeSet(connection, {
  feedId,
  insertedEntryIds,
  revisedEntryIds,
  unchangedEntryIds,
});
```

The tag consumer ignores revised/unchanged IDs, reads the Feed's current defaults in the same transaction, validates every inserted ID belongs to that Feed, and inserts missing assignments using one server timestamp. Any mismatch or SQL error aborts the enclosing Feed transaction. A post-commit notification is not an acceptable integration point because it can leave new Entry facts committed without their configured user defaults.

### 6.3 Historical backfill

Preview validates the Feed, every Tag and that every requested Tag is still a current default. It calculates unique candidate Entries plus missing assignment pairs without writing.

Confirm repeats the same validation and query inside a transaction, then inserts all currently missing pairs. It does not trust preview counts. If defaults changed so a requested Tag is no longer configured, confirm returns `FEED_DEFAULT_TAG_CONFLICT` (409) with zero writes. Concurrent new Entries are handled by normal future-default materialization; confirm reports its own current actual counts.

## 7. Reading filter and pagination

- ReadingRepository validates every tagId first; a missing Tag is `TAG_NOT_FOUND`, never an empty page.
- Tag membership is added after the existing recursive Folder/scope predicate and per-scope archived/status filter. For `n` tagIds an Entry qualifies only when it has all `n` relations.
- Scope sort columns remain unchanged: Entry created time for inbox/unread/feed/folder, and the existing collection timestamps for favorite/later/archive.
- The cursor compares canonical scope and canonical tagIds before executing SQL. Query rows still use the existing `(sortAtMs DESC, entryId DESC)` order.
- Reading counts, Folder unread counts, scope preview/commit and position restore remain scope facts and ignore tagIds. Desktop hides scope-wide commands and does not load/save scope positions while a tag filter is active.

This establishes the tag dimension needed by later EntryQuery/advanced-search work without adding OR, matchMode, query AST or index placeholders in this task.

## 8. Desktop behavior and integration boundary

Child-owned modules:

- tag IPC handlers and path builders;
- tag actions with schema parsing, stable `TagActionError`, request/response ID-set checks and stale-request versioning;
- standalone Tag manager, Entry tag picker/badges, batch tag dialog, Feed default panel and backfill preview/confirm dialog;
- focused unit tests, including keyboard Escape, focus return, loading/empty/error/retry and failed-confirm state retention.

Parent-owned integration:

- register the tag router and final server/app dependencies after merging Wave 2;
- mount Tag filter/navigation, ArticlePane tags, SelectionActionBar batch entry point and SourceDetailPane defaults;
- invalidate current pages when a mutation can change active AND-filter membership while preserving the opened article snapshot;
- disable timeline restore and cross-page scope commands under an active tag filter;
- perform reading-data version 2 wiring and packaged Electron E2E.

Components reuse installed shadcn Dialog/AlertDialog/DropdownMenu/Select/Checkbox/Badge/Button/Input/ScrollArea primitives. High-frequency keyboard selection has no decorative animation. Errors remain visible with request ID; success/info uses the existing transient toast rule.

## 9. Reading-data version 2 handoff

The subtask exposes durable user facts but does not fork the portability implementation:

- portable Tag identity: canonical normalized name plus display name, never local Tag ID;
- portable Entry assignment identity: normalized Feed URL + sourceKey + portable Tag identity;
- portable Feed default identity: normalized Feed URL + portable Tag identity;
- document omission and unmatched behavior must be decided once by the parent version 2 schema; derived webpage/search/revision/cluster records remain outside the document.

Parent integration must retain zero-write preview, single-transaction restore and strict unknown-field/version handling from version 1.

## 10. Compatibility, rollback and trade-offs

- Migration 012 is forward-only. Rolling back code leaves additive tables but must not corrupt pre-existing facts; deployment does not delete user tags.
- Removing a Feed/Entry uses existing ownership cascades for its mappings. Removing a Tag never cascades and requires explicit relationship cleanup first.
- AND is the only multi-tag behavior because it is deterministic and composable with existing scope filters. OR/matchMode is a future product decision and has no placeholder field.
- Command-style relation mutations avoid lost updates from replacing whole Tag/default sets and make idempotency/affectedCount observable.
- Tag assignments do not record manual/default provenance. A Feed default is a creation rule; once materialized, the EntryTagAssignment is the lasting user fact and remains after the default is removed.
