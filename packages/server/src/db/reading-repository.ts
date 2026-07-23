import { Database, type SQLQueryBindings } from 'bun:sqlite';

import {
  canonicalizeReadingScope,
  entryReadingStateSchema,
  entryReadingPositionSchema,
  readingAnchorWindowQuerySchema,
  readingBatchCommandRequestSchema,
  readingCountsSchema,
  readingEntriesQuerySchema,
  readingEntryCommandSchema,
  readingEntrySchema,
  readingScopeSchema,
  readingScopeCommandRequestSchema,
  readingScopePositionSchema,
  type EntryReadingPosition,
  type EntryReadingState,
  type ReadingAnchorWindow,
  type ReadingAnchorWindowQuery,
  type ReadingBatchCommandRequest,
  type ReadingBatchCommandResponse,
  type ReadingCounts,
  type ReadingEntriesQuery,
  type ReadingEntry,
  type ReadingEntryCommand,
  type ReadingScope,
  type ReadingScopeCommandScope,
  type ReadingScopeCommandPreviewResponse,
  type ReadingScopeCommandRequest,
  type ReadingScopeCommandResponse,
  type ReadingScopePosition,
  type ReadingScopeUnreadCountResponse,
} from '@agent-collab/contracts';
import { bumpAdvancedSearchFactRevision } from '../advanced-search/generation-state';

export type ReadingPage = {
  entries: ReadingEntry[];
  nextCursor: string | null;
};

export type ReadingCommandResult = {
  state: EntryReadingState;
  counts: ReadingCounts;
};

export type ReadingRepositoryErrorCode =
  | 'ENTRY_NOT_FOUND'
  | 'FEED_NOT_FOUND'
  | 'FOLDER_NOT_FOUND'
  | 'INVALID_READING_CURSOR'
  | 'READING_STATE_MISSING'
  | 'TAG_NOT_FOUND';

export class ReadingRepositoryError extends Error {
  constructor(
    readonly code: ReadingRepositoryErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'ReadingRepositoryError';
  }
}

export type ReadingRepository = {
  listEntries: (query: ReadingEntriesQuery) => ReadingPage;
  getCounts: () => ReadingCounts;
  setReadState: (entryId: string, command: ReadingEntryCommand['command'], atMs: number) => ReadingCommandResult;
  commandBatch: (request: ReadingBatchCommandRequest, atMs: number) => ReadingBatchCommandResponse['data'];
  getScopeUnreadCount: (scope: ReadingScopeCommandScope) => ReadingScopeUnreadCountResponse['data'];
  previewScopeCommand: (request: ReadingScopeCommandRequest) => ReadingScopeCommandPreviewResponse['data'];
  commandScope: (request: ReadingScopeCommandRequest, atMs: number) => ReadingScopeCommandResponse['data'];
  getEntryReadingPosition: (entryId: string) => EntryReadingPosition | null;
  saveEntryReadingPosition: (entryId: string, progress: number, atMs: number) => EntryReadingPosition;
  getReadingScopePosition: (scope: ReadingScope) => ReadingScopePosition | null;
  saveReadingScopePosition: (scope: ReadingScope, anchorEntryId: string, atMs: number) => ReadingScopePosition;
  getReadingAnchorWindow: (query: ReadingAnchorWindowQuery) => ReadingAnchorWindow;
};

export type ReadingRow = {
  id: string;
  feed_id: string;
  source_key: string;
  url: string | null;
  title: string;
  author: string | null;
  summary: string | null;
  content_html: string | null;
  content_text: string | null;
  published_at_ms: number | null;
  updated_at_ms: number | null;
  created_at_ms: number;
  state_entry_id: string;
  read_at_ms: number | null;
  starred_at_ms: number | null;
  saved_for_later_at_ms: number | null;
  archived_at_ms: number | null;
  sort_at_ms: number;
};

type StateRow = {
  entry_id: string;
  read_at_ms: number | null;
  starred_at_ms: number | null;
  saved_for_later_at_ms: number | null;
  archived_at_ms: number | null;
};
type MissingStateRow = { id: string };
type CountRow = { inbox: number; unread: number; favorite: number; later: number; archive: number };
type ScalarCountRow = { count: number };
type EntryCursor = { scope: ReadingScope; tagIds: string[]; sortAtMs: number; id: string };
type EntryPositionRow = { entry_id: string; progress: number; updated_at_ms: number };
type ScopePositionRow = {
  scope_key: string;
  scope_kind: ReadingScope['kind'];
  scope_ref_id: string | null;
  anchor_entry_id: string | null;
  updated_at_ms: number;
};

