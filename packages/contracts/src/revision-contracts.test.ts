import { describe, expect, test } from 'bun:test';

import {
  entryRevisionDetailResponseSchema,
  entryRevisionListQuerySchema,
  entryRevisionPageResponseSchema,
  entryRevisionSummarySchema,
  refreshFeedResponseSchema,
} from './index';

const summary = {
  id: 'revision-2',
  entryId: 'entry-1',
  sequenceNo: 2,
  sourceKind: 'feed' as const,
  sourceUpdatedAtMs: 1_900,
  discoveredAtMs: 2_000,
  isCurrent: true,
};

describe('entry revision contracts', () => {
  test('parses strict revision summaries and latest-first pages', () => {
    expect(entryRevisionSummarySchema.parse(summary)).toEqual(summary);
    expect(
      entryRevisionPageResponseSchema.parse({
        success: true,
        data: {
          revisions: [summary, { ...summary, id: 'revision-1', sequenceNo: 1, isCurrent: false }],
          nextCursor: 'cursor-1',
        },
      }).data.revisions,
    ).toHaveLength(2);

    expect(() => entryRevisionSummarySchema.parse({ ...summary, sequenceNo: 0 })).toThrow();
    expect(() => entryRevisionSummarySchema.parse({ ...summary, sourceKind: 'web' })).toThrow();
    expect(() => entryRevisionSummarySchema.parse({ ...summary, unexpected: true })).toThrow();
  });

  test('parses list queries and rejects invalid limits or empty cursors', () => {
    expect(entryRevisionListQuerySchema.parse({})).toEqual({ limit: 20 });
    expect(entryRevisionListQuerySchema.parse({ limit: '100', cursor: 'cursor-1' })).toEqual({
      limit: 100,
      cursor: 'cursor-1',
    });
    expect(() => entryRevisionListQuerySchema.parse({ limit: 0 })).toThrow();
    expect(() => entryRevisionListQuerySchema.parse({ limit: 101 })).toThrow();
    expect(() => entryRevisionListQuerySchema.parse({ cursor: '' })).toThrow();
  });

  test('parses initial and changed revision details without exposing raw HTML', () => {
    const initial = entryRevisionDetailResponseSchema.parse({
      success: true,
      data: {
        revision: {
          ...summary,
          id: 'revision-1',
          sequenceNo: 1,
          isCurrent: false,
          url: 'https://example.com/posts/1',
          title: '标题',
          author: null,
          summary: null,
          bodyText: '正文',
          publishedAtMs: 1_000,
          updatedAtMs: null,
        },
        previousRevisionId: null,
        diff: [],
      },
    });
    expect(initial.data.diff).toEqual([]);

    const changed = entryRevisionDetailResponseSchema.parse({
      success: true,
      data: {
        revision: {
          ...summary,
          url: 'https://example.com/posts/1',
          title: '新标题',
          author: '作者',
          summary: null,
          bodyText: '新正文',
          publishedAtMs: 1_000,
          updatedAtMs: 1_900,
        },
        previousRevisionId: 'revision-1',
        diff: [
          {
            field: 'title',
            segments: [
              { kind: 'delete', text: '标题' },
              { kind: 'insert', text: '新标题' },
            ],
          },
          {
            field: 'body',
            segments: [
              { kind: 'equal', text: '正文' },
              { kind: 'insert', text: '更新' },
            ],
          },
        ],
      },
    });
    expect(changed.data.previousRevisionId).toBe('revision-1');
    expect(() =>
      entryRevisionDetailResponseSchema.parse({
        ...changed,
        data: {
          ...changed.data,
          revision: { ...changed.data.revision, contentHtml: '<script>alert(1)</script>' },
        },
      }),
    ).toThrow();
    expect(() =>
      entryRevisionDetailResponseSchema.parse({
        ...changed,
        data: {
          ...changed.data,
          diff: [{ field: 'title', segments: [{ kind: 'insert', text: '' }] }],
        },
      }),
    ).toThrow();
  });

  test('requires public refresh results to distinguish inserted, revised, and unchanged entries', () => {
    const result = refreshFeedResponseSchema.parse({
      success: true,
      data: {
        feed: {
          id: 'feed-1',
          url: 'https://example.com/feed.xml',
          siteUrl: null,
          title: 'Feed',
          description: null,
          format: 'rss',
          folderId: null,
          lastCheckedAtMs: 2_000,
          lastSuccessfulAtMs: 2_000,
          lastHttpStatus: 200,
          consecutiveFailureCount: 0,
          lastError: null,
          entryCount: 3,
          createdAtMs: 1_000,
        },
        status: 'updated',
        checkedAtMs: 2_000,
        insertedEntryCount: 1,
        revisedEntryCount: 1,
        unchangedEntryCount: 1,
        ruleEvaluationStatus: 'pending',
      },
    });
    expect(result.data).toMatchObject({
      insertedEntryCount: 1,
      revisedEntryCount: 1,
      unchangedEntryCount: 1,
    });
    expect(() =>
      refreshFeedResponseSchema.parse({
        ...result,
        data: { ...result.data, revisedEntryCount: -1 },
      }),
    ).toThrow();
    expect(() =>
      refreshFeedResponseSchema.parse({
        ...result,
        data: {
          ...result.data,
          status: 'unchanged',
        },
      }),
    ).toThrow();
    expect(() =>
      refreshFeedResponseSchema.parse({
        ...result,
        data: {
          ...result.data,
          status: 'updated',
          insertedEntryCount: 0,
          revisedEntryCount: 0,
        },
      }),
    ).toThrow();
    expect(() =>
      refreshFeedResponseSchema.parse({
        ...result,
        data: {
          ...result.data,
          status: 'not-modified',
          insertedEntryCount: 0,
          revisedEntryCount: 0,
          ruleEvaluationStatus: 'not-needed',
          feed: {
            ...result.data.feed,
            lastHttpStatus: 304,
          },
        },
      }),
    ).not.toThrow();
    expect(() =>
      refreshFeedResponseSchema.parse({
        ...result,
        data: {
          ...result.data,
          feed: {
            ...result.data.feed,
            lastHttpStatus: 304,
          },
        },
      }),
    ).toThrow();
  });
});
