import { Database } from 'bun:sqlite';

import {
  entryReadingStateSchema,
  searchEntriesQuerySchema,
  type SearchEntriesQuery,
  type SearchEntriesResponse,
} from '@agent-collab/contracts';

import { mapReadingRow, type ReadingRow } from './reading-repository';
import { normalizeSearchText } from '../search/document';
import { assertEntrySearchDocumentIntegrity } from '../search/materializer';

type SearchCursor = { createdAtMs: number; id: string };
type SearchStateRow = {
  id: string;
  state_entry_id: string | null;
  read_at_ms: number | null;
  starred_at_ms: number | null;
  saved_for_later_at_ms: number | null;
  archived_at_ms: number | null;
};

export type SearchRepositoryErrorCode = 'INVALID_SEARCH_CURSOR';

export class SearchRepositoryError extends Error {
  constructor(
    readonly code: SearchRepositoryErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'SearchRepositoryError';
  }
}

export type SearchRepository = {
  search: (query: SearchEntriesQuery) => SearchEntriesResponse['data'];
};

export function createSearchRepository(connection: Database): SearchRepository {
  return { search: (query) => searchEntries(connection, query) };
}

function searchEntries(connection: Database, query: SearchEntriesQuery): SearchEntriesResponse['data'] {
  const parsed = searchEntriesQuerySchema.parse(query);
  const cursor = parsed.cursor === undefined ? undefined : decodeCursor(parsed.cursor);
  assertSearchIntegrity(connection);
  const normalizedQuery = normalizeSearchText(parsed.query);
  const rows = connection
    .query<ReadingRow, SearchBindings>(
      `SELECT
         entries.*,
         entry_reading_states.entry_id AS state_entry_id,
         entry_reading_states.read_at_ms,
         entry_reading_states.starred_at_ms,
         entry_reading_states.saved_for_later_at_ms,
         entry_reading_states.archived_at_ms,
         entries.created_at_ms AS sort_at_ms
       FROM entries
       INNER JOIN entry_reading_states ON entry_reading_states.entry_id = entries.id
       INNER JOIN entry_search_documents ON entry_search_documents.entry_id = entries.id
       WHERE (
         instr(entry_search_documents.title_text, $query) > 0
         OR instr(entry_search_documents.author_text, $query) > 0
         OR instr(entry_search_documents.feed_title_text, $query) > 0
         OR instr(entry_search_documents.summary_text, $query) > 0
         OR instr(entry_search_documents.content_text, $query) > 0
         OR instr(entry_search_documents.html_text, $query) > 0
       )
       AND (
         $cursorCreatedAtMs IS NULL
         OR entries.created_at_ms < $cursorCreatedAtMs
         OR (entries.created_at_ms = $cursorCreatedAtMs AND entries.id < $cursorId)
       )
       ORDER BY entries.created_at_ms DESC, entries.id DESC
       LIMIT $limit`,
    )
    .all({
      $query: normalizedQuery,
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

type SearchBindings = {
  $query: string;
  $cursorCreatedAtMs: number | null;
  $cursorId: string | null;
  $limit: number;
};

function assertSearchIntegrity(connection: Database): void {
  assertEntrySearchDocumentIntegrity(connection);
  const states = connection
    .query<SearchStateRow, []>(
      `SELECT
         entries.id,
         entry_reading_states.entry_id AS state_entry_id,
         entry_reading_states.read_at_ms,
         entry_reading_states.starred_at_ms,
         entry_reading_states.saved_for_later_at_ms,
         entry_reading_states.archived_at_ms
       FROM entries
       LEFT JOIN entry_reading_states ON entry_reading_states.entry_id = entries.id
       ORDER BY entries.created_at_ms DESC, entries.id DESC
      `,
    )
    .all();
  for (const state of states) {
    if (state.state_entry_id === null) throw new Error(`Reading state missing for entry: ${state.id}`);
    const parsed = entryReadingStateSchema.safeParse({
      entryId: state.state_entry_id,
      isRead: state.read_at_ms !== null,
      readAtMs: state.read_at_ms,
      isStarred: state.starred_at_ms !== null,
      starredAtMs: state.starred_at_ms,
      isSavedForLater: state.saved_for_later_at_ms !== null,
      savedForLaterAtMs: state.saved_for_later_at_ms,
      isArchived: state.archived_at_ms !== null,
      archivedAtMs: state.archived_at_ms,
    });
    if (!parsed.success) {
      throw new Error(`Reading state corrupted for entry: ${state.id}`, { cause: parsed.error });
    }
  }
}

function encodeCursor(cursor: SearchCursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString('base64url');
}

function decodeCursor(value: string): SearchCursor {
  let candidate: unknown;
  try {
    candidate = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
  } catch (error) {
    throw new SearchRepositoryError('INVALID_SEARCH_CURSOR', 'Invalid search cursor', { cause: error });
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
    throw new SearchRepositoryError('INVALID_SEARCH_CURSOR', 'Invalid search cursor');
  }
  return { createdAtMs: candidate.createdAtMs as number, id: candidate.id };
}