type ScopeBindings = {
  $feedId: string | null;
  $folderId: string | null;
};

const READING_SCOPE_CTE = `
  WITH RECURSIVE folder_scope(id) AS (
    SELECT id FROM folders WHERE id = $folderId
    UNION ALL
    SELECT folders.id
    FROM folders
    INNER JOIN folder_scope ON folders.parent_id = folder_scope.id
  )
`;

const READING_SCOPE_MEMBERSHIP_SQL = `
  ($feedId IS NULL OR entries.feed_id = $feedId)
  AND ($folderId IS NULL OR feeds.folder_id IN (SELECT id FROM folder_scope))
`;

type ReadingCommandMutation = {
  sql: string;
  parameters: (atMs: number, entryId: string) => SQLQueryBindings[];
};

const READING_COMMAND_MUTATIONS: Record<ReadingEntryCommand['command'], ReadingCommandMutation> = {
  'mark-read': {
    sql: 'UPDATE entry_reading_states SET read_at_ms = COALESCE(read_at_ms, ?) WHERE entry_id = ?',
    parameters: (atMs, entryId) => [atMs, entryId],
  },
  'mark-unread': {
    sql: 'UPDATE entry_reading_states SET read_at_ms = NULL WHERE entry_id = ?',
    parameters: (_atMs, entryId) => [entryId],
  },
  star: {
    sql: 'UPDATE entry_reading_states SET starred_at_ms = COALESCE(starred_at_ms, ?) WHERE entry_id = ?',
    parameters: (atMs, entryId) => [atMs, entryId],
  },
  unstar: {
    sql: 'UPDATE entry_reading_states SET starred_at_ms = NULL WHERE entry_id = ?',
    parameters: (_atMs, entryId) => [entryId],
  },
  'save-for-later': {
    sql: `UPDATE entry_reading_states
          SET saved_for_later_at_ms = COALESCE(saved_for_later_at_ms, ?)
          WHERE entry_id = ?`,
    parameters: (atMs, entryId) => [atMs, entryId],
  },
  'remove-from-later': {
    sql: 'UPDATE entry_reading_states SET saved_for_later_at_ms = NULL WHERE entry_id = ?',
    parameters: (_atMs, entryId) => [entryId],
  },
  archive: {
    sql: `UPDATE entry_reading_states
          SET archived_at_ms = COALESCE(archived_at_ms, ?),
              read_at_ms = COALESCE(read_at_ms, ?),
              saved_for_later_at_ms = NULL
          WHERE entry_id = ?`,
    parameters: (atMs, entryId) => [atMs, atMs, entryId],
  },
  unarchive: {
    sql: `UPDATE entry_reading_states
          SET archived_at_ms = NULL,
              read_at_ms = COALESCE(read_at_ms, ?),
              saved_for_later_at_ms = NULL
          WHERE entry_id = ?`,
    parameters: (atMs, entryId) => [atMs, entryId],
  },
};

