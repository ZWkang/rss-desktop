import { Database } from 'bun:sqlite';

import { entrySchema, type Entry } from '@agent-collab/contracts';

import { buildEntrySearchDocument, type EntrySearchDocument } from './document';

type SourceRow = {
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
  feed_title: string;
};

type ProjectionRow = SourceRow & {
  document_entry_id: string | null;
  title_text: string | null;
  author_text: string | null;
  feed_title_text: string | null;
  summary_text: string | null;
  projected_content_text: string | null;
  html_text: string | null;
};

export class EntrySearchDocumentIntegrityError extends Error {
  constructor(
    readonly code: 'SEARCH_DOCUMENT_MISSING' | 'SEARCH_DOCUMENT_CORRUPTED',
    readonly entryId: string,
  ) {
    super(
      code === 'SEARCH_DOCUMENT_MISSING'
        ? `Search document missing for entry: ${entryId}`
        : `Search document corrupted for entry: ${entryId}`,
    );
    this.name = 'EntrySearchDocumentIntegrityError';
  }
}

const INSERT_SEARCH_DOCUMENT_SQL = `
  INSERT INTO entry_search_documents (
    entry_id, title_text, author_text, feed_title_text,
    summary_text, content_text, html_text
  ) VALUES (
    $entryId, $titleText, $authorText, $feedTitleText,
    $summaryText, $contentText, $htmlText
  )
`;

export function materializeEntrySearchDocuments(connection: Database): void {
  const materialize = connection.transaction(() => {
    const rows = connection
      .query<SourceRow, []>(
        `SELECT entries.*, feeds.title AS feed_title
         FROM entries
         INNER JOIN feeds ON feeds.id = entries.feed_id
         LEFT JOIN entry_search_documents ON entry_search_documents.entry_id = entries.id
         WHERE entry_search_documents.entry_id IS NULL
         ORDER BY entries.created_at_ms ASC, entries.id ASC`,
      )
      .all();
    for (const row of rows) {
      insertEntrySearchDocument(connection, buildEntrySearchDocument(mapEntry(row), row.feed_title));
    }

    assertEntrySearchDocumentIntegrity(connection);
  });
  materialize();
}

export function assertEntrySearchDocumentIntegrity(connection: Database): void {
  const rows = connection
    .query<ProjectionRow, []>(
      `SELECT
         entries.*,
         feeds.title AS feed_title,
         entry_search_documents.entry_id AS document_entry_id,
         entry_search_documents.title_text,
         entry_search_documents.author_text,
         entry_search_documents.feed_title_text,
         entry_search_documents.summary_text,
         entry_search_documents.content_text AS projected_content_text,
         entry_search_documents.html_text
       FROM entries
       INNER JOIN feeds ON feeds.id = entries.feed_id
       LEFT JOIN entry_search_documents ON entry_search_documents.entry_id = entries.id
       ORDER BY entries.created_at_ms ASC, entries.id ASC`,
    )
    .all();

  for (const row of rows) {
    if (row.document_entry_id === null) {
      throw new EntrySearchDocumentIntegrityError('SEARCH_DOCUMENT_MISSING', row.id);
    }
    const expected = buildEntrySearchDocument(mapEntry(row), row.feed_title);
    if (
      row.title_text !== expected.titleText ||
      row.author_text !== expected.authorText ||
      row.feed_title_text !== expected.feedTitleText ||
      row.summary_text !== expected.summaryText ||
      row.projected_content_text !== expected.contentText ||
      row.html_text !== expected.htmlText
    ) {
      throw new EntrySearchDocumentIntegrityError('SEARCH_DOCUMENT_CORRUPTED', row.id);
    }
  }

  const orphan = connection
    .query<{ entry_id: string }, []>(
      `SELECT entry_search_documents.entry_id
       FROM entry_search_documents
       LEFT JOIN entries ON entries.id = entry_search_documents.entry_id
       WHERE entries.id IS NULL
       ORDER BY entry_search_documents.entry_id ASC
       LIMIT 1`,
    )
    .get();
  if (orphan !== null) {
    throw new EntrySearchDocumentIntegrityError('SEARCH_DOCUMENT_CORRUPTED', orphan.entry_id);
  }
}

export function insertEntrySearchDocument(connection: Database, document: EntrySearchDocument): void {
  connection
    .query<unknown, ReturnType<typeof searchDocumentBindings>>(INSERT_SEARCH_DOCUMENT_SQL)
    .run(searchDocumentBindings(document));
}

export function replaceEntrySearchDocument(connection: Database, document: EntrySearchDocument): void {
  const result = connection
    .query<unknown, ReturnType<typeof searchDocumentBindings>>(
      `UPDATE entry_search_documents SET
         title_text = $titleText,
         author_text = $authorText,
         feed_title_text = $feedTitleText,
         summary_text = $summaryText,
         content_text = $contentText,
         html_text = $htmlText
       WHERE entry_id = $entryId`,
    )
    .run(searchDocumentBindings(document));
  if (result.changes !== 1) {
    throw new Error(`Search document coverage mismatch for entry: ${document.entryId}`);
  }
}

function searchDocumentBindings(document: EntrySearchDocument) {
  return {
    $entryId: document.entryId,
    $titleText: document.titleText,
    $authorText: document.authorText,
    $feedTitleText: document.feedTitleText,
    $summaryText: document.summaryText,
    $contentText: document.contentText,
    $htmlText: document.htmlText,
  };
}

function mapEntry(row: SourceRow): Entry {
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
