import { describe, expect, test } from 'bun:test';

import {
  readingBatchCommandRequestSchema,
  readingBatchCommandResponseSchema,
  readingCountsResponseSchema,
  readingEntriesActionResultSchema,
  readingEntriesQuerySchema,
  readingEntriesResponseSchema,
  readingEntryCommandActionResultSchema,
  readingEntryCommandRequestSchema,
  readingEntryCommandResponseSchema,
  readingEntrySchema,
  readingScopeSchema,
  readingScopeCommandPreviewResponseSchema,
  readingScopeCommandRequestSchema,
  readingScopeCommandResponseSchema,
  readingScopeUnreadCountResponseSchema,
  entryReadingStateSchema,
} from './index';

const entry = {
  id: 'entry-1',
  feedId: 'feed-1',
  sourceKey: 'guid:entry-1',
  url: 'https://example.com/posts/1',
  title: 'First post',
  author: null,
  summary: null,
  contentHtml: '<p>Hello</p>',
  contentText: null,
  publishedAtMs: 1_749_999_000_000,
  updatedAtMs: null,
  createdAtMs: 1_750_000_000_000,
};

describe('reading contracts', () => {
  test('parses consistent read and unread states and rejects contradictory state', () => {
    const emptyState = {
      entryId: 'entry-1',
      isRead: false,
      readAtMs: null,
      isStarred: false,
      starredAtMs: null,
      isSavedForLater: false,
      savedForLaterAtMs: null,
      isArchived: false,
      archivedAtMs: null,
    };
    expect(entryReadingStateSchema.parse(emptyState)).toEqual(emptyState);
    expect(
      entryReadingStateSchema.parse({
        ...emptyState,
        isRead: true,
        readAtMs: 123,
        isStarred: true,
        starredAtMs: 124,
        isSavedForLater: true,
        savedForLaterAtMs: 125,
        isArchived: true,
        archivedAtMs: 126,
      }),
    ).toEqual({
      ...emptyState,
      isRead: true,
      readAtMs: 123,
      isStarred: true,
      starredAtMs: 124,
      isSavedForLater: true,
      savedForLaterAtMs: 125,
      isArchived: true,
      archivedAtMs: 126,
    });

    expect(() => entryReadingStateSchema.parse({ ...emptyState, isRead: true })).toThrow();
    expect(() => entryReadingStateSchema.parse({ ...emptyState, readAtMs: 123 })).toThrow();
    expect(() => entryReadingStateSchema.parse({ ...emptyState, isStarred: true })).toThrow();
    expect(() => entryReadingStateSchema.parse({ ...emptyState, starredAtMs: 123 })).toThrow();
    expect(() => entryReadingStateSchema.parse({ ...emptyState, isSavedForLater: true })).toThrow();
    expect(() => entryReadingStateSchema.parse({ ...emptyState, savedForLaterAtMs: 123 })).toThrow();
    expect(() => entryReadingStateSchema.parse({ ...emptyState, isArchived: true })).toThrow();
    expect(() => entryReadingStateSchema.parse({ ...emptyState, archivedAtMs: 123 })).toThrow();
    expect(() => entryReadingStateSchema.parse({ ...emptyState, entryId: '', readAtMs: -1 })).toThrow();
    expect(() => entryReadingStateSchema.parse({ ...emptyState, archived: false })).toThrow();
    expect(() =>
      readingEntrySchema.parse({
        entry,
        state: { ...emptyState, entryId: 'another-entry' },
      }),
    ).toThrow();
  });

  test('owns reading collection scopes while keeping cross-page mark-read limited to existing ranges', () => {
    expect(readingScopeSchema.parse({ kind: 'inbox' })).toEqual({ kind: 'inbox' });
    expect(readingScopeSchema.parse({ kind: 'unread' })).toEqual({ kind: 'unread' });
    expect(readingScopeSchema.parse({ kind: 'feed', feedId: 'feed-1' })).toEqual({ kind: 'feed', feedId: 'feed-1' });
    expect(readingScopeSchema.parse({ kind: 'folder', folderId: 'folder-1' })).toEqual({
      kind: 'folder',
      folderId: 'folder-1',
    });
    expect(readingScopeSchema.parse({ kind: 'favorite' })).toEqual({ kind: 'favorite' });
    expect(readingScopeSchema.parse({ kind: 'later' })).toEqual({ kind: 'later' });
    expect(readingScopeSchema.parse({ kind: 'archive' })).toEqual({ kind: 'archive' });

    expect(() => readingScopeSchema.parse({ kind: 'feed', feedId: '' })).toThrow();
    expect(() => readingScopeSchema.parse({ kind: 'folder', folderId: '' })).toThrow();
    expect(() => readingScopeSchema.parse({ kind: 'inbox', feedId: 'feed-1' })).toThrow();
    expect(() => readingScopeSchema.parse({ kind: 'folder', folderId: 'folder-1', feedId: 'feed-1' })).toThrow();
    for (const kind of ['favorite', 'later', 'archive'] as const) {
      expect(() => readingScopeCommandRequestSchema.parse({ scope: { kind }, command: 'mark-read' })).toThrow();
    }
  });

  test('parses scope unread counts and mark-read preview/commit results', () => {
    const scope = { kind: 'folder' as const, folderId: 'folder-1' };
    expect(readingScopeUnreadCountResponseSchema.parse({ success: true, data: { unreadCount: 3 } }).data).toEqual({
      unreadCount: 3,
    });
    expect(readingScopeCommandRequestSchema.parse({ scope, command: 'mark-read' })).toEqual({
      scope,
      command: 'mark-read',
    });
    expect(readingScopeCommandPreviewResponseSchema.parse({ success: true, data: { candidateCount: 3 } }).data).toEqual(
      { candidateCount: 3 },
    );
    expect(
      readingScopeCommandResponseSchema.parse({
        success: true,
        data: { affectedCount: 2, counts: { inbox: 5, unread: 1, favorite: 2, later: 1, archive: 3 } },
      }).data,
    ).toEqual({
      affectedCount: 2,
      counts: { inbox: 5, unread: 1, favorite: 2, later: 1, archive: 3 },
    });

    expect(() => readingScopeUnreadCountResponseSchema.parse({ success: true, data: { unreadCount: -1 } })).toThrow();
    expect(() => readingScopeCommandRequestSchema.parse({ scope, command: 'mark-unread' })).toThrow();
    expect(() => readingScopeCommandRequestSchema.parse({ scope, command: 'mark-read', limit: 10 })).toThrow();
  });

  test('parses reading pages, counts, commands, and action errors', () => {
    const readingEntry = readingEntrySchema.parse({
      entry,
      state: {
        entryId: entry.id,
        isRead: false,
        readAtMs: null,
        isStarred: false,
        starredAtMs: null,
        isSavedForLater: false,
        savedForLaterAtMs: null,
        isArchived: false,
        archivedAtMs: null,
      },
    });
    expect(readingEntriesQuerySchema.parse({ scope: { kind: 'unread' } })).toEqual({
      scope: { kind: 'unread' },
      limit: 50,
    });
    expect(
      readingEntriesQuerySchema.parse({ scope: { kind: 'feed', feedId: 'feed-1' }, limit: '2', cursor: 'cursor' }),
    ).toEqual({ scope: { kind: 'feed', feedId: 'feed-1' }, limit: 2, cursor: 'cursor' });
    expect(() => readingEntriesQuerySchema.parse({ scope: { kind: 'inbox' }, limit: 101 })).toThrow();
    expect(() => readingEntriesQuerySchema.parse({ scope: { kind: 'inbox' }, limit: 50, archived: false })).toThrow();

    const page = readingEntriesResponseSchema.parse({
      success: true,
      data: { entries: [readingEntry], nextCursor: null },
    });
    expect(page.data.entries[0]).toEqual(readingEntry);

    const counts = { inbox: 3, unread: 2, favorite: 1, later: 1, archive: 1 };
    expect(readingCountsResponseSchema.parse({ success: true, data: counts }).data).toEqual(counts);
    expect(() => readingCountsResponseSchema.parse({ success: true, data: { inbox: 3, unread: -1 } })).toThrow();

    expect(readingEntryCommandRequestSchema.parse({ command: 'mark-read' })).toEqual({ command: 'mark-read' });
    expect(readingEntryCommandRequestSchema.parse({ command: 'mark-unread' })).toEqual({ command: 'mark-unread' });
    for (const command of ['star', 'unstar', 'save-for-later', 'remove-from-later', 'archive', 'unarchive'] as const) {
      expect(readingEntryCommandRequestSchema.parse({ command })).toEqual({ command });
    }
    expect(() => readingEntryCommandRequestSchema.parse({ command: 'favorite' })).toThrow();
    expect(() => readingEntryCommandRequestSchema.parse({ command: 'mark-read', optimistic: true })).toThrow();

    expect(
      readingEntryCommandResponseSchema.parse({
        success: true,
        data: {
          state: {
            entryId: entry.id,
            isRead: true,
            readAtMs: 456,
            isStarred: false,
            starredAtMs: null,
            isSavedForLater: false,
            savedForLaterAtMs: null,
            isArchived: false,
            archivedAtMs: null,
          },
          counts,
        },
      }).data.counts,
    ).toEqual(counts);
    expect(
      readingEntriesActionResultSchema.parse({
        success: false,
        error: { code: 'INVALID_REQUEST', message: 'Invalid cursor', requestId: 'request-page' },
      }).success,
    ).toBe(false);
    expect(
      readingEntryCommandActionResultSchema.parse({
        success: false,
        error: { code: 'ENTRY_NOT_FOUND', message: 'Missing entry', requestId: 'request-command' },
      }).success,
    ).toBe(false);
  });

  test('requires a non-empty unique explicit batch and returns only confirmed server states', () => {
    const request = { entryIds: ['entry-1', 'entry-2'], command: 'archive' as const };
    expect(readingBatchCommandRequestSchema.parse(request)).toEqual(request);
    expect(() => readingBatchCommandRequestSchema.parse({ entryIds: [], command: 'archive' })).toThrow();
    expect(() =>
      readingBatchCommandRequestSchema.parse({ entryIds: ['entry-1', 'entry-1'], command: 'archive' }),
    ).toThrow();
    const largeExplicitSelection = Array.from({ length: 101 }, (_, index) => `entry-${index}`);
    expect(
      readingBatchCommandRequestSchema.parse({ entryIds: largeExplicitSelection, command: 'star' }).entryIds,
    ).toHaveLength(101);

    const state = {
      entryId: 'entry-1',
      isRead: true,
      readAtMs: 500,
      isStarred: true,
      starredAtMs: 400,
      isSavedForLater: false,
      savedForLaterAtMs: null,
      isArchived: true,
      archivedAtMs: 500,
    };
    expect(
      readingBatchCommandResponseSchema.parse({
        success: true,
        data: {
          items: [state],
          affectedCount: 1,
          counts: { inbox: 1, unread: 1, favorite: 1, later: 0, archive: 1 },
        },
      }).data,
    ).toEqual({
      items: [state],
      affectedCount: 1,
      counts: { inbox: 1, unread: 1, favorite: 1, later: 0, archive: 1 },
    });
    expect(() =>
      readingBatchCommandResponseSchema.parse({
        success: true,
        data: {
          items: [state, state],
          affectedCount: 1,
          counts: { inbox: 1, unread: 1, favorite: 1, later: 0, archive: 1 },
        },
      }),
    ).toThrow();
    expect(() =>
      readingBatchCommandResponseSchema.parse({
        success: true,
        data: {
          items: [state],
          affectedCount: 2,
          counts: { inbox: 1, unread: 1, favorite: 1, later: 0, archive: 1 },
        },
      }),
    ).toThrow();
  });
});
