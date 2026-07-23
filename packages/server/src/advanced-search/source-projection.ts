import { createHash } from 'node:crypto';

import type { Database } from 'bun:sqlite';

import { extractSafeHtmlText } from '../search/document';
import { ADVANCED_SEARCH_CONFIG_HASH } from './constants';
import { normalizeAdvancedSearchText, type LocalJiebaTokenizer } from './lexical-tokenizer';

type SourceRow = {
  entry_id: string;
  base_revision_id: string;
  title: string;
  author: string | null;
  summary: string | null;
  content_html: string | null;
  content_text: string | null;
  feed_title: string;
  extraction_latest_snapshot_id: string | null;
  content_snapshot_id: string | null;
  snapshot_content_text: string | null;
};

type TagRow = {
  id: string;
  name: string;
};

export type AdvancedSearchContentKind = 'web' | 'feed-html' | 'feed-text' | 'summary' | 'metadata-only';

export type AdvancedSearchSourceProjection = {
  entryId: string;
  baseRevisionId: string;
  contentSnapshotId: string | null;
  contentKind: AdvancedSearchContentKind;
  sourceHash: string;
  tagIds: string[];
  tagNames: string[];
  titleText: string;
  authorText: string;
  feedTitleText: string;
  summaryText: string;
  bodyText: string;
  tagsText: string;
  titleTokens: string;
  authorTokens: string;
  feedTitleTokens: string;
  summaryTokens: string;
  bodyTokens: string;
  tagsTokens: string;
};

export function readAdvancedSearchSourceProjections(
  connection: Database,
  tokenizer?: LocalJiebaTokenizer,
): AdvancedSearchSourceProjection[] {
  const rows = connection
    .query<SourceRow, []>(
      `SELECT
         entries.id AS entry_id,
         revisions.id AS base_revision_id,
         revisions.title,
         revisions.author,
         revisions.summary,
         revisions.content_html,
         revisions.content_text,
         feeds.title AS feed_title,
         extraction.latest_snapshot_id AS extraction_latest_snapshot_id,
         snapshots.id AS content_snapshot_id,
         snapshots.content_text AS snapshot_content_text
       FROM entries
       JOIN entry_revisions AS revisions
         ON revisions.entry_id = entries.id
        AND revisions.is_current = 1
       JOIN feeds ON feeds.id = entries.feed_id
       LEFT JOIN entry_content_extraction_states AS extraction
         ON extraction.base_revision_id = revisions.id
        AND extraction.entry_id = entries.id
       LEFT JOIN entry_content_snapshots AS snapshots
         ON snapshots.id = extraction.latest_snapshot_id
        AND snapshots.base_revision_id = revisions.id
        AND snapshots.entry_id = entries.id
       ORDER BY entries.id ASC`,
    )
    .all();
  const entryCount = connection.query<{ count: number }, []>('SELECT COUNT(*) AS count FROM entries').get()?.count ?? 0;
  if (rows.length !== entryCount) {
    throw new Error('Advanced search source projection does not cover every entry current revision');
  }
  const tagQuery = connection.query<TagRow, string>(
    `SELECT tags.id, tags.name
     FROM entry_tag_assignments AS assignments
     JOIN tags ON tags.id = assignments.tag_id
     WHERE assignments.entry_id = ?
     ORDER BY tags.id ASC`,
  );

  return rows.map((row) => {
    const tags = tagQuery.all(row.entry_id);
    const titleText = normalizeAdvancedSearchText(row.title);
    const authorText = normalizeAdvancedSearchText(row.author ?? '');
    const feedTitleText = normalizeAdvancedSearchText(row.feed_title);
    const summaryText = normalizeAdvancedSearchText(row.summary ?? '');
    const effectiveBody = selectEffectiveBody(row);
    const bodyText = normalizeAdvancedSearchText(effectiveBody.text);
    const tagIds = tags.map((tag) => tag.id);
    const tagNames = tags.map((tag) => normalizeAdvancedSearchText(tag.name));
    const tagsText = tagNames.join(' ');
    const sourceIdentity = {
      configHash: ADVANCED_SEARCH_CONFIG_HASH,
      entryId: row.entry_id,
      baseRevisionId: row.base_revision_id,
      contentSnapshotId: effectiveBody.contentSnapshotId,
      contentKind: effectiveBody.kind,
      tagIds,
      tagNames,
      fields: {
        title: titleText,
        author: authorText,
        feedTitle: feedTitleText,
        summary: summaryText,
        body: bodyText,
        tags: tagsText,
      },
    };
    return {
      entryId: row.entry_id,
      baseRevisionId: row.base_revision_id,
      contentSnapshotId: effectiveBody.contentSnapshotId,
      contentKind: effectiveBody.kind,
      sourceHash: createHash('sha256').update(JSON.stringify(sourceIdentity), 'utf8').digest('hex'),
      tagIds,
      tagNames,
      titleText,
      authorText,
      feedTitleText,
      summaryText,
      bodyText,
      tagsText,
      titleTokens: tokenizer?.toFtsText(titleText) ?? '',
      authorTokens: tokenizer?.toFtsText(authorText) ?? '',
      feedTitleTokens: tokenizer?.toFtsText(feedTitleText) ?? '',
      summaryTokens: tokenizer?.toFtsText(summaryText) ?? '',
      bodyTokens: tokenizer?.toFtsText(bodyText) ?? '',
      tagsTokens: tokenizer?.toFtsText(tagsText) ?? '',
    };
  });
}

function selectEffectiveBody(row: SourceRow): {
  kind: AdvancedSearchContentKind;
  contentSnapshotId: string | null;
  text: string;
} {
  if (row.extraction_latest_snapshot_id !== null && row.content_snapshot_id === null) {
    throw new Error(`Advanced search latest content snapshot provenance mismatch: ${row.entry_id}`);
  }
  if (row.content_snapshot_id !== null && row.snapshot_content_text !== null) {
    return { kind: 'web', contentSnapshotId: row.content_snapshot_id, text: row.snapshot_content_text };
  }
  if (row.content_html !== null) {
    return { kind: 'feed-html', contentSnapshotId: null, text: extractSafeHtmlText(row.content_html) };
  }
  if (row.content_text !== null) {
    return { kind: 'feed-text', contentSnapshotId: null, text: row.content_text };
  }
  if (row.summary !== null) {
    return { kind: 'summary', contentSnapshotId: null, text: row.summary };
  }
  return { kind: 'metadata-only', contentSnapshotId: null, text: '' };
}
