import { Database } from 'bun:sqlite';

import {
  canonicalizeReadingDataEntryIdentity,
  canonicalizeReadingScope,
  readingDataDocumentSchema,
  readingDataPreviewSchema,
  readingDataScopeSchema,
  type ReadingDataDocument,
  type ReadingDataEntry,
  type ReadingDataEntryIdentity,
  type ReadingDataPreview,
  type ReadingDataScope,
  type ReadingDataScopePosition,
  type ReadingScope,
} from '@agent-collab/contracts';
import { bumpAdvancedSearchFactRevision } from '../advanced-search/generation-state';

type EntryFactRow = {
  id: string;
  feed_url: string;
  source_key: string;
  state_entry_id: string | null;
  read_at_ms: number | null;
  starred_at_ms: number | null;
  saved_for_later_at_ms: number | null;
  archived_at_ms: number | null;
  progress: number | null;
};

type FeedIdentityRow = { id: string; url: string };
type FolderIdentityRow = { id: string; path_key: string };
type ScopePositionRow = {
  scope_key: string;
  scope_kind: ReadingScope['kind'];
  scope_ref_id: string | null;
  anchor_entry_id: string | null;
  updated_at_ms: number;
};
type PortableScopePositionRow = ScopePositionRow & {
  scope_feed_url: string | null;
  scope_folder_path_key: string | null;
  anchor_source_key: string | null;
  anchor_feed_url: string | null;
};

type LocalEntryFact = { id: string; entry: ReadingDataEntry };
type LocalScopeTarget = { key: string; kind: ReadingScope['kind']; refId: string | null };
type EntryRestorePlan = { entryId: string; value: ReadingDataEntry; affectsSearchFacts: boolean };
type ScopeRestorePlan = LocalScopeTarget & { anchorEntryId: string | null };
type RestorePlan = {
  preview: ReadingDataPreview;
  entries: EntryRestorePlan[];
  scopes: ScopeRestorePlan[];
};

export type ReadingDataRepository = {
  exportDocument: (exportedAtMs: number) => ReadingDataDocument;
  preview: (document: ReadingDataDocument) => ReadingDataPreview;
  restore: (document: ReadingDataDocument, restoredAtMs: number) => ReadingDataPreview;
};

export type CreateReadingDataRepositoryOptions = {
  normalizeFeedUrl: (url: string) => string;
};

export function createReadingDataRepository(
  connection: Database,
  options: CreateReadingDataRepositoryOptions,
): ReadingDataRepository {
  const restoreTransaction = connection.transaction(
    (document: ReadingDataDocument, restoredAtMs: number): ReadingDataPreview => {
      assertTimestamp(restoredAtMs, 'Restore timestamp');
      const plan = buildRestorePlan(connection, document, options.normalizeFeedUrl);
      for (const item of plan.entries) restoreEntry(connection, item, restoredAtMs);
      for (const item of plan.scopes) restoreScopePosition(connection, item, restoredAtMs);
      if (plan.entries.some((item) => item.affectsSearchFacts)) {
        bumpAdvancedSearchFactRevision(connection, restoredAtMs);
      }
      return plan.preview;
    },
  );

  return {
    exportDocument: (exportedAtMs) => exportDocument(connection, exportedAtMs, options.normalizeFeedUrl),
    preview: (document) => buildRestorePlan(connection, document, options.normalizeFeedUrl).preview,
    restore: (document, restoredAtMs) => restoreTransaction(document, restoredAtMs),
  };
}

function exportDocument(
  connection: Database,
  exportedAtMs: number,
  normalizeFeedUrl: (url: string) => string,
): ReadingDataDocument {
  assertTimestamp(exportedAtMs, 'Export timestamp');
  const entries = loadEntryFacts(connection, normalizeFeedUrl).map((fact) => fact.entry);
  const scopePositions = connection
    .query<PortableScopePositionRow, []>(
      `SELECT
         positions.scope_key,
         positions.scope_kind,
         positions.scope_ref_id,
         positions.anchor_entry_id,
         positions.updated_at_ms,
         scope_feeds.url AS scope_feed_url,
         scope_folders.path_key AS scope_folder_path_key,
         anchor_entries.source_key AS anchor_source_key,
         anchor_feeds.url AS anchor_feed_url
       FROM reading_scope_positions AS positions
       LEFT JOIN feeds AS scope_feeds
         ON positions.scope_kind = 'feed' AND scope_feeds.id = positions.scope_ref_id
       LEFT JOIN folders AS scope_folders
         ON positions.scope_kind = 'folder' AND scope_folders.id = positions.scope_ref_id
       LEFT JOIN entries AS anchor_entries ON anchor_entries.id = positions.anchor_entry_id
       LEFT JOIN feeds AS anchor_feeds ON anchor_feeds.id = anchor_entries.feed_id
       ORDER BY positions.scope_key`,
    )
    .all()
    .map((row) => exportScopePosition(row, normalizeFeedUrl));
  return readingDataDocumentSchema.parse({
    format: 'agent-collab-reading-data',
    version: 1,
    exportedAtMs,
    entries,
    scopePositions,
  });
}

