import { Database } from 'bun:sqlite';

import {
  entryReadingStateSchema,
  readingCountsSchema,
  readingEntriesQuerySchema,
  readingEntryCommandSchema,
  readingEntrySchema,
  readingScopeCommandRequestSchema,
  type EntryReadingState,
  type ReadingCounts,
  type ReadingEntriesQuery,
  type ReadingEntry,
  type ReadingEntryCommand,
  type ReadingScope,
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
  getScopeUnreadCount: (scope: ReadingScope) => ReadingScopeUnreadCountResponse['data'];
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
};

type StateRow = { entry_id: string; read_at_ms: number | null };
type MissingStateRow = { id: string };
type CountRow = { inbox: number; unread: number };
type ScalarCountRow = { count: number };
type EntryCursor = { createdAtMs: number; id: string };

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

export function createReadingRepository(connection: Database): ReadingRepository {
  const hasArchivedState = hasTableColumn(connection, 'entry_reading_states', 'archived_at_ms');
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

      if (command === 'mark-read') {
        connection
          .query('UPDATE entry_reading_states SET read_at_ms = COALESCE(read_at_ms, ?) WHERE entry_id = ?')
          .run(atMs, entryId);
      } else {
        connection.query('UPDATE entry_reading_states SET read_at_ms = NULL WHERE entry_id = ?').run(entryId);
      }

      return { state: requireState(connection, entryId), counts: getCounts(connection) };
    },
  );
  const scopeCommandTransaction = connection.transaction(
    (request: ReadingScopeCommandRequest, atMs: number): ReadingScopeCommandResponse['data'] => {
      const parsed = readingScopeCommandRequestSchema.parse(request);
      assertReadingCommandTimestamp(atMs);
      const bindings = resolveScopeBindings(connection, parsed.scope);
      assertReadingStateIntegrity(connection, bindings);

      const archivedPredicate = hasArchivedState ? 'AND entry_reading_states.archived_at_ms IS NULL' : '';
      const result = connection
        .query<unknown, ScopeBindings & { $atMs: number }>(
          `
          ${READING_SCOPE_CTE}
          UPDATE entry_reading_states
          SET read_at_ms = COALESCE(read_at_ms, $atMs)
          WHERE read_at_ms IS NULL
            ${archivedPredicate}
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

      return { affectedCount: result.changes, counts: getCounts(connection, hasArchivedState) };
    },
  );

  return {
    listEntries: (query) => listEntries(connection, query, hasArchivedState),
    getCounts: () => getCounts(connection, hasArchivedState),
    setReadState: (entryId, command, atMs) => commandTransaction(entryId, command, atMs),
    getScopeUnreadCount: (scope) => getScopeUnreadCount(connection, scope, hasArchivedState),
    previewScopeCommand: (request) => {
      const parsed = readingScopeCommandRequestSchema.parse(request);
      const { unreadCount } = getScopeUnreadCount(connection, parsed.scope, hasArchivedState);
      return { candidateCount: unreadCount };
    },
    commandScope: (request, atMs) => scopeCommandTransaction(request, atMs),
  };
}

function listEntries(connection: Database, query: ReadingEntriesQuery, hasArchivedState: boolean): ReadingPage {
  const parsed = readingEntriesQuerySchema.parse(query);
  const bindings = resolveScopeBindings(connection, parsed.scope);
  assertReadingStateIntegrity(connection, bindings);
  const cursor = parsed.cursor === undefined ? undefined : decodeCursor(parsed.cursor);
  const unreadOnly = parsed.scope.kind === 'unread' ? 1 : 0;
  const archivedPredicate = hasArchivedState ? 'AND entry_reading_states.archived_at_ms IS NULL' : '';
  const rows = connection
    .query<ReadingRow, ReadingPageBindings>(
      `
      ${READING_SCOPE_CTE}
      SELECT
        entries.*,
        entry_reading_states.entry_id AS state_entry_id,
        entry_reading_states.read_at_ms
      FROM entries
      INNER JOIN feeds ON feeds.id = entries.feed_id
      INNER JOIN entry_reading_states ON entry_reading_states.entry_id = entries.id
      WHERE ${READING_SCOPE_MEMBERSHIP_SQL}
        AND ($unreadOnly = 0 OR entry_reading_states.read_at_ms IS NULL)
        ${archivedPredicate}
        AND (
          $cursorCreatedAtMs IS NULL
          OR entries.created_at_ms < $cursorCreatedAtMs
          OR (entries.created_at_ms = $cursorCreatedAtMs AND entries.id < $cursorId)
        )
      ORDER BY entries.created_at_ms DESC, entries.id DESC
      LIMIT $limit
    `,
    )
    .all({
      ...bindings,
      $unreadOnly: unreadOnly,
      $cursorCreatedAtMs: cursor?.createdAtMs ?? null,
      $cursorId: cursor?.id ?? null,
      $limit: parsed.limit + 1,
    });
  const pageRows = rows.slice(0, parsed.limit);
  const lastRow = pageRows.at(-1);

  return {
    entries: pageRows.map(mapReadingRow),
    nextCursor:
      rows.length > parsed.limit && lastRow !== undefined
        ? encodeCursor({ createdAtMs: lastRow.created_at_ms, id: lastRow.id })
        : null,
  };
}

type ReadingPageBindings = {
  $feedId: string | null;
  $folderId: string | null;
  $unreadOnly: number;
  $cursorCreatedAtMs: number | null;
  $cursorId: string | null;
  $limit: number;
};

function getCounts(
  connection: Database,
  hasArchivedState = hasTableColumn(connection, 'entry_reading_states', 'archived_at_ms'),
): ReadingCounts {
  const bindings = resolveScopeBindings(connection, { kind: 'inbox' });
  assertReadingStateIntegrity(connection, bindings);
  const archivedPredicate = hasArchivedState ? 'WHERE entry_reading_states.archived_at_ms IS NULL' : '';
  const row = connection
    .query<CountRow, []>(
      `
      SELECT
        COUNT(*) AS inbox,
        SUM(CASE WHEN entry_reading_states.read_at_ms IS NULL THEN 1 ELSE 0 END) AS unread
      FROM entries
      INNER JOIN entry_reading_states ON entry_reading_states.entry_id = entries.id
      ${archivedPredicate}
    `,
    )
    .get();
  if (row === null) throw new Error('Reading counts query returned no row');
  return readingCountsSchema.parse({ inbox: row.inbox, unread: row.unread ?? 0 });
}

function getScopeUnreadCount(
  connection: Database,
  scope: ReadingScope,
  hasArchivedState: boolean,
): ReadingScopeUnreadCountResponse['data'] {
  const bindings = resolveScopeBindings(connection, scope);
  assertReadingStateIntegrity(connection, bindings);
  const archivedPredicate = hasArchivedState ? 'AND entry_reading_states.archived_at_ms IS NULL' : '';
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
        ${archivedPredicate}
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

function hasTableColumn(connection: Database, table: string, column: string): boolean {
  return connection
    .query<{ name: string }, []>(`PRAGMA table_info(${table})`)
    .all()
    .some((row) => row.name === column);
}

function assertReadingCommandTimestamp(atMs: number): void {
  if (!Number.isInteger(atMs) || atMs < 0) {
    throw new Error(`Reading command timestamp is invalid: ${atMs}`);
  }
}

function requireState(connection: Database, entryId: string): EntryReadingState {
  const row = connection
    .query<StateRow, string>('SELECT entry_id, read_at_ms FROM entry_reading_states WHERE entry_id = ?')
    .get(entryId);
  if (row === null) {
    throw new ReadingRepositoryError('READING_STATE_MISSING', `Reading state missing for entry: ${entryId}`);
  }
  return entryReadingStateSchema.parse({
    entryId: row.entry_id,
    isRead: row.read_at_ms !== null,
    readAtMs: row.read_at_ms,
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
    !('createdAtMs' in candidate) ||
    !Number.isInteger(candidate.createdAtMs) ||
    (candidate.createdAtMs as number) < 0 ||
    !('id' in candidate) ||
    typeof candidate.id !== 'string' ||
    candidate.id.length === 0
  ) {
    throw new ReadingRepositoryError('INVALID_READING_CURSOR', 'Invalid reading cursor');
  }
  return { createdAtMs: candidate.createdAtMs as number, id: candidate.id };
}
