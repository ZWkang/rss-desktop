import { Database } from 'bun:sqlite';

import { entrySchema, type Entry } from '@agent-collab/contracts';

import { buildEntryRevisionProjection, createEntryRevisionId, hashEntryRevisionProjection } from './semantic';

type EntryRow = {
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
};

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

export type StoredEntryRevision = {
  id: string;
  entryId: string;
  sequenceNo: number;
  contentHash: string;
  sourceKind: 'feed';
  sourceUpdatedAtMs: number | null;
  discoveredAtMs: number;
  isCurrent: boolean;
  url: string | null;
  title: string;
  author: string | null;
  summary: string | null;
  contentHtml: string | null;
  contentText: string | null;
  publishedAtMs: number | null;
  updatedAtMs: number | null;
};

export type EntryRevisionIntegrityCode =
  | 'ENTRY_REVISION_MISSING'
  | 'ENTRY_REVISION_ORPHAN'
  | 'ENTRY_REVISION_SEQUENCE_GAP'
  | 'ENTRY_REVISION_CURRENT_INVALID'
  | 'ENTRY_REVISION_HASH_MISMATCH'
  | 'ENTRY_REVISION_IDENTITY_MISMATCH'
  | 'ENTRY_REVISION_SNAPSHOT_MISMATCH'
  | 'ENTRY_REVISION_SOURCE_INVALID';

export class EntryRevisionIntegrityError extends Error {
  constructor(
    readonly code: EntryRevisionIntegrityCode,
    readonly entryId: string,
    readonly revisionId?: string,
  ) {
    super(
      revisionId === undefined
        ? `Entry revision integrity failure (${code}) for entry: ${entryId}`
        : `Entry revision integrity failure (${code}) for entry ${entryId}, revision: ${revisionId}`,
    );
    this.name = 'EntryRevisionIntegrityError';
  }
}

const INSERT_REVISION_SQL = `
  INSERT INTO entry_revisions (
    id, entry_id, sequence_no, content_hash, source_kind,
    source_updated_at_ms, discovered_at_ms, is_current,
    url, title, author, summary, content_html, content_text,
    published_at_ms, updated_at_ms
  ) VALUES (
    $id, $entryId, $sequenceNo, $contentHash, $sourceKind,
    $sourceUpdatedAtMs, $discoveredAtMs, $isCurrent,
    $url, $title, $author, $summary, $contentHtml, $contentText,
    $publishedAtMs, $updatedAtMs
  )
`;

export function materializeEntryRevisions(connection: Database): void {
  const materialize = connection.transaction(() => {
    const entries = selectEntries(connection);
    for (const entry of entries) {
      const count = connection
        .query<{ count: number }, string>('SELECT COUNT(*) AS count FROM entry_revisions WHERE entry_id = ?')
        .get(entry.id)?.count;
      if (count === 0) {
        insertEntryRevision(connection, createStoredEntryRevision(entry, 1, entry.createdAtMs, true));
      }
    }
    assertEntryRevisionIntegrity(connection);
  });
  materialize();
}

export function createStoredEntryRevision(
  entry: Entry,
  sequenceNo: number,
  discoveredAtMs: number,
  isCurrent: boolean,
): StoredEntryRevision {
  const projection = buildEntryRevisionProjection(entry);
  const contentHash = hashEntryRevisionProjection(projection);
  return {
    id: createEntryRevisionId(entry.id, sequenceNo, contentHash),
    entryId: entry.id,
    sequenceNo,
    contentHash,
    sourceKind: 'feed',
    sourceUpdatedAtMs: entry.updatedAtMs,
    discoveredAtMs,
    isCurrent,
    url: entry.url,
    title: entry.title,
    author: entry.author,
    summary: entry.summary,
    contentHtml: entry.contentHtml,
    contentText: entry.contentText,
    publishedAtMs: entry.publishedAtMs,
    updatedAtMs: entry.updatedAtMs,
  };
}

export function insertEntryRevision(connection: Database, revision: StoredEntryRevision): void {
  connection.query<unknown, ReturnType<typeof revisionBindings>>(INSERT_REVISION_SQL).run(revisionBindings(revision));
}

export function getCurrentEntryRevision(connection: Database, entryId: string): StoredEntryRevision | null {
  const row = connection
    .query<RevisionRow, string>('SELECT * FROM entry_revisions WHERE entry_id = ? AND is_current = 1')
    .get(entryId);
  return row === null ? null : mapRevisionRow(row);
}