function exportScopePosition(
  row: PortableScopePositionRow,
  normalizeFeedUrl: (url: string) => string,
): ReadingDataScopePosition {
  const scope = portableScopeFromRow(row, normalizeFeedUrl);
  const anchorIdentity =
    row.anchor_entry_id === null
      ? null
      : row.anchor_source_key === null || row.anchor_feed_url === null
        ? fail(`Reading scope position references a missing anchor: ${row.scope_key}`)
        : {
            feedUrl: normalizeFeedUrl(row.anchor_feed_url),
            sourceKey: row.anchor_source_key,
          };
  return { scope, anchorIdentity };
}

function portableScopeFromRow(
  row: PortableScopePositionRow,
  normalizeFeedUrl: (url: string) => string,
): ReadingDataScope {
  if (row.scope_kind === 'feed') {
    if (row.scope_ref_id === null || row.scope_feed_url === null) {
      throw new Error(`Reading scope position references a missing feed: ${row.scope_key}`);
    }
    assertStoredScopeKey(row, canonicalizeReadingScope({ kind: 'feed', feedId: row.scope_ref_id }));
    return { kind: 'feed', feedUrl: normalizeFeedUrl(row.scope_feed_url) };
  }
  if (row.scope_kind === 'folder') {
    if (row.scope_ref_id === null || row.scope_folder_path_key === null) {
      throw new Error(`Reading scope position references a missing folder: ${row.scope_key}`);
    }
    assertStoredScopeKey(row, canonicalizeReadingScope({ kind: 'folder', folderId: row.scope_ref_id }));
    return readingDataScopeSchema.parse({ kind: 'folder', folderPath: parseFolderPath(row.scope_folder_path_key) });
  }
  if (row.scope_ref_id !== null) throw new Error(`Global reading scope has an unexpected reference: ${row.scope_key}`);
  const scope = readingDataScopeSchema.parse({ kind: row.scope_kind });
  assertStoredScopeKey(row, canonicalizeReadingScope({ kind: row.scope_kind }));
  return scope;
}

function buildRestorePlan(
  connection: Database,
  document: ReadingDataDocument,
  normalizeFeedUrl: (url: string) => string,
): RestorePlan {
  const parsed = readingDataDocumentSchema.parse(document);
  const localEntries = loadEntryFacts(connection, normalizeFeedUrl);
  const entriesByIdentity = indexUnique(
    localEntries,
    (item) => canonicalizeReadingDataEntryIdentity(item.entry.identity),
    'local Entry identity',
  );
  const feedsByUrl = indexUnique(
    connection.query<FeedIdentityRow, []>('SELECT id, url FROM feeds ORDER BY id').all(),
    (feed) => normalizeFeedUrl(feed.url),
    'normalized local Feed URL',
  );
  const foldersByPath = indexUnique(
    connection.query<FolderIdentityRow, []>('SELECT id, path_key FROM folders ORDER BY id').all(),
    (folder) => JSON.stringify(parseFolderPath(folder.path_key)),
    'local Folder path',
  );
  const storedScopes = indexUnique(
    connection
      .query<ScopePositionRow, []>(
        `SELECT scope_key, scope_kind, scope_ref_id, anchor_entry_id, updated_at_ms
         FROM reading_scope_positions ORDER BY scope_key`,
      )
      .all(),
    (scope) => scope.scope_key,
    'local scope position',
  );

  const entryItems: ReadingDataPreview['entries'] = [];
  const entryPlans: EntryRestorePlan[] = [];
  for (const candidate of parsed.entries) {
    const local = entriesByIdentity.get(canonicalizeReadingDataEntryIdentity(candidate.identity));
    if (local === undefined) {
      entryItems.push({ identity: candidate.identity, status: 'unmatched' });
      continue;
    }
    if (sameEntryFacts(local.entry, candidate)) {
      entryItems.push({ identity: candidate.identity, status: 'unchanged' });
      continue;
    }
    entryItems.push({ identity: candidate.identity, status: 'changed' });
    entryPlans.push({
      entryId: local.id,
      value: candidate,
      affectsSearchFacts: !sameEntrySearchFacts(local.entry, candidate),
    });
  }

  const scopeItems: ReadingDataPreview['scopePositions'] = [];
  const scopePlans: ScopeRestorePlan[] = [];
  for (const candidate of parsed.scopePositions) {
    const target = resolveLocalScope(candidate.scope, feedsByUrl, foldersByPath);
    if (target === null) {
      scopeItems.push({ ...candidate, status: 'unmatched-scope' });
      continue;
    }
    const anchorEntryId = resolveAnchorEntryId(candidate.anchorIdentity, entriesByIdentity);
    if (candidate.anchorIdentity !== null && anchorEntryId === null) {
      scopeItems.push({ ...candidate, status: 'unmatched-anchor' });
      continue;
    }
    const current = storedScopes.get(target.key);
    if (current !== undefined) assertStoredScopeTarget(current, target);
    if ((current?.anchor_entry_id ?? null) === anchorEntryId) {
      scopeItems.push({ ...candidate, status: 'unchanged' });
      continue;
    }
    scopeItems.push({ ...candidate, status: 'changed' });
    scopePlans.push({ ...target, anchorEntryId });
  }

  const statuses = [...entryItems.map((item) => item.status), ...scopeItems.map((item) => item.status)];
  const changedCount = statuses.filter((status) => status === 'changed').length;
  const unchangedCount = statuses.filter((status) => status === 'unchanged').length;
  const unmatchedCount = statuses.filter((status) => status.startsWith('unmatched')).length;
  return {
    preview: readingDataPreviewSchema.parse({
      summary: {
        matchedCount: changedCount + unchangedCount,
        changedCount,
        unchangedCount,
        unmatchedCount,
      },
      entries: entryItems,
      scopePositions: scopeItems,
    }),
    entries: entryPlans,
    scopes: scopePlans,
  };
}