export function createReadingRepository(connection: Database): ReadingRepository {
  const commandTransaction = connection.transaction(
    (entryId: string, command: ReadingEntryCommand['command'], atMs: number): ReadingCommandResult => {
      readingEntryCommandSchema.parse({ command });
      if (entryId.length === 0) throw new Error('Entry id is required');
      if (!Number.isInteger(atMs) || atMs < 0) throw new Error(`Reading command timestamp is invalid: ${atMs}`);

      const existingEntry = connection
        .query<{ id: string }, string>('SELECT id FROM entries WHERE id = ?')
        .get(entryId);
      if (existingEntry === null) {
        throw new ReadingRepositoryError('ENTRY_NOT_FOUND', `Entry not found: ${entryId}`);
      }
      const before = requireState(connection, entryId);

      applyReadingCommandMutation(connection, entryId, command, atMs);
      const state = requireState(connection, entryId);
      if (!isSameReadingState(before, state)) bumpAdvancedSearchFactRevision(connection, atMs);
      return { state, counts: getCounts(connection) };
    },
  );
  const batchCommandTransaction = connection.transaction(
    (request: ReadingBatchCommandRequest, atMs: number): ReadingBatchCommandResponse['data'] => {
      const parsed = readingBatchCommandRequestSchema.parse(request);
      assertReadingCommandTimestamp(atMs);
      const before = parsed.entryIds.map((entryId) => {
        const existingEntry = connection
          .query<{ id: string }, string>('SELECT id FROM entries WHERE id = ?')
          .get(entryId);
        if (existingEntry === null) {
          throw new ReadingRepositoryError('ENTRY_NOT_FOUND', `Entry not found: ${entryId}`);
        }
        return requireState(connection, entryId);
      });

      const items = parsed.entryIds.map((entryId) => {
        applyReadingCommandMutation(connection, entryId, parsed.command, atMs);
        return requireState(connection, entryId);
      });
      const affectedCount = items.reduce(
        (count, state, index) => count + (isSameReadingState(before[index], state) ? 0 : 1),
        0,
      );
      if (affectedCount > 0) bumpAdvancedSearchFactRevision(connection, atMs);
      return { items, affectedCount, counts: getCounts(connection) };
    },
  );
  const scopeCommandTransaction = connection.transaction(
    (request: ReadingScopeCommandRequest, atMs: number): ReadingScopeCommandResponse['data'] => {
      const parsed = readingScopeCommandRequestSchema.parse(request);
      assertReadingCommandTimestamp(atMs);
      const bindings = resolveScopeBindings(connection, parsed.scope);
      assertReadingStateIntegrity(connection, bindings);

      const result = connection
        .query<unknown, ScopeBindings & { $atMs: number }>(
          `
          ${READING_SCOPE_CTE}
          UPDATE entry_reading_states
          SET read_at_ms = COALESCE(read_at_ms, $atMs)
          WHERE read_at_ms IS NULL
            AND entry_reading_states.archived_at_ms IS NULL
            AND EXISTS (
              SELECT 1
              FROM entries
              INNER JOIN feeds ON feeds.id = entries.feed_id
              WHERE entries.id = entry_reading_states.entry_id
                AND ${READING_SCOPE_MEMBERSHIP_SQL}
            )
        `,
        )
        .run({ ...bindings, $atMs: atMs });

      if (result.changes > 0) bumpAdvancedSearchFactRevision(connection, atMs);
      return { affectedCount: result.changes, counts: getCounts(connection) };
    },
  );

  return {
    listEntries: (query) => listEntries(connection, query),
    getCounts: () => getCounts(connection),
    setReadState: (entryId, command, atMs) => commandTransaction(entryId, command, atMs),
    commandBatch: (request, atMs) => batchCommandTransaction(request, atMs),
    getScopeUnreadCount: (scope) => getScopeUnreadCount(connection, scope),
    previewScopeCommand: (request) => {
      const parsed = readingScopeCommandRequestSchema.parse(request);
      const { unreadCount } = getScopeUnreadCount(connection, parsed.scope);
      return { candidateCount: unreadCount };
    },
    commandScope: (request, atMs) => scopeCommandTransaction(request, atMs),
    getEntryReadingPosition: (entryId) => getEntryReadingPosition(connection, entryId),
    saveEntryReadingPosition: (entryId, progress, atMs) =>
      saveEntryReadingPosition(connection, entryId, progress, atMs),
    getReadingScopePosition: (scope) => getReadingScopePosition(connection, scope),
    saveReadingScopePosition: (scope, anchorEntryId, atMs) =>
      saveReadingScopePosition(connection, scope, anchorEntryId, atMs),
    getReadingAnchorWindow: (query) => getReadingAnchorWindow(connection, query),
  };
}

function getEntryReadingPosition(connection: Database, entryId: string): EntryReadingPosition | null {
  requireEntry(connection, entryId);
  const row = connection
    .query<EntryPositionRow, string>(
      'SELECT entry_id, progress, updated_at_ms FROM entry_reading_positions WHERE entry_id = ?',
    )
    .get(entryId);
  return row === null
    ? null
    : entryReadingPositionSchema.parse({
        entryId: row.entry_id,
        progress: row.progress,
        updatedAtMs: row.updated_at_ms,
      });
}

function saveEntryReadingPosition(
  connection: Database,
  entryId: string,
  progress: number,
  atMs: number,
): EntryReadingPosition {
  requireEntry(connection, entryId);
  const parsed = entryReadingPositionSchema.parse({ entryId, progress, updatedAtMs: atMs });
  connection
    .query(
      `INSERT INTO entry_reading_positions (entry_id, progress, updated_at_ms)
       VALUES (?, ?, ?)
       ON CONFLICT(entry_id) DO UPDATE SET
         progress = excluded.progress,
         updated_at_ms = excluded.updated_at_ms
       WHERE entry_reading_positions.progress IS NOT excluded.progress`,
    )
    .run(parsed.entryId, parsed.progress, parsed.updatedAtMs);
  const saved = getEntryReadingPosition(connection, entryId);
  if (saved === null) throw new Error(`Entry reading position was not saved: ${entryId}`);
  return saved;
}