export function assertEntryRevisionIntegrity(connection: Database, onlyEntryId?: string): void {
  const orphan = connection
    .query<{ entry_id: string; id: string }, []>(
      `SELECT entry_revisions.entry_id, entry_revisions.id
         FROM entry_revisions
         LEFT JOIN entries ON entries.id = entry_revisions.entry_id
        WHERE entries.id IS NULL
        ORDER BY entry_revisions.entry_id, entry_revisions.sequence_no
        LIMIT 1`,
    )
    .get();
  if (orphan !== null) {
    throw new EntryRevisionIntegrityError('ENTRY_REVISION_ORPHAN', orphan.entry_id, orphan.id);
  }

  const entries =
    onlyEntryId === undefined
      ? selectEntries(connection)
      : connection.query<EntryRow, string>('SELECT * FROM entries WHERE id = ?').all(onlyEntryId).map(mapEntryRow);
  for (const entry of entries) {
    const rows = connection
      .query<RevisionRow, string>('SELECT * FROM entry_revisions WHERE entry_id = ? ORDER BY sequence_no ASC, id ASC')
      .all(entry.id);
    if (rows.length === 0) {
      throw new EntryRevisionIntegrityError('ENTRY_REVISION_MISSING', entry.id);
    }

    let currentCount = 0;
    for (const [index, row] of rows.entries()) {
      if (row.sequence_no !== index + 1) {
        throw new EntryRevisionIntegrityError('ENTRY_REVISION_SEQUENCE_GAP', entry.id, row.id);
      }
      if (row.is_current === 1) currentCount += 1;
      if (row.source_kind !== 'feed') {
        throw new EntryRevisionIntegrityError('ENTRY_REVISION_SOURCE_INVALID', entry.id, row.id);
      }
      const revision = mapRevisionRow(row);
      const projection = buildEntryRevisionProjection(revision);
      const expectedHash = hashEntryRevisionProjection(projection);
      if (row.content_hash !== expectedHash) {
        throw new EntryRevisionIntegrityError('ENTRY_REVISION_HASH_MISMATCH', entry.id, row.id);
      }
      if (row.id !== createEntryRevisionId(entry.id, row.sequence_no, expectedHash)) {
        throw new EntryRevisionIntegrityError('ENTRY_REVISION_IDENTITY_MISMATCH', entry.id, row.id);
      }
      if (revision.sourceUpdatedAtMs !== revision.updatedAtMs) {
        throw new EntryRevisionIntegrityError('ENTRY_REVISION_SNAPSHOT_MISMATCH', entry.id, row.id);
      }
      if (row.is_current === 1 && !snapshotMatchesEntry(revision, entry)) {
        throw new EntryRevisionIntegrityError('ENTRY_REVISION_SNAPSHOT_MISMATCH', entry.id, row.id);
      }
    }
    if (currentCount !== 1 || rows.at(-1)?.is_current !== 1) {
      throw new EntryRevisionIntegrityError('ENTRY_REVISION_CURRENT_INVALID', entry.id);
    }
  }
}

function selectEntries(connection: Database): Entry[] {
  return connection
    .query<EntryRow, []>('SELECT * FROM entries ORDER BY created_at_ms ASC, id ASC')
    .all()
    .map(mapEntryRow);
}

function mapEntryRow(row: EntryRow): Entry {
  return entrySchema.parse({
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
  });
}

function mapRevisionRow(row: RevisionRow): StoredEntryRevision {
  if (row.source_kind !== 'feed') {
    throw new EntryRevisionIntegrityError('ENTRY_REVISION_SOURCE_INVALID', row.entry_id, row.id);
  }
  return {
    id: row.id,
    entryId: row.entry_id,
    sequenceNo: row.sequence_no,
    contentHash: row.content_hash,
    sourceKind: row.source_kind,
    sourceUpdatedAtMs: row.source_updated_at_ms,
    discoveredAtMs: row.discovered_at_ms,
    isCurrent: row.is_current === 1,
    url: row.url,
    title: row.title,
    author: row.author,
    summary: row.summary,
    contentHtml: row.content_html,
    contentText: row.content_text,
    publishedAtMs: row.published_at_ms,
    updatedAtMs: row.updated_at_ms,
  };
}

function revisionBindings(revision: StoredEntryRevision) {
  return {
    $id: revision.id,
    $entryId: revision.entryId,
    $sequenceNo: revision.sequenceNo,
    $contentHash: revision.contentHash,
    $sourceKind: revision.sourceKind,
    $sourceUpdatedAtMs: revision.sourceUpdatedAtMs,
    $discoveredAtMs: revision.discoveredAtMs,
    $isCurrent: revision.isCurrent ? 1 : 0,
    $url: revision.url,
    $title: revision.title,
    $author: revision.author,
    $summary: revision.summary,
    $contentHtml: revision.contentHtml,
    $contentText: revision.contentText,
    $publishedAtMs: revision.publishedAtMs,
    $updatedAtMs: revision.updatedAtMs,
  };
}

function snapshotMatchesEntry(revision: StoredEntryRevision, entry: Entry): boolean {
  return (
    revision.entryId === entry.id &&
    revision.url === entry.url &&
    revision.title === entry.title &&
    revision.author === entry.author &&
    revision.summary === entry.summary &&
    revision.contentHtml === entry.contentHtml &&
    revision.contentText === entry.contentText &&
    revision.publishedAtMs === entry.publishedAtMs &&
    revision.updatedAtMs === entry.updatedAtMs
  );
}