function loadEntryFacts(connection: Database, normalizeFeedUrl: (url: string) => string): LocalEntryFact[] {
  const rows = connection
    .query<EntryFactRow, []>(
      `SELECT
         entries.id,
         feeds.url AS feed_url,
         entries.source_key,
         states.entry_id AS state_entry_id,
         states.read_at_ms,
         states.starred_at_ms,
         states.saved_for_later_at_ms,
         states.archived_at_ms,
         positions.progress
       FROM entries
       INNER JOIN feeds ON feeds.id = entries.feed_id
       LEFT JOIN entry_reading_states AS states ON states.entry_id = entries.id
       LEFT JOIN entry_reading_positions AS positions ON positions.entry_id = entries.id
       ORDER BY entries.id`,
    )
    .all();
  return rows.map((row) => {
    if (row.state_entry_id === null) throw new Error(`Reading state missing for entry: ${row.id}`);
    return {
      id: row.id,
      entry: {
        identity: { feedUrl: normalizeFeedUrl(row.feed_url), sourceKey: row.source_key },
        state: {
          isRead: row.read_at_ms !== null,
          readAtMs: row.read_at_ms,
          isStarred: row.starred_at_ms !== null,
          starredAtMs: row.starred_at_ms,
          isSavedForLater: row.saved_for_later_at_ms !== null,
          savedForLaterAtMs: row.saved_for_later_at_ms,
          isArchived: row.archived_at_ms !== null,
          archivedAtMs: row.archived_at_ms,
        },
        articleProgress: row.progress,
      },
    };
  });
}

function resolveLocalScope(
  scope: ReadingDataScope,
  feedsByUrl: Map<string, FeedIdentityRow>,
  foldersByPath: Map<string, FolderIdentityRow>,
): LocalScopeTarget | null {
  if (scope.kind === 'feed') {
    const feed = feedsByUrl.get(scope.feedUrl);
    return feed === undefined
      ? null
      : { key: canonicalizeReadingScope({ kind: 'feed', feedId: feed.id }), kind: 'feed', refId: feed.id };
  }
  if (scope.kind === 'folder') {
    const folder = foldersByPath.get(JSON.stringify(scope.folderPath));
    return folder === undefined
      ? null
      : { key: canonicalizeReadingScope({ kind: 'folder', folderId: folder.id }), kind: 'folder', refId: folder.id };
  }
  return { key: canonicalizeReadingScope(scope), kind: scope.kind, refId: null };
}

function resolveAnchorEntryId(
  identity: ReadingDataEntryIdentity | null,
  entriesByIdentity: Map<string, LocalEntryFact>,
): string | null {
  if (identity === null) return null;
  return entriesByIdentity.get(canonicalizeReadingDataEntryIdentity(identity))?.id ?? null;
}