function getReadingScopePosition(connection: Database, scope: ReadingScope): ReadingScopePosition | null {
  const parsedScope = readingScopeSchema.parse(scope);
  requireReadingScope(connection, parsedScope);
  const scopeKey = canonicalizeReadingScope(parsedScope);
  const row = connection
    .query<ScopePositionRow, string>(
      `SELECT scope_key, scope_kind, scope_ref_id, anchor_entry_id, updated_at_ms
       FROM reading_scope_positions WHERE scope_key = ?`,
    )
    .get(scopeKey);
  if (row === null || row.anchor_entry_id === null) return null;
  assertStoredScope(row, parsedScope, scopeKey);
  return readingScopePositionSchema.parse({
    scope: parsedScope,
    anchorEntryId: row.anchor_entry_id,
    updatedAtMs: row.updated_at_ms,
  });
}

function saveReadingScopePosition(
  connection: Database,
  scope: ReadingScope,
  anchorEntryId: string,
  atMs: number,
): ReadingScopePosition {
  const parsed = readingScopePositionSchema.parse({ scope, anchorEntryId, updatedAtMs: atMs });
  requireReadingScope(connection, parsed.scope);
  requireEntry(connection, parsed.anchorEntryId);
  const scopeKey = canonicalizeReadingScope(parsed.scope);
  const scopeRefId = scopeReferenceId(parsed.scope);
  connection
    .query(
      `INSERT INTO reading_scope_positions (
         scope_key, scope_kind, scope_ref_id, anchor_entry_id, updated_at_ms
       ) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(scope_key) DO UPDATE SET
         scope_kind = excluded.scope_kind,
         scope_ref_id = excluded.scope_ref_id,
         anchor_entry_id = excluded.anchor_entry_id,
         updated_at_ms = excluded.updated_at_ms
       WHERE reading_scope_positions.scope_kind IS NOT excluded.scope_kind
          OR reading_scope_positions.scope_ref_id IS NOT excluded.scope_ref_id
          OR reading_scope_positions.anchor_entry_id IS NOT excluded.anchor_entry_id`,
    )
    .run(scopeKey, parsed.scope.kind, scopeRefId, parsed.anchorEntryId, parsed.updatedAtMs);
  const saved = getReadingScopePosition(connection, parsed.scope);
  if (saved === null) throw new Error(`Reading scope position was not saved: ${scopeKey}`);
  return saved;
}

