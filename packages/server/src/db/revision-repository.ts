import { Database } from 'bun:sqlite';

import {
  entryRevisionDetailSchema,
  entryRevisionPageSchema,
  entryRevisionSummarySchema,
  type EntryRevisionDetail,
  type EntryRevisionListQuery,
  type EntryRevisionPage,
  type EntryRevisionSnapshot,
  type EntryRevisionSummary,
} from '@agent-collab/contracts';

import { diffEntryRevisionProjections } from '../revision/diff';
import { assertEntryRevisionIntegrity } from '../revision/materializer';
import { buildEntryRevisionProjection } from '../revision/semantic';

type RevisionRow = {
  id: string;
  entry_id: string;
  sequence_no: number;
  content_hash: string;
  source_kind: string;
  source_updated_at_ms: number | null;
  discovered_at_ms: number;
  is_current: number;
  url: string | null;
  title: string;
  author: string | null;
  summary: string | null;
  content_html: string | null;
  content_text: string | null;
  published_at_ms: number | null;
  updated_at_ms: number | null;
};

type RevisionCursor = {
  entryId: string;
  sequenceNo: number;
  id: string;
};

export class EntryRevisionCursorError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'EntryRevisionCursorError';
  }
}

export type RevisionRepository = {
  entryExists: (entryId: string) => boolean;
  listRevisions: (entryId: string, query: EntryRevisionListQuery) => EntryRevisionPage | null;
  getRevisionDetail: (entryId: string, revisionId: string) => EntryRevisionDetail | null;
};

export function createRevisionRepository(connection: Database): RevisionRepository {
  return {
    entryExists: (entryId) => entryExists(connection, entryId),
    listRevisions: (entryId, query) => {
      const cursor = query.cursor === undefined ? undefined : decodeCursor(query.cursor, entryId);
      if (!entryExists(connection, entryId)) return null;
      assertEntryRevisionIntegrity(connection, entryId);
      if (cursor !== undefined && !revisionCursorExists(connection, cursor)) {
        throw new EntryRevisionCursorError('Invalid entry revision cursor');
      }
      const rows = connection
        .query<
          RevisionRow,
          {
            $entryId: string;
            $cursorSequenceNo: number | null;
            $cursorId: string | null;
            $limit: number;
          }
        >(
          `SELECT * FROM entry_revisions
            WHERE entry_id = $entryId
              AND (
                $cursorSequenceNo IS NULL
                OR sequence_no < $cursorSequenceNo
                OR (sequence_no = $cursorSequenceNo AND id < $cursorId)
              )
            ORDER BY sequence_no DESC, id DESC
            LIMIT $limit`,
        )
        .all({
          $entryId: entryId,
          $cursorSequenceNo: cursor?.sequenceNo ?? null,
          $cursorId: cursor?.id ?? null,
          $limit: query.limit + 1,
        });
      const pageRows = rows.slice(0, query.limit);
      const last = pageRows.at(-1);
      return entryRevisionPageSchema.parse({
        revisions: pageRows.map(mapSummary),
        nextCursor:
          rows.length > query.limit && last !== undefined
            ? encodeCursor({ entryId, sequenceNo: last.sequence_no, id: last.id })
            : null,
      });
    },
    getRevisionDetail: (entryId, revisionId) => {
      if (!entryExists(connection, entryId)) return null;
      assertEntryRevisionIntegrity(connection, entryId);
      const row = connection
        .query<RevisionRow, [string, string]>('SELECT * FROM entry_revisions WHERE entry_id = ? AND id = ?')
        .get(entryId, revisionId);
      if (row === null) return null;
      const previous =
        row.sequence_no === 1
          ? null
          : connection
              .query<RevisionRow, [string, number]>(
                'SELECT * FROM entry_revisions WHERE entry_id = ? AND sequence_no = ?',
              )
              .get(entryId, row.sequence_no - 1);
      if (row.sequence_no > 1 && previous === null) {
        throw new Error(`Previous revision missing for entry: ${entryId}`);
      }
      const currentProjection = buildEntryRevisionProjection(mapSemanticSource(row));
      return entryRevisionDetailSchema.parse({
        revision: mapSnapshot(row, currentProjection.bodyText),
        previousRevisionId: previous?.id ?? null,
        diff:
          previous === null
            ? []
            : diffEntryRevisionProjections(
                buildEntryRevisionProjection(mapSemanticSource(previous)),
                currentProjection,
              ),
      });
    },
  };
}

function entryExists(connection: Database, entryId: string): boolean {
  return (
    connection.query<{ found: number }, string>('SELECT 1 AS found FROM entries WHERE id = ?').get(entryId) !== null
  );
}

function revisionCursorExists(connection: Database, cursor: RevisionCursor): boolean {
  return (
    connection
      .query<{ found: number }, [string, number, string]>(
        `SELECT 1 AS found
           FROM entry_revisions
          WHERE entry_id = ? AND sequence_no = ? AND id = ?`,
      )
      .get(cursor.entryId, cursor.sequenceNo, cursor.id) !== null
  );
}

function mapSummary(row: RevisionRow): EntryRevisionSummary {
  return entryRevisionSummarySchema.parse({
    id: row.id,
    entryId: row.entry_id,
    sequenceNo: row.sequence_no,
    sourceKind: row.source_kind,
    sourceUpdatedAtMs: row.source_updated_at_ms,
    discoveredAtMs: row.discovered_at_ms,
    isCurrent: row.is_current === 1,
  });
}

function mapSnapshot(row: RevisionRow, bodyText: string): EntryRevisionSnapshot {
  return {
    ...mapSummary(row),
    url: row.url,
    title: row.title,
    author: row.author,
    summary: row.summary,
    bodyText,
    publishedAtMs: row.published_at_ms,
    updatedAtMs: row.updated_at_ms,
  };
}

function mapSemanticSource(row: RevisionRow) {
  return {
    url: row.url,
    title: row.title,
    author: row.author,
    summary: row.summary,
    contentHtml: row.content_html,
    contentText: row.content_text,
    publishedAtMs: row.published_at_ms,
  };
}

function encodeCursor(cursor: RevisionCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

function decodeCursor(value: string, entryId: string): RevisionCursor {
  let candidate: unknown;
  try {
    candidate = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
  } catch (error) {
    throw new EntryRevisionCursorError('Invalid entry revision cursor', { cause: error });
  }
  if (
    typeof candidate !== 'object' ||
    candidate === null ||
    Object.keys(candidate).sort().join(',') !== 'entryId,id,sequenceNo' ||
    !('entryId' in candidate) ||
    candidate.entryId !== entryId ||
    !('sequenceNo' in candidate) ||
    !Number.isInteger(candidate.sequenceNo) ||
    (candidate.sequenceNo as number) < 1 ||
    !('id' in candidate) ||
    typeof candidate.id !== 'string' ||
    candidate.id.length === 0
  ) {
    throw new EntryRevisionCursorError('Invalid entry revision cursor');
  }
  return {
    entryId: candidate.entryId as string,
    sequenceNo: candidate.sequenceNo as number,
    id: candidate.id,
  };
}
