import type { Entry, Feed, ReadingScope } from '@agent-collab/contracts';
import { describe, expect, test } from 'bun:test';

import { createDatabase } from './client';
import { createFeedRepository } from './feed-repository';
import { createReadingRepository, ReadingRepositoryError } from './reading-repository';

const FEED_A: Feed = {
  id: 'feed-a',
  url: 'https://a.example/feed.xml',
  siteUrl: null,
  title: 'Feed A',
  description: null,
  format: 'rss',
  folderId: null,
  lastCheckedAtMs: 10,
  lastSuccessfulAtMs: 10,
  lastHttpStatus: 200,
  consecutiveFailureCount: 0,
  lastError: null,
  entryCount: 0,
  createdAtMs: 10,
};

const FEED_B: Feed = { ...FEED_A, id: 'feed-b', url: 'https://b.example/feed.xml', title: 'Feed B' };

function entry(id: string, feedId: string, createdAtMs: number): Entry {
  return {
    id,
    feedId,
    sourceKey: `key:${id}`,
    url: null,
    title: id,
    author: null,
    summary: null,
    contentHtml: null,
    contentText: id,
    publishedAtMs: null,
    updatedAtMs: null,
    createdAtMs,
  };
}

function seed() {
  const database = createDatabase({ path: ':memory:' });
  database.initialize();
  const feeds = createFeedRepository(database.connection);
  feeds.createFeed(FEED_A, [entry('entry-b', FEED_A.id, 200), entry('entry-a', FEED_A.id, 200)], {
    validators: { etag: null, lastModified: null },
  });
  feeds.createFeed(FEED_B, [entry('entry-c', FEED_B.id, 100)], {
    validators: { etag: null, lastModified: null },
  });
  return { database, repository: createReadingRepository(database.connection) };
}

