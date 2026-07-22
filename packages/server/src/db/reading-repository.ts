import { Database, type SQLQueryBindings } from 'bun:sqlite';

import {
  entryReadingStateSchema,
  readingBatchCommandRequestSchema,
  readingCountsSchema,
  readingEntriesQuerySchema,
  readingEntryCommandSchema,
  readingEntrySchema,
  readingScopeSchema,
  readingScopeCommandRequestSchema,
  type EntryReadingState,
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
  type ReadingScopeUnreadCountResponse,
} from '@agent-collab/contracts';

export type ReadingPage = {
  entries: ReadingEntry[];
  nextCursor: string | null;
};

export type ReadingCommandResult = {
  state: EntryReadingState;
  counts: ReadingCounts;
};

export type ReadingRepositoryErrorCode =
  'ENTRY_NOT_FOUND' | 'FOLDER_NOT_FOUND' | 'INVALID_READING_CURSOR' | 'READING_STATE_MISSING';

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
};

type ReadingRow = {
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
type EntryCursor = { scope: ReadingScope; sortAtMs: number; id: string };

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
    sql: 'UPDATE entry_reading_states SET archived_at_ms = NULL WHERE entry_id = ?',
    parameters: (_atMs, entryId) => [entryId],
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
      requireState(connection, entryId);

      applyReadingCommandMutation(connection, entryId, command, atMs);

      return { state: requireState(connection, entryId), counts: getCounts(connection) };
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
  };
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
  assertReadingStateIntegrity(connection, bindings);
  const cursor = parsed.cursor === undefined ? undefined : decodeCursor(parsed.cursor);
  if (cursor !== undefined && !isSameReadingScope(cursor.scope, parsed.scope)) {
    throw new ReadingRepositoryError('INVALID_READING_CURSOR', 'Invalid reading cursor');
  }
  const view = readingView(parsed.scope);
  const rows = connection
    .query<ReadingRow, ReadingPageBindings>(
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
        ? encodeCursor({ scope: parsed.scope, sortAtMs: lastRow.sort_at_ms, id: lastRow.id })
        : null,
  };
}

type ReadingPageBindings = {
  $feedId: string | null;
  $folderId: string | null;
  $cursorSortAtMs: number | null;
  $cursorId: string | null;
  $limit: number;
};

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

function mapReadingRow(row: ReadingRow): ReadingEntry {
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
  return { scope: scope.data, sortAtMs: candidate.sortAtMs as number, id: candidate.id };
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
