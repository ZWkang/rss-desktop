import { createHash } from 'node:crypto';

import type { Entry } from '@agent-collab/contracts';

import { extractSafeHtmlText } from '../search/document';

export type EntryRevisionProjection = {
  url: string | null;
  title: string;
  author: string | null;
  summary: string | null;
  publishedAtMs: number | null;
  bodyText: string;
};

export function normalizeEntryRevisionText(value: string): string {
  return value.normalize('NFKC').replace(/\r\n?/gu, '\n').replace(/\s+/gu, ' ').trim();
}

export function buildEntryRevisionProjection(
  entry: Pick<Entry, 'url' | 'title' | 'author' | 'summary' | 'contentHtml' | 'contentText' | 'publishedAtMs'>,
): EntryRevisionProjection {
  return {
    url: normalizeNullableText(entry.url),
    title: normalizeEntryRevisionText(entry.title),
    author: normalizeNullableText(entry.author),
    summary: normalizeNullableText(entry.summary),
    publishedAtMs: entry.publishedAtMs,
    bodyText: normalizeEntryRevisionText(
      entry.contentHtml === null ? (entry.contentText ?? '') : extractSafeHtmlText(entry.contentHtml),
    ),
  };
}

export function hashEntryRevisionProjection(projection: EntryRevisionProjection): string {
  const stableProjection: EntryRevisionProjection = {
    url: projection.url,
    title: projection.title,
    author: projection.author,
    summary: projection.summary,
    publishedAtMs: projection.publishedAtMs,
    bodyText: projection.bodyText,
  };
  return sha256(JSON.stringify(stableProjection));
}

export function hashEntryRevision(entry: Entry): string {
  return hashEntryRevisionProjection(buildEntryRevisionProjection(entry));
}

export function createEntryRevisionId(entryId: string, sequenceNo: number, contentHash: string): string {
  if (entryId.length === 0) throw new Error('Revision entry id is required');
  if (!Number.isInteger(sequenceNo) || sequenceNo < 1) {
    throw new Error(`Revision sequence must be a positive integer: ${sequenceNo}`);
  }
  if (!/^[0-9a-f]{64}$/u.test(contentHash)) {
    throw new Error(`Revision content hash must be a lowercase SHA-256 digest: ${contentHash}`);
  }
  return sha256(
    [entryId, String(sequenceNo), contentHash].map((value) => `${Buffer.byteLength(value, 'utf8')}:${value}`).join(''),
  );
}

function normalizeNullableText(value: string | null): string | null {
  return value === null ? null : normalizeEntryRevisionText(value);
}

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}