function getReadingAnchorWindow(connection: Database, query: ReadingAnchorWindowQuery): ReadingAnchorWindow {
  const parsed = readingAnchorWindowQuerySchema.parse(query);
  const bindings = resolveScopeBindings(connection, parsed.scope);
  requireReadingScope(connection, parsed.scope);
  requireEntry(connection, parsed.anchorEntryId);
  assertReadingStateIntegrity(connection, bindings);
  const view = readingView(parsed.scope);
  const anchor = connection
    .query<{ sort_at_ms: number }, ScopeBindings & { $anchorEntryId: string }>(
      `
      ${READING_SCOPE_CTE}
      SELECT ${view.sortColumn} AS sort_at_ms
      FROM entries
      INNER JOIN feeds ON feeds.id = entries.feed_id
      INNER JOIN entry_reading_states ON entry_reading_states.entry_id = entries.id
      WHERE entries.id = $anchorEntryId
        AND ${READING_SCOPE_MEMBERSHIP_SQL}
        AND ${view.filterSql}
      `,
    )
    .get({ ...bindings, $anchorEntryId: parsed.anchorEntryId });
  if (anchor === null) return { status: 'unavailable', anchorEntryId: parsed.anchorEntryId };

  const rows = connection
    .query<ReadingRow, ScopeBindings & { $anchorSortAtMs: number; $anchorEntryId: string; $limit: number }>(
      `
      ${READING_SCOPE_CTE}
      SELECT
        entries.*,
        entry_reading_states.entry_id AS state_entry_id,
        entry_reading_states.read_at_ms,
        entry_reading_states.starred_at_ms,
        entry_reading_states.saved_for_later_at_ms,
        entry_reading_states.archived_at_ms,
        ${view.sortColumn} AS sort_at_ms
      FROM entries
      INNER JOIN feeds ON feeds.id = entries.feed_id
      INNER JOIN entry_reading_states ON entry_reading_states.entry_id = entries.id
      WHERE ${READING_SCOPE_MEMBERSHIP_SQL}
        AND ${view.filterSql}
        AND (
          ${view.sortColumn} < $anchorSortAtMs
          OR (${view.sortColumn} = $anchorSortAtMs AND entries.id <= $anchorEntryId)
        )
      ORDER BY ${view.sortColumn} DESC, entries.id DESC
      LIMIT $limit
      `,
    )
    .all({
      ...bindings,
      $anchorSortAtMs: anchor.sort_at_ms,
      $anchorEntryId: parsed.anchorEntryId,
      $limit: parsed.limit + 1,
    });
  const pageRows = rows.slice(0, parsed.limit);
  const lastRow = pageRows.at(-1);
  const newer = connection
    .query<{ found: number }, ScopeBindings & { $anchorSortAtMs: number; $anchorEntryId: string }>(
      `
      ${READING_SCOPE_CTE}
      SELECT EXISTS (
        SELECT 1
        FROM entries
        INNER JOIN feeds ON feeds.id = entries.feed_id
        INNER JOIN entry_reading_states ON entry_reading_states.entry_id = entries.id
        WHERE ${READING_SCOPE_MEMBERSHIP_SQL}
          AND ${view.filterSql}
          AND (
            ${view.sortColumn} > $anchorSortAtMs
            OR (${view.sortColumn} = $anchorSortAtMs AND entries.id > $anchorEntryId)
          )
      ) AS found
      `,
    )
    .get({ ...bindings, $anchorSortAtMs: anchor.sort_at_ms, $anchorEntryId: parsed.anchorEntryId });

  return {
    status: 'available',
    anchorEntryId: parsed.anchorEntryId,
    entries: pageRows.map(mapReadingRow),
    nextCursor:
      rows.length > parsed.limit && lastRow !== undefined
        ? encodeCursor({ scope: parsed.scope, tagIds: [], sortAtMs: lastRow.sort_at_ms, id: lastRow.id })
        : null,
    hasNewerEntries: newer?.found === 1,
  };
}

function requireEntry(connection: Database, entryId: string): void {
  if (entryId.length === 0) throw new Error('Entry id is required');
  const entry = connection.query<{ id: string }, string>('SELECT id FROM entries WHERE id = ?').get(entryId);
  if (entry === null) throw new ReadingRepositoryError('ENTRY_NOT_FOUND', `Entry not found: ${entryId}`);
}

function requireReadingScope(connection: Database, scope: ReadingScope): void {
  if (scope.kind === 'feed') {
    const feed = connection.query<{ id: string }, string>('SELECT id FROM feeds WHERE id = ?').get(scope.feedId);
    if (feed === null) throw new ReadingRepositoryError('FEED_NOT_FOUND', `Feed not found: ${scope.feedId}`);
  }
  if (scope.kind === 'folder') {
    const folder = connection.query<{ id: string }, string>('SELECT id FROM folders WHERE id = ?').get(scope.folderId);
    if (folder === null) throw new ReadingRepositoryError('FOLDER_NOT_FOUND', `Folder not found: ${scope.folderId}`);
  }
}

function scopeReferenceId(scope: ReadingScope): string | null {
  if (scope.kind === 'feed') return scope.feedId;
  if (scope.kind === 'folder') return scope.folderId;
  return null;
}

function assertStoredScope(row: ScopePositionRow, scope: ReadingScope, scopeKey: string): void {
  if (row.scope_key !== scopeKey || row.scope_kind !== scope.kind || row.scope_ref_id !== scopeReferenceId(scope)) {
    throw new Error(`Reading scope position is inconsistent: ${scopeKey}`);
  }
}

function applyReadingCommandMutation(
  connection: Database,
  entryId: string,
  command: ReadingEntryCommand['command'],
  atMs: number,
): void {
  const mutation = READING_COMMAND_MUTATIONS[command];
  connection.run(mutation.sql, mutation.parameters(atMs, entryId));
}

function isSameReadingState(left: EntryReadingState | undefined, right: EntryReadingState): boolean {
  return (
    left !== undefined &&
    left.readAtMs === right.readAtMs &&
    left.starredAtMs === right.starredAtMs &&
    left.savedForLaterAtMs === right.savedForLaterAtMs &&
    left.archivedAtMs === right.archivedAtMs
  );
}