function sameEntryFacts(left: ReadingDataEntry, right: ReadingDataEntry): boolean {
  return (
    left.state.readAtMs === right.state.readAtMs &&
    left.state.starredAtMs === right.state.starredAtMs &&
    left.state.savedForLaterAtMs === right.state.savedForLaterAtMs &&
    left.state.archivedAtMs === right.state.archivedAtMs &&
    left.articleProgress === right.articleProgress
  );
}

function sameEntrySearchFacts(left: ReadingDataEntry, right: ReadingDataEntry): boolean {
  return (
    left.state.readAtMs === right.state.readAtMs &&
    left.state.starredAtMs === right.state.starredAtMs &&
    left.state.savedForLaterAtMs === right.state.savedForLaterAtMs &&
    left.state.archivedAtMs === right.state.archivedAtMs
  );
}

function restoreEntry(connection: Database, plan: EntryRestorePlan, restoredAtMs: number): void {
  const stateResult = connection
    .query(
      `UPDATE entry_reading_states
       SET read_at_ms = ?, starred_at_ms = ?, saved_for_later_at_ms = ?, archived_at_ms = ?
       WHERE entry_id = ?`,
    )
    .run(
      plan.value.state.readAtMs,
      plan.value.state.starredAtMs,
      plan.value.state.savedForLaterAtMs,
      plan.value.state.archivedAtMs,
      plan.entryId,
    );
  if (stateResult.changes !== 1) throw new Error(`Reading state disappeared during restore: ${plan.entryId}`);
  if (plan.value.articleProgress === null) {
    connection.query('DELETE FROM entry_reading_positions WHERE entry_id = ?').run(plan.entryId);
    return;
  }
  connection
    .query(
      `INSERT INTO entry_reading_positions (entry_id, progress, updated_at_ms)
       VALUES (?, ?, ?)
       ON CONFLICT(entry_id) DO UPDATE SET progress = excluded.progress, updated_at_ms = excluded.updated_at_ms`,
    )
    .run(plan.entryId, plan.value.articleProgress, restoredAtMs);
}

function restoreScopePosition(connection: Database, plan: ScopeRestorePlan, restoredAtMs: number): void {
  if (plan.anchorEntryId === null) {
    connection.query('DELETE FROM reading_scope_positions WHERE scope_key = ?').run(plan.key);
    return;
  }
  connection
    .query(
      `INSERT INTO reading_scope_positions
         (scope_key, scope_kind, scope_ref_id, anchor_entry_id, updated_at_ms)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(scope_key) DO UPDATE SET
         scope_kind = excluded.scope_kind,
         scope_ref_id = excluded.scope_ref_id,
         anchor_entry_id = excluded.anchor_entry_id,
         updated_at_ms = excluded.updated_at_ms`,
    )
    .run(plan.key, plan.kind, plan.refId, plan.anchorEntryId, restoredAtMs);
}

function assertStoredScopeTarget(row: ScopePositionRow, target: LocalScopeTarget): void {
  if (row.scope_kind !== target.kind || row.scope_ref_id !== target.refId) {
    throw new Error(`Reading scope position is inconsistent: ${row.scope_key}`);
  }
}

function assertStoredScopeKey(row: ScopePositionRow, expected: string): void {
  if (row.scope_key !== expected) throw new Error(`Reading scope position has a non-canonical key: ${row.scope_key}`);
}

function parseFolderPath(pathKey: string): string[] {
  let candidate: unknown;
  try {
    candidate = JSON.parse(pathKey);
  } catch (error) {
    throw new Error('Folder path key is not valid JSON', { cause: error });
  }
  const parsed = readingDataScopeSchema.safeParse({ kind: 'folder', folderPath: candidate });
  if (!parsed.success || parsed.data.kind !== 'folder') throw new Error('Folder path key is invalid');
  return parsed.data.folderPath;
}

function indexUnique<T>(items: readonly T[], keyFor: (item: T) => string, label: string): Map<string, T> {
  const result = new Map<string, T>();
  for (const item of items) {
    const key = keyFor(item);
    if (result.has(key)) throw new Error(`Duplicate ${label}: ${key}`);
    result.set(key, item);
  }
  return result;
}

function assertTimestamp(value: number, label: string): void {
  if (!Number.isInteger(value) || value < 0) throw new Error(`${label} must be a nonnegative integer`);
}

function fail(message: string): never {
  throw new Error(message);
}