describe('reading repository', () => {
  test('pages inbox with a stable tied-time cursor and filters unread and feed scopes from the same facts', () => {
    const { database, repository } = seed();
    try {
      repository.setReadState('entry-b', 'mark-read', 250);

      const firstPage = repository.listEntries({ scope: { kind: 'inbox' }, limit: 1 });
      expect(firstPage.entries.map((item) => item.entry.id)).toEqual(['entry-b']);
      expect(firstPage.entries[0]?.state).toEqual({
        entryId: 'entry-b',
        isRead: true,
        readAtMs: 250,
        isStarred: false,
        starredAtMs: null,
        isSavedForLater: false,
        savedForLaterAtMs: null,
        isArchived: false,
        archivedAtMs: null,
      });
      expect(firstPage.nextCursor).not.toBeNull();

      const secondPage = repository.listEntries({
        scope: { kind: 'inbox' },
        limit: 1,
        cursor: firstPage.nextCursor ?? undefined,
      });
      expect(secondPage.entries.map((item) => item.entry.id)).toEqual(['entry-a']);
      expect(secondPage.nextCursor).not.toBeNull();
      const thirdPage = repository.listEntries({
        scope: { kind: 'inbox' },
        limit: 1,
        cursor: secondPage.nextCursor ?? undefined,
      });
      expect(thirdPage.entries.map((item) => item.entry.id)).toEqual(['entry-c']);
      expect(thirdPage.nextCursor).toBeNull();

      expect(
        repository.listEntries({ scope: { kind: 'unread' }, limit: 10 }).entries.map((item) => item.entry.id),
      ).toEqual(['entry-a', 'entry-c']);
      expect(
        repository
          .listEntries({ scope: { kind: 'feed', feedId: FEED_A.id }, limit: 10 })
          .entries.map((item) => item.entry.id),
      ).toEqual(['entry-b', 'entry-a']);
      expect(repository.getCounts()).toEqual({ inbox: 3, unread: 2, favorite: 0, later: 0, archive: 0 });
    } finally {
      database.close();
    }
  });

  test('rejects malformed cursors and exposes a missing state row as database corruption', () => {
    const { database, repository } = seed();
    try {
      expect(() => repository.listEntries({ scope: { kind: 'inbox' }, limit: 10, cursor: 'bad' })).toThrow(
        new ReadingRepositoryError('INVALID_READING_CURSOR', 'Invalid reading cursor'),
      );
      const incomplete = Buffer.from(JSON.stringify({ createdAtMs: 200 })).toString('base64url');
      expect(() => repository.listEntries({ scope: { kind: 'inbox' }, limit: 10, cursor: incomplete })).toThrow(
        'Invalid reading cursor',
      );

      database.connection.query("DELETE FROM entry_reading_states WHERE entry_id = 'entry-a'").run();
      for (const scope of [
        { kind: 'inbox' },
        { kind: 'unread' },
        { kind: 'feed', feedId: FEED_A.id },
      ] satisfies ReadingScope[]) {
        expect(() => repository.listEntries({ scope, limit: 10 })).toThrow('Reading state missing for entry: entry-a');
      }
      expect(() => repository.getCounts()).toThrow('Reading state missing for entry: entry-a');
    } finally {
      database.close();
    }
  });

  test('marks entries read and unread idempotently and returns committed counts', () => {
    const { database, repository } = seed();
    try {
      expect(repository.setReadState('entry-a', 'mark-read', 300)).toEqual({
        state: {
          entryId: 'entry-a',
          isRead: true,
          readAtMs: 300,
          isStarred: false,
          starredAtMs: null,
          isSavedForLater: false,
          savedForLaterAtMs: null,
          isArchived: false,
          archivedAtMs: null,
        },
        counts: { inbox: 3, unread: 2, favorite: 0, later: 0, archive: 0 },
      });
      expect(repository.setReadState('entry-a', 'mark-read', 999)).toEqual({
        state: {
          entryId: 'entry-a',
          isRead: true,
          readAtMs: 300,
          isStarred: false,
          starredAtMs: null,
          isSavedForLater: false,
          savedForLaterAtMs: null,
          isArchived: false,
          archivedAtMs: null,
        },
        counts: { inbox: 3, unread: 2, favorite: 0, later: 0, archive: 0 },
      });
      expect(repository.setReadState('entry-a', 'mark-unread', 1_000)).toEqual({
        state: {
          entryId: 'entry-a',
          isRead: false,
          readAtMs: null,
          isStarred: false,
          starredAtMs: null,
          isSavedForLater: false,
          savedForLaterAtMs: null,
          isArchived: false,
          archivedAtMs: null,
        },
        counts: { inbox: 3, unread: 3, favorite: 0, later: 0, archive: 0 },
      });
      expect(repository.setReadState('entry-a', 'mark-unread', 1_001)).toEqual({
        state: {
          entryId: 'entry-a',
          isRead: false,
          readAtMs: null,
          isStarred: false,
          starredAtMs: null,
          isSavedForLater: false,
          savedForLaterAtMs: null,
          isArchived: false,
          archivedAtMs: null,
        },
        counts: { inbox: 3, unread: 3, favorite: 0, later: 0, archive: 0 },
      });

      expect(() => repository.setReadState('missing', 'mark-read', 1)).toThrow(
        new ReadingRepositoryError('ENTRY_NOT_FOUND', 'Entry not found: missing'),
      );
    } finally {
      database.close();
    }
  });

  test('keeps collection commands independent and applies archive as one composite state transition', () => {
    const { database, repository } = seed();
    try {
      expect(repository.setReadState('entry-a', 'star', 300).state).toEqual({
        entryId: 'entry-a',
        isRead: false,
        readAtMs: null,
        isStarred: true,
        starredAtMs: 300,
        isSavedForLater: false,
        savedForLaterAtMs: null,
        isArchived: false,
        archivedAtMs: null,
      });
      expect(repository.setReadState('entry-a', 'star', 999).state.starredAtMs).toBe(300);
      expect(repository.setReadState('entry-a', 'save-for-later', 1_000).state).toMatchObject({
        isRead: false,
        readAtMs: null,
        isStarred: true,
        starredAtMs: 300,
        isSavedForLater: true,
        savedForLaterAtMs: 1_000,
      });

      expect(repository.setReadState('entry-a', 'archive', 1_100).state).toEqual({
        entryId: 'entry-a',
        isRead: true,
        readAtMs: 1_100,
        isStarred: true,
        starredAtMs: 300,
        isSavedForLater: false,
        savedForLaterAtMs: null,
        isArchived: true,
        archivedAtMs: 1_100,
      });
      expect(repository.setReadState('entry-a', 'archive', 9_999).state).toMatchObject({
        readAtMs: 1_100,
        starredAtMs: 300,
        savedForLaterAtMs: null,
        archivedAtMs: 1_100,
      });
      expect(repository.setReadState('entry-a', 'mark-unread', 1_101).state).toMatchObject({
        isRead: false,
        readAtMs: null,
        isArchived: true,
      });
      expect(repository.setReadState('entry-a', 'save-for-later', 1_102).state).toMatchObject({
        isSavedForLater: true,
        savedForLaterAtMs: 1_102,
        isArchived: true,
      });
      expect(repository.setReadState('entry-a', 'unarchive', 1_200).state).toMatchObject({
        isRead: true,
        readAtMs: 1_200,
        isStarred: true,
        starredAtMs: 300,
        isSavedForLater: false,
        savedForLaterAtMs: null,
        isArchived: false,
        archivedAtMs: null,
      });
      expect(repository.setReadState('entry-a', 'unstar', 1_300).state.starredAtMs).toBeNull();
      expect(repository.setReadState('entry-a', 'star', 1_400).state.starredAtMs).toBe(1_400);
      expect(repository.setReadState('entry-a', 'save-for-later', 1_500).state.savedForLaterAtMs).toBe(1_500);
      expect(repository.setReadState('entry-a', 'remove-from-later', 1_600).state.savedForLaterAtMs).toBeNull();
    } finally {
      database.close();
    }
  });

  test('filters and stably pages collection views by their own timestamps and reports all entry-point counts', () => {
    const { database, repository } = seed();
    try {
      database.connection
        .query(
          `UPDATE entry_reading_states
           SET starred_at_ms = CASE entry_id
             WHEN 'entry-a' THEN 500
             WHEN 'entry-b' THEN 500
             WHEN 'entry-c' THEN 600
           END,
           saved_for_later_at_ms = CASE entry_id
             WHEN 'entry-a' THEN 700
             WHEN 'entry-b' THEN 700
             ELSE NULL
           END`,
        )
        .run();

      const favoriteFirst = repository.listEntries({ scope: { kind: 'favorite' }, limit: 1 });
      expect(favoriteFirst.entries.map((item) => item.entry.id)).toEqual(['entry-c']);
      expect(favoriteFirst.nextCursor).not.toBeNull();
      const favoriteSecond = repository.listEntries({
        scope: { kind: 'favorite' },
        limit: 1,
        cursor: favoriteFirst.nextCursor ?? undefined,
      });
      expect(favoriteSecond.entries.map((item) => item.entry.id)).toEqual(['entry-b']);
      expect(
        repository
          .listEntries({
            scope: { kind: 'favorite' },
            limit: 1,
            cursor: favoriteSecond.nextCursor ?? undefined,
          })
          .entries.map((item) => item.entry.id),
      ).toEqual(['entry-a']);

      const laterFirst = repository.listEntries({ scope: { kind: 'later' }, limit: 1 });
      expect(laterFirst.entries.map((item) => item.entry.id)).toEqual(['entry-b']);
      expect(() =>
        repository.listEntries({
          scope: { kind: 'archive' },
          limit: 1,
          cursor: laterFirst.nextCursor ?? undefined,
        }),
      ).toThrow('Invalid reading cursor');

      repository.setReadState('entry-b', 'archive', 800);
      repository.setReadState('entry-a', 'archive', 900);
      expect(
        repository.listEntries({ scope: { kind: 'inbox' }, limit: 10 }).entries.map((item) => item.entry.id),
      ).toEqual(['entry-c']);
      expect(
        repository.listEntries({ scope: { kind: 'unread' }, limit: 10 }).entries.map((item) => item.entry.id),
      ).toEqual(['entry-c']);
      expect(repository.listEntries({ scope: { kind: 'feed', feedId: FEED_A.id }, limit: 10 }).entries).toEqual([]);
      expect(repository.listEntries({ scope: { kind: 'later' }, limit: 10 }).entries).toEqual([]);
      expect(
        repository.listEntries({ scope: { kind: 'favorite' }, limit: 10 }).entries.map((item) => item.entry.id),
      ).toEqual(['entry-c', 'entry-b', 'entry-a']);
      expect(
        repository.listEntries({ scope: { kind: 'archive' }, limit: 10 }).entries.map((item) => item.entry.id),
      ).toEqual(['entry-a', 'entry-b']);
      expect(repository.getCounts()).toEqual({ inbox: 1, unread: 1, favorite: 3, later: 0, archive: 2 });

      repository.setReadState('entry-a', 'unarchive', 1_000);
      expect(repository.getCounts()).toEqual({ inbox: 2, unread: 1, favorite: 3, later: 0, archive: 1 });
      expect(
        repository.listEntries({ scope: { kind: 'inbox' }, limit: 10 }).entries.map((item) => item.entry.id),
      ).toEqual(['entry-a', 'entry-c']);
    } finally {
      database.close();
    }
  });

  test('applies an explicit batch atomically and reports only entries whose state actually changed', () => {
    const { database, repository } = seed();
    try {
      const first = repository.commandBatch({ entryIds: ['entry-a', 'entry-b'], command: 'star' }, 700);
      expect(first.items.map((state) => [state.entryId, state.starredAtMs])).toEqual([
        ['entry-a', 700],
        ['entry-b', 700],
      ]);
      expect(first.affectedCount).toBe(2);
      expect(first.counts).toEqual({ inbox: 3, unread: 3, favorite: 2, later: 0, archive: 0 });

      const idempotent = repository.commandBatch({ entryIds: ['entry-a', 'entry-b'], command: 'star' }, 900);
      expect(idempotent.items.map((state) => state.starredAtMs)).toEqual([700, 700]);
      expect(idempotent.affectedCount).toBe(0);

      expect(() => repository.commandBatch({ entryIds: ['entry-a', 'missing'], command: 'unstar' }, 1_000)).toThrow(
        new ReadingRepositoryError('ENTRY_NOT_FOUND', 'Entry not found: missing'),
      );
      expect(
        repository.listEntries({ scope: { kind: 'favorite' }, limit: 10 }).entries.map((item) => item.entry.id),
      ).toEqual(['entry-b', 'entry-a']);

      const archived = repository.commandBatch({ entryIds: ['entry-a', 'entry-c'], command: 'archive' }, 1_100);
      expect(archived.affectedCount).toBe(2);
      expect(archived.items.map((state) => state.entryId)).toEqual(['entry-a', 'entry-c']);
      expect(archived.items.every((state) => state.isRead && state.isArchived && !state.isSavedForLater)).toBe(true);
      expect(archived.counts).toEqual({ inbox: 1, unread: 1, favorite: 2, later: 0, archive: 2 });
    } finally {
      database.close();
    }
  });
});