function listEntries(connection: Database, query: ReadingEntriesQuery): ReadingPage {
  const parsed = readingEntriesQuerySchema.parse(query);
  const bindings = resolveScopeBindings(connection, parsed.scope);
  const tagIds = parsed.tagIds ?? [];
  requireReadingTags(connection, tagIds);
  assertReadingStateIntegrity(connection, bindings);
  const cursor = parsed.cursor === undefined ? undefined : decodeCursor(parsed.cursor);
  if (
    cursor !== undefined &&
    (!isSameReadingScope(cursor.scope, parsed.scope) || !isSameTagIdSet(cursor.tagIds, tagIds))
  ) {
    throw new ReadingRepositoryError('INVALID_READING_CURSOR', 'Invalid reading cursor');
  }
  const view = readingView(parsed.scope);
  const tagFilter = createTagFilter(tagIds);
  const rows = connection
    .query<ReadingRow, Record<string, string | number | null>>(
      `
      ${READING_SCOPE_CTE}
      SELECT
        entries.*,
        entry_reading_states.entry_id AS state_entry_id,
        entry_reading_states.read_at_ms,
        entry_reading_states.starred_at_ms,
        entry_reading_states.saved_for_later_at_ms,
        entry_reading_states.archived_at_ms,
        ${view.sortColumn} AS sort_at_ms
      FROM entries
      INNER JOIN feeds ON feeds.id = entries.feed_id
      INNER JOIN entry_reading_states ON entry_reading_states.entry_id = entries.id
      WHERE ${READING_SCOPE_MEMBERSHIP_SQL}
        AND ${view.filterSql}
        AND ${tagFilter.sql}
        AND (
          $cursorSortAtMs IS NULL
          OR ${view.sortColumn} < $cursorSortAtMs
          OR (${view.sortColumn} = $cursorSortAtMs AND entries.id < $cursorId)
        )
      ORDER BY ${view.sortColumn} DESC, entries.id DESC
      LIMIT $limit
    `,
    )
    .all({
      ...bindings,
      ...tagFilter.bindings,
      $cursorSortAtMs: cursor?.sortAtMs ?? null,
      $cursorId: cursor?.id ?? null,
      $limit: parsed.limit + 1,
    });
  const pageRows = rows.slice(0, parsed.limit);
  const lastRow = pageRows.at(-1);

  return {
    entries: pageRows.map(mapReadingRow),
    nextCursor:
      rows.length > parsed.limit && lastRow !== undefined
        ? encodeCursor({ scope: parsed.scope, tagIds, sortAtMs: lastRow.sort_at_ms, id: lastRow.id })
        : null,
  };
}

function getCounts(connection: Database): ReadingCounts {
  const bindings = resolveScopeBindings(connection, { kind: 'inbox' });
  assertReadingStateIntegrity(connection, bindings);
  const row = connection
    .query<CountRow, []>(
      `
      SELECT
        SUM(CASE WHEN entry_reading_states.archived_at_ms IS NULL THEN 1 ELSE 0 END) AS inbox,
        SUM(CASE
          WHEN entry_reading_states.archived_at_ms IS NULL AND entry_reading_states.read_at_ms IS NULL THEN 1
          ELSE 0
        END) AS unread,
        SUM(CASE WHEN entry_reading_states.starred_at_ms IS NOT NULL THEN 1 ELSE 0 END) AS favorite,
        SUM(CASE
          WHEN entry_reading_states.archived_at_ms IS NULL
            AND entry_reading_states.saved_for_later_at_ms IS NOT NULL THEN 1
          ELSE 0
        END) AS later,
        SUM(CASE WHEN entry_reading_states.archived_at_ms IS NOT NULL THEN 1 ELSE 0 END) AS archive
      FROM entries
      INNER JOIN entry_reading_states ON entry_reading_states.entry_id = entries.id
    `,
    )
    .get();
  if (row === null) throw new Error('Reading counts query returned no row');
  return readingCountsSchema.parse({
    inbox: row.inbox ?? 0,
    unread: row.unread ?? 0,
    favorite: row.favorite ?? 0,
    later: row.later ?? 0,
    archive: row.archive ?? 0,
  });
}

