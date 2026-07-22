import { describe, expect, test } from 'bun:test';

import { searchEntriesActionResultSchema, searchEntriesQuerySchema, searchEntriesResponseSchema } from './index';

const archivedEntry = {
  entry: {
    id: 'entry-1',
    feedId: 'feed-1',
    sourceKey: 'source-1',
    url: 'https://example.com/entry-1',
    title: '兼容搜索',
    author: 'Author',
    summary: null,
    contentHtml: '<p>正文</p>',
    contentText: '正文',
    publishedAtMs: 1,
    updatedAtMs: null,
    createdAtMs: 10,
  },
  state: {
    entryId: 'entry-1',
    isRead: true,
    readAtMs: 11,
    isStarred: false,
    starredAtMs: null,
    isSavedForLater: false,
    savedForLaterAtMs: null,
    isArchived: true,
    archivedAtMs: 12,
  },
};

describe('basic search contracts', () => {
  test('trims a non-empty query and validates stable page input and archived response state', () => {
    expect(searchEntriesQuerySchema.parse({ query: '  Ａrticle  ', limit: '2' })).toEqual({
      query: 'Ａrticle',
      limit: 2,
    });
    expect(() => searchEntriesQuerySchema.parse({ query: ' \n\t ', limit: 2 })).toThrow();
    expect(() => searchEntriesQuerySchema.parse({ query: 'article', limit: 0 })).toThrow();
    expect(() => searchEntriesQuerySchema.parse({ query: 'article', cursor: '' })).toThrow();

    const response = searchEntriesResponseSchema.parse({
      success: true,
      data: { entries: [archivedEntry], nextCursor: 'next-page' },
    });
    expect(response.data.entries[0]?.state.isArchived).toBe(true);
    expect(
      searchEntriesActionResultSchema.parse({
        success: false,
        error: { code: 'INVALID_REQUEST', message: 'Bad cursor', requestId: 'request-1' },
      }).success,
    ).toBe(false);
  });
});
