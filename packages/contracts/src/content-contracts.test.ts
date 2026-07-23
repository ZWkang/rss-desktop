import { describe, expect, test } from 'bun:test';

import {
  contentErrorCodeSchema,
  entryContentDetailResponseSchema,
  entryContentExtractionResponseSchema,
  entryContentSnapshotSchema,
} from './index';

const snapshot = {
  id: 'snapshot-1',
  entryId: 'entry-1',
  baseRevisionId: 'revision-1',
  extractorVersion: 'readability-v1',
  sourceUrl: 'https://example.com/posts/1',
  finalUrl: 'https://example.com/articles/1',
  title: '文章标题',
  byline: '作者',
  excerpt: '摘要',
  contentHtml: '<article><p>正文</p></article>',
  contentText: '正文',
  contentHash: 'a'.repeat(64),
  extractedAtMs: 2_000,
};

describe('entry web content contracts', () => {
  test('parses strict snapshots and rejects invalid provenance', () => {
    expect(entryContentSnapshotSchema.parse(snapshot)).toEqual(snapshot);
    expect(() => entryContentSnapshotSchema.parse({ ...snapshot, contentHash: 'abc' })).toThrow();
    expect(() => entryContentSnapshotSchema.parse({ ...snapshot, finalUrl: 'file:///tmp/article.html' })).toThrow();
    expect(() =>
      entryContentSnapshotSchema.parse({ ...snapshot, sourceUrl: 'https://reader:secret@example.com/posts/1' }),
    ).toThrow();
    expect(() => entryContentSnapshotSchema.parse({ ...snapshot, extractedAtMs: -1 })).toThrow();
    expect(() => entryContentSnapshotSchema.parse({ ...snapshot, unexpected: true })).toThrow();
  });

  test('parses the five effective content sources and strict extraction states', () => {
    const detail = entryContentDetailResponseSchema.parse({
      success: true,
      data: {
        entryId: 'entry-1',
        baseRevisionId: 'revision-1',
        currentExtractorVersion: 'readability-v1',
        sourceUrl: snapshot.sourceUrl,
        extractionState: {
          status: 'succeeded',
          baseRevisionId: 'revision-1',
          lastExtractorVersion: 'readability-v1',
          lastAttemptedAtMs: 2_000,
          lastHttpStatus: 200,
          latestSnapshot: snapshot,
        },
        effectiveContent: {
          source: 'web-snapshot',
          contentHtml: snapshot.contentHtml,
          contentText: snapshot.contentText,
          snapshotId: snapshot.id,
        },
      },
    });
    expect(detail.data.effectiveContent.source).toBe('web-snapshot');

    for (const effectiveContent of [
      { source: 'feed-html', contentHtml: '<p>Feed 正文</p>', contentText: 'Feed 正文', snapshotId: null },
      { source: 'feed-text', contentHtml: null, contentText: 'Feed 纯文本', snapshotId: null },
      { source: 'feed-summary', contentHtml: null, contentText: 'Feed 摘要', snapshotId: null },
      { source: 'none', contentHtml: null, contentText: null, snapshotId: null },
    ] as const) {
      expect(
        entryContentDetailResponseSchema.parse({
          success: true,
          data: {
            entryId: 'entry-1',
            baseRevisionId: 'revision-1',
            currentExtractorVersion: 'readability-v1',
            sourceUrl: null,
            extractionState: {
              status: 'not-requested',
              baseRevisionId: 'revision-1',
              currentExtractorVersion: 'readability-v1',
              latestSnapshot: null,
            },
            effectiveContent,
          },
        }).data.effectiveContent.source,
      ).toBe(effectiveContent.source);
    }
  });

  test('rejects mismatched snapshot ownership and impossible state/content combinations', () => {
    const base = {
      success: true as const,
      data: {
        entryId: 'entry-1',
        baseRevisionId: 'revision-1',
        currentExtractorVersion: 'readability-v1',
        sourceUrl: snapshot.sourceUrl,
        extractionState: {
          status: 'failed' as const,
          baseRevisionId: 'revision-1',
          lastExtractorVersion: 'readability-v1',
          lastAttemptedAtMs: 2_100,
          lastHttpStatus: 502,
          lastError: { code: 'CONTENT_FETCH_FAILED' as const, message: '正文获取失败' },
          latestSnapshot: snapshot,
        },
        effectiveContent: {
          source: 'web-snapshot' as const,
          contentHtml: snapshot.contentHtml,
          contentText: snapshot.contentText,
          snapshotId: snapshot.id,
        },
      },
    };

    expect(entryContentDetailResponseSchema.parse(base).data.extractionState.status).toBe('failed');
    expect(() =>
      entryContentDetailResponseSchema.parse({
        ...base,
        data: {
          ...base.data,
          extractionState: {
            ...base.data.extractionState,
            latestSnapshot: { ...snapshot, entryId: 'entry-other' },
          },
        },
      }),
    ).toThrow();
    expect(() =>
      entryContentDetailResponseSchema.parse({
        ...base,
        data: {
          ...base.data,
          effectiveContent: {
            source: 'none',
            contentHtml: '<p>不允许</p>',
            contentText: null,
            snapshotId: null,
          },
        },
      }),
    ).toThrow();
    expect(() =>
      entryContentDetailResponseSchema.parse({
        ...base,
        data: {
          ...base.data,
          effectiveContent: { ...base.data.effectiveContent, snapshotId: 'snapshot-other' },
        },
      }),
    ).toThrow();
    expect(() =>
      entryContentDetailResponseSchema.parse({
        ...base,
        data: {
          ...base.data,
          effectiveContent: { ...base.data.effectiveContent, contentText: '被替换的正文' },
        },
      }),
    ).toThrow();
  });

  test('parses extraction responses and the complete stable error set', () => {
    const response = entryContentExtractionResponseSchema.parse({
      success: true,
      data: {
        status: 'unchanged',
        detail: {
          entryId: 'entry-1',
          baseRevisionId: 'revision-1',
          currentExtractorVersion: 'readability-v1',
          sourceUrl: snapshot.sourceUrl,
          extractionState: {
            status: 'succeeded',
            baseRevisionId: 'revision-1',
            lastExtractorVersion: 'readability-v1',
            lastAttemptedAtMs: 2_000,
            lastHttpStatus: 200,
            latestSnapshot: snapshot,
          },
          effectiveContent: {
            source: 'web-snapshot',
            contentHtml: snapshot.contentHtml,
            contentText: snapshot.contentText,
            snapshotId: snapshot.id,
          },
        },
      },
    });
    expect(response.data.status).toBe('unchanged');
    expect(() =>
      entryContentExtractionResponseSchema.parse({
        ...response,
        data: { ...response.data, status: 'cached' },
      }),
    ).toThrow();

    for (const code of [
      'CONTENT_ENTRY_NOT_FOUND',
      'CONTENT_SOURCE_URL_MISSING',
      'CONTENT_URL_BLOCKED',
      'CONTENT_REDIRECT_BLOCKED',
      'CONTENT_FETCH_FAILED',
      'CONTENT_HTTP_ERROR',
      'CONTENT_TYPE_BLOCKED',
      'CONTENT_TOO_LARGE',
      'CONTENT_PARSE_FAILED',
      'CONTENT_NO_ARTICLE',
      'CONTENT_BASE_REVISION_CHANGED',
    ] as const) {
      expect(contentErrorCodeSchema.parse(code)).toBe(code);
    }
    expect(() => contentErrorCodeSchema.parse('FEED_FETCH_FAILED')).toThrow();
  });
});