function getScopeUnreadCount(
  connection: Database,
  scope: ReadingScopeCommandScope,
): ReadingScopeUnreadCountResponse['data'] {
  const bindings = resolveScopeBindings(connection, scope);
  assertReadingStateIntegrity(connection, bindings);
  const row = connection
    .query<ScalarCountRow, ScopeBindings>(
      `
      ${READING_SCOPE_CTE}
      SELECT COUNT(*) AS count
      FROM entries
      INNER JOIN feeds ON feeds.id = entries.feed_id
      INNER JOIN entry_reading_states ON entry_reading_states.entry_id = entries.id
      WHERE ${READING_SCOPE_MEMBERSHIP_SQL}
        AND entry_reading_states.read_at_ms IS NULL
        AND entry_reading_states.archived_at_ms IS NULL
    `,
    )
    .get(bindings);
  if (row === null) throw new Error('Reading scope unread count query returned no row');
  return { unreadCount: row.count };
}

function resolveScopeBindings(connection: Database, scope: ReadingScope): ScopeBindings {
  const feedId = scope.kind === 'feed' ? scope.feedId : null;
  const folderId = scope.kind === 'folder' ? scope.folderId : null;
  if (folderId !== null) {
    const folder = connection.query<{ id: string }, [string]>('SELECT id FROM folders WHERE id = ?').get(folderId);
    if (folder === null) {
      throw new ReadingRepositoryError('FOLDER_NOT_FOUND', `Folder not found: ${folderId}`);
    }
  }
  return { $feedId: feedId, $folderId: folderId };
}

function assertReadingStateIntegrity(connection: Database, bindings: ScopeBindings): void {
  const missing = connection
    .query<MissingStateRow, ScopeBindings>(
      `
      ${READING_SCOPE_CTE}
      SELECT entries.id
      FROM entries
      INNER JOIN feeds ON feeds.id = entries.feed_id
      LEFT JOIN entry_reading_states ON entry_reading_states.entry_id = entries.id
      WHERE entry_reading_states.entry_id IS NULL
        AND ${READING_SCOPE_MEMBERSHIP_SQL}
      ORDER BY entries.created_at_ms DESC, entries.id DESC
      LIMIT 1
    `,
    )
    .get(bindings);
  if (missing !== null) {
    throw new ReadingRepositoryError('READING_STATE_MISSING', `Reading state missing for entry: ${missing.id}`);
  }
}

function assertReadingCommandTimestamp(atMs: number): void {
  if (!Number.isInteger(atMs) || atMs < 0) {
    throw new Error(`Reading command timestamp is invalid: ${atMs}`);
  }
}

function requireState(connection: Database, entryId: string): EntryReadingState {
  const row = connection
    .query<StateRow, string>(
      `SELECT entry_id, read_at_ms, starred_at_ms, saved_for_later_at_ms, archived_at_ms
       FROM entry_reading_states WHERE entry_id = ?`,
    )
    .get(entryId);
  if (row === null) {
    throw new ReadingRepositoryError('READING_STATE_MISSING', `Reading state missing for entry: ${entryId}`);
  }
  return entryReadingStateSchema.parse({
    entryId: row.entry_id,
    isRead: row.read_at_ms !== null,
    readAtMs: row.read_at_ms,
    isStarred: row.starred_at_ms !== null,
    starredAtMs: row.starred_at_ms,
    isSavedForLater: row.saved_for_later_at_ms !== null,
    savedForLaterAtMs: row.saved_for_later_at_ms,
    isArchived: row.archived_at_ms !== null,
    archivedAtMs: row.archived_at_ms,
  });
}

export function mapReadingRow(row: ReadingRow): ReadingEntry {
  return readingEntrySchema.parse({
    entry: {
      id: row.id,
      feedId: row.feed_id,
      sourceKey: row.source_key,
      url: row.url,
      title: row.title,
      author: row.author,
      summary: row.summary,
      contentHtml: row.content_html,
      contentText: row.content_text,
      publishedAtMs: row.published_at_ms,
      updatedAtMs: row.updated_at_ms,
      createdAtMs: row.created_at_ms,
    },
    state: {
      entryId: row.state_entry_id,
      isRead: row.read_at_ms !== null,
      readAtMs: row.read_at_ms,
      isStarred: row.starred_at_ms !== null,
      starredAtMs: row.starred_at_ms,
      isSavedForLater: row.saved_for_later_at_ms !== null,
      savedForLaterAtMs: row.saved_for_later_at_ms,
      isArchived: row.archived_at_ms !== null,
      archivedAtMs: row.archived_at_ms,
    },
  });
}

