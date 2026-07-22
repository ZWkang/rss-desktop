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
      expect(firstPage.entries[0]?.state).toEqual({ entryId: 'entry-b', isRead: true, readAtMs: 250 });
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
      expect(repository.getCounts()).toEqual({ inbox: 3, unread: 2 });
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
        state: { entryId: 'entry-a', isRead: true, readAtMs: 300 },
        counts: { inbox: 3, unread: 2 },
      });
      expect(repository.setReadState('entry-a', 'mark-read', 999)).toEqual({
        state: { entryId: 'entry-a', isRead: true, readAtMs: 300 },
        counts: { inbox: 3, unread: 2 },
      });
      expect(repository.setReadState('entry-a', 'mark-unread', 1_000)).toEqual({
        state: { entryId: 'entry-a', isRead: false, readAtMs: null },
        counts: { inbox: 3, unread: 3 },
      });
      expect(repository.setReadState('entry-a', 'mark-unread', 1_001)).toEqual({
        state: { entryId: 'entry-a', isRead: false, readAtMs: null },
        counts: { inbox: 3, unread: 3 },
      });

      expect(() => repository.setReadState('missing', 'mark-read', 1)).toThrow(
        new ReadingRepositoryError('ENTRY_NOT_FOUND', 'Entry not found: missing'),
      );
    } finally {
      database.close();
    }
  });
});
