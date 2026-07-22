import { describe, expect, test } from 'bun:test';

import {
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
    expect(entryReadingStateSchema.parse({ entryId: 'entry-1', isRead: false, readAtMs: null })).toEqual({
      entryId: 'entry-1',
      isRead: false,
      readAtMs: null,
    });
    expect(entryReadingStateSchema.parse({ entryId: 'entry-1', isRead: true, readAtMs: 123 })).toEqual({
      entryId: 'entry-1',
      isRead: true,
      readAtMs: 123,
    });

    expect(() => entryReadingStateSchema.parse({ entryId: 'entry-1', isRead: true, readAtMs: null })).toThrow();
    expect(() => entryReadingStateSchema.parse({ entryId: 'entry-1', isRead: false, readAtMs: 123 })).toThrow();
    expect(() => entryReadingStateSchema.parse({ entryId: '', isRead: true, readAtMs: -1 })).toThrow();
    expect(() =>
      entryReadingStateSchema.parse({ entryId: 'entry-1', isRead: false, readAtMs: null, archived: false }),
    ).toThrow();
    expect(() =>
      readingEntrySchema.parse({
        entry,
        state: { entryId: 'another-entry', isRead: false, readAtMs: null },
      }),
    ).toThrow();
  });

  test('owns inbox, unread, feed, and recursive folder reading scopes without unrelated placeholders', () => {
    expect(readingScopeSchema.parse({ kind: 'inbox' })).toEqual({ kind: 'inbox' });
    expect(readingScopeSchema.parse({ kind: 'unread' })).toEqual({ kind: 'unread' });
    expect(readingScopeSchema.parse({ kind: 'feed', feedId: 'feed-1' })).toEqual({ kind: 'feed', feedId: 'feed-1' });
    expect(readingScopeSchema.parse({ kind: 'folder', folderId: 'folder-1' })).toEqual({
      kind: 'folder',
      folderId: 'folder-1',
    });

    expect(() => readingScopeSchema.parse({ kind: 'feed', feedId: '' })).toThrow();
    expect(() => readingScopeSchema.parse({ kind: 'folder', folderId: '' })).toThrow();
    expect(() => readingScopeSchema.parse({ kind: 'archive' })).toThrow();
    expect(() => readingScopeSchema.parse({ kind: 'inbox', feedId: 'feed-1' })).toThrow();
    expect(() => readingScopeSchema.parse({ kind: 'folder', folderId: 'folder-1', feedId: 'feed-1' })).toThrow();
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
        data: { affectedCount: 2, counts: { inbox: 5, unread: 1 } },
      }).data,
    ).toEqual({ affectedCount: 2, counts: { inbox: 5, unread: 1 } });

    expect(() => readingScopeUnreadCountResponseSchema.parse({ success: true, data: { unreadCount: -1 } })).toThrow();
    expect(() => readingScopeCommandRequestSchema.parse({ scope, command: 'mark-unread' })).toThrow();
    expect(() => readingScopeCommandRequestSchema.parse({ scope, command: 'mark-read', limit: 10 })).toThrow();
  });

  test('parses reading pages, counts, commands, and action errors', () => {
    const readingEntry = readingEntrySchema.parse({
      entry,
      state: { entryId: entry.id, isRead: false, readAtMs: null },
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

    const counts = { inbox: 3, unread: 2 };
    expect(readingCountsResponseSchema.parse({ success: true, data: counts }).data).toEqual(counts);
    expect(() => readingCountsResponseSchema.parse({ success: true, data: { inbox: 3, unread: -1 } })).toThrow();

    expect(readingEntryCommandRequestSchema.parse({ command: 'mark-read' })).toEqual({ command: 'mark-read' });
    expect(readingEntryCommandRequestSchema.parse({ command: 'mark-unread' })).toEqual({ command: 'mark-unread' });
    expect(() => readingEntryCommandRequestSchema.parse({ command: 'archive' })).toThrow();
    expect(() => readingEntryCommandRequestSchema.parse({ command: 'mark-read', optimistic: true })).toThrow();

    expect(
      readingEntryCommandResponseSchema.parse({
        success: true,
        data: { state: { entryId: entry.id, isRead: true, readAtMs: 456 }, counts },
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
});