function encodeCursor(cursor: EntryCursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString('base64url');
}

function decodeCursor(value: string): EntryCursor {
  let candidate: unknown;
  try {
    candidate = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
  } catch (error) {
    throw new ReadingRepositoryError('INVALID_READING_CURSOR', 'Invalid reading cursor', { cause: error });
  }
  if (
    typeof candidate !== 'object' ||
    candidate === null ||
    !('scope' in candidate) ||
    !('tagIds' in candidate) ||
    !('sortAtMs' in candidate) ||
    !Number.isInteger(candidate.sortAtMs) ||
    (candidate.sortAtMs as number) < 0 ||
    !('id' in candidate) ||
    typeof candidate.id !== 'string' ||
    candidate.id.length === 0
  ) {
    throw new ReadingRepositoryError('INVALID_READING_CURSOR', 'Invalid reading cursor');
  }
  const scope = readingScopeSchema.safeParse(candidate.scope);
  if (!scope.success) throw new ReadingRepositoryError('INVALID_READING_CURSOR', 'Invalid reading cursor');
  if (!isCanonicalTagIds(candidate.tagIds)) {
    throw new ReadingRepositoryError('INVALID_READING_CURSOR', 'Invalid reading cursor');
  }
  return {
    scope: scope.data,
    tagIds: candidate.tagIds,
    sortAtMs: candidate.sortAtMs as number,
    id: candidate.id,
  };
}

function requireReadingTags(connection: Database, tagIds: readonly string[]): void {
  for (const tagId of tagIds) {
    const tag = connection.query<{ id: string }, [string]>('SELECT id FROM tags WHERE id = ?').get(tagId);
    if (tag === null) {
      throw new ReadingRepositoryError('TAG_NOT_FOUND', `Tag not found: ${tagId}`);
    }
  }
}

function createTagFilter(tagIds: readonly string[]): {
  sql: string;
  bindings: Record<string, string | number>;
} {
  if (tagIds.length === 0) return { sql: '1 = 1', bindings: {} };
  const bindings: Record<string, string | number> = { $tagCount: tagIds.length };
  const placeholders = tagIds.map((tagId, index) => {
    const key = `$tagId${index}`;
    bindings[key] = tagId;
    return key;
  });
  return {
    sql: `(
      SELECT COUNT(*)
      FROM entry_tag_assignments AS filtered_tags
      WHERE filtered_tags.entry_id = entries.id
        AND filtered_tags.tag_id IN (${placeholders.join(', ')})
    ) = $tagCount`,
    bindings,
  };
}

function isCanonicalTagIds(value: unknown): value is string[] {
  if (!Array.isArray(value) || !value.every((tagId) => typeof tagId === 'string' && tagId.length > 0)) {
    return false;
  }
  for (let index = 1; index < value.length; index += 1) {
    if (value[index - 1]! >= value[index]!) return false;
  }
  return true;
}

function isSameTagIdSet(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((tagId, index) => tagId === right[index]);
}

function readingView(scope: ReadingScope): { filterSql: string; sortColumn: string } {
  switch (scope.kind) {
    case 'favorite':
      return {
        filterSql: 'entry_reading_states.starred_at_ms IS NOT NULL',
        sortColumn: 'entry_reading_states.starred_at_ms',
      };
    case 'later':
      return {
        filterSql:
          'entry_reading_states.saved_for_later_at_ms IS NOT NULL AND entry_reading_states.archived_at_ms IS NULL',
        sortColumn: 'entry_reading_states.saved_for_later_at_ms',
      };
    case 'archive':
      return {
        filterSql: 'entry_reading_states.archived_at_ms IS NOT NULL',
        sortColumn: 'entry_reading_states.archived_at_ms',
      };
    case 'unread':
      return {
        filterSql: 'entry_reading_states.read_at_ms IS NULL AND entry_reading_states.archived_at_ms IS NULL',
        sortColumn: 'entries.created_at_ms',
      };
    case 'inbox':
    case 'feed':
    case 'folder':
      return {
        filterSql: 'entry_reading_states.archived_at_ms IS NULL',
        sortColumn: 'entries.created_at_ms',
      };
  }
}

function isSameReadingScope(left: ReadingScope, right: ReadingScope): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === 'feed' && right.kind === 'feed') return left.feedId === right.feedId;
  if (left.kind === 'folder' && right.kind === 'folder') return left.folderId === right.folderId;
  return true;
}
