import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Entry, Feed } from '@agent-collab/contracts';
import { describe, expect, test } from 'bun:test';

import { createDatabase } from './client';
import { createFeedRepository } from './feed-repository';

const FEED: Feed = {
  id: 'feed-1',
  url: 'https://example.com/feed.xml',
  siteUrl: 'https://example.com/',
  title: 'Example Feed',
  description: 'A feed used by the repository test',
  format: 'rss',
  folderId: null,
  lastCheckedAtMs: 2_000,
  lastSuccessfulAtMs: 2_000,
  lastHttpStatus: 200,
  consecutiveFailureCount: 0,
  lastError: null,
  entryCount: 0,
  createdAtMs: 1_000,
};

const ENTRIES: Entry[] = [
  {
    id: 'entry-2',
    feedId: FEED.id,
    sourceKey: 'guid:2',
    url: 'https://example.com/posts/2',
    title: 'Second',
    author: null,
    summary: null,
    contentHtml: null,
    contentText: 'Second post',
    publishedAtMs: 1_900,
    updatedAtMs: null,
    createdAtMs: 2_000,
  },
  {
    id: 'entry-1',
    feedId: FEED.id,
    sourceKey: 'guid:1',
    url: 'https://example.com/posts/1',
    title: 'First',
    author: 'Author',
    summary: 'Summary',
    contentHtml: '<p>First post</p>',
    contentText: null,
    publishedAtMs: 900,
    updatedAtMs: 950,
    createdAtMs: 1_000,
  },
];

const SECOND_FEED: Feed = {
  ...FEED,
  id: 'feed-2',
  url: 'https://second.example.com/feed.xml',
  siteUrl: 'https://second.example.com/',
  title: 'Second Feed',
  createdAtMs: 500,
};

const SECOND_FEED_ENTRY: Entry = {
  ...ENTRIES[0],
  id: 'entry-3',
  feedId: SECOND_FEED.id,
  sourceKey: 'guid:3',
  url: 'https://second.example.com/posts/3',
  title: 'Third',
};

type ReadingStateRow = { entry_id: string; read_at_ms: number | null };

describe('feed repository', () => {
  test('persists subscriptions transactionally and returns stable data after reopening the file', () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-feed-repository-'));
    const databasePath = join(directory, 'feeds.sqlite');

    try {
      const firstDatabase = createDatabase({ path: databasePath });
      firstDatabase.initialize();
      const firstRepository = createFeedRepository(firstDatabase.connection);
      expect(
        firstRepository.createFeed(FEED, ENTRIES, {
          validators: { etag: '"fixture-v1"', lastModified: 'Wed, 16 Jul 2025 00:00:00 GMT' },
        }).entryCount,
      ).toBe(2);
      firstDatabase.close();

      const reopenedDatabase = createDatabase({ path: databasePath });
      reopenedDatabase.initialize();
      const reopenedRepository = createFeedRepository(reopenedDatabase.connection);

      expect(reopenedRepository.listFeeds()).toEqual([{ ...FEED, entryCount: 2 }]);
      expect(reopenedRepository.getFeedByUrl(FEED.url)?.id).toBe(FEED.id);
      expect(reopenedRepository.getFeed(FEED.id)?.entryCount).toBe(2);
      expect(reopenedRepository.getFeedFetchState(FEED.id)).toEqual({
        feed: { ...FEED, entryCount: 2 },
        validators: { etag: '"fixture-v1"', lastModified: 'Wed, 16 Jul 2025 00:00:00 GMT' },
      });
      expect(reopenedRepository.listEntries(FEED.id, { limit: 1 })).toEqual({
        entries: [ENTRIES[0]],
        nextCursor: expect.any(String),
      });
      const firstPage = reopenedRepository.listEntries(FEED.id, { limit: 1 });
      expect(reopenedRepository.listEntries(FEED.id, { limit: 1, cursor: firstPage.nextCursor ?? undefined })).toEqual({
        entries: [ENTRIES[1]],
        nextCursor: null,
      });

      reopenedRepository.createFeed(SECOND_FEED, [SECOND_FEED_ENTRY], {
        validators: { etag: null, lastModified: null },
      });
      const allEntriesFirstPage = reopenedRepository.listAllEntries({ limit: 2 });
      expect(allEntriesFirstPage).toEqual({
        entries: [SECOND_FEED_ENTRY, ENTRIES[0]],
        nextCursor: expect.any(String),
      });
      expect(
        reopenedRepository.listAllEntries({ limit: 2, cursor: allEntriesFirstPage.nextCursor ?? undefined }),
      ).toEqual({ entries: [ENTRIES[1]], nextCursor: null });
      reopenedDatabase.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('creates the folder path atomically and assigns the new feed to the deepest folder', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const repository = createFeedRepository(database.connection);

    try {
      const created = repository.createFeed(FEED, [ENTRIES[1]], {
        folderPath: ['Tech', 'Nested'],
        validators: { etag: null, lastModified: null },
      });
      expect(created.folderId).not.toBeNull();

      const folders = database.connection.query<{ name: string; id: string }, []>('SELECT id, name FROM folders').all();
      const nested = folders.find((folder) => folder.name === 'Nested');
      expect(created.folderId).toBe(nested?.id ?? '');
      expect(repository.getFeed(FEED.id)?.folderId).toBe(created.folderId);
    } finally {
      database.close();
    }
  });

  test('rolls back the folder when the feed transaction fails', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const repository = createFeedRepository(database.connection);

    try {
      expect(() =>
        repository.createFeed(FEED, [ENTRIES[0], { ...ENTRIES[0], id: 'entry-copy' }], {
          folderPath: ['Orphan'],
          validators: { etag: null, lastModified: null },
        }),
      ).toThrow();
      expect(
        database.connection.query<{ count: number }, []>('SELECT COUNT(*) AS count FROM folders').get()?.count,
      ).toBe(0);
      expect(repository.getFeed(FEED.id)).toBeNull();
    } finally {
      database.close();
    }
  });

  test('rolls back a new feed when one of its entries violates the unique source key', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const repository = createFeedRepository(database.connection);

    try {
      expect(() =>
        repository.createFeed(FEED, [ENTRIES[0], { ...ENTRIES[0], id: 'entry-copy' }], {
          validators: { etag: null, lastModified: null },
        }),
      ).toThrow();
      expect(repository.getFeed(FEED.id)).toBeNull();
    } finally {
      database.close();
    }
  });

  test('inserts only new entries on a successful refresh and records explicit fetch failures', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const repository = createFeedRepository(database.connection);

    try {
      repository.createFeed(FEED, [ENTRIES[0]], {
        validators: { etag: '"fixture-v1"', lastModified: 'Wed, 16 Jul 2025 00:00:00 GMT' },
      });
      const refreshedFeed = {
        ...FEED,
        title: 'Renamed Feed',
        lastCheckedAtMs: 3_000,
        lastSuccessfulAtMs: 3_000,
        lastHttpStatus: 206,
      };
      expect(
        repository.recordSuccessfulFetch(refreshedFeed, ENTRIES, { etag: '"fixture-v2"', lastModified: null }),
      ).toEqual({
        feed: { ...refreshedFeed, entryCount: 2 },
        insertedEntryCount: 1,
      });
      expect(repository.getFeedFetchState(FEED.id)?.validators).toEqual({
        etag: '"fixture-v2"',
        lastModified: null,
      });

      expect(
        repository.recordFetchFailure(
          FEED.id,
          {
            code: 'FEED_HTTP_ERROR',
            message: 'Upstream returned HTTP 503',
            atMs: 4_000,
          },
          503,
        ),
      ).toMatchObject({
        id: FEED.id,
        lastCheckedAtMs: 4_000,
        lastSuccessfulAtMs: 3_000,
        lastHttpStatus: 503,
        consecutiveFailureCount: 1,
        lastError: { code: 'FEED_HTTP_ERROR', atMs: 4_000 },
        entryCount: 2,
      });
      expect(
        repository.recordFetchFailure(
          FEED.id,
          { code: 'FEED_FETCH_FAILED', message: 'Connection failed', atMs: 5_000 },
          null,
        ),
      ).toMatchObject({
        lastCheckedAtMs: 5_000,
        lastSuccessfulAtMs: 3_000,
        lastHttpStatus: null,
        consecutiveFailureCount: 2,
      });
      expect(repository.getFeedFetchState(FEED.id)?.validators).toEqual({
        etag: '"fixture-v2"',
        lastModified: null,
      });

      expect(
        repository.recordNotModified(FEED.id, 6_000, {
          etag: '"fixture-v3"',
          lastModified: null,
        }),
      ).toMatchObject({
        lastCheckedAtMs: 6_000,
        lastSuccessfulAtMs: 6_000,
        lastHttpStatus: 304,
        consecutiveFailureCount: 0,
        lastError: null,
        entryCount: 2,
      });
      expect(repository.getFeedFetchState(FEED.id)?.validators).toEqual({
        etag: '"fixture-v3"',
        lastModified: null,
      });
    } finally {
      database.close();
    }
  });

  test('creates unread state only for newly inserted entries and preserves duplicate state on refresh', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const repository = createFeedRepository(database.connection);

    try {
      repository.createFeed(FEED, [ENTRIES[0]], {
        validators: { etag: null, lastModified: null },
      });
      expect(
        database.connection
          .query<ReadingStateRow, []>('SELECT entry_id, read_at_ms FROM entry_reading_states ORDER BY entry_id')
          .all(),
      ).toEqual([{ entry_id: ENTRIES[0].id, read_at_ms: null }]);

      database.connection
        .query('UPDATE entry_reading_states SET read_at_ms = ? WHERE entry_id = ?')
        .run(2_500, ENTRIES[0].id);
      repository.recordSuccessfulFetch({ ...FEED, lastCheckedAtMs: 3_000, lastSuccessfulAtMs: 3_000 }, ENTRIES, {
        etag: null,
        lastModified: null,
      });

      expect(
        database.connection
          .query<ReadingStateRow, []>('SELECT entry_id, read_at_ms FROM entry_reading_states ORDER BY entry_id')
          .all(),
      ).toEqual([
        { entry_id: ENTRIES[1].id, read_at_ms: null },
        { entry_id: ENTRIES[0].id, read_at_ms: 2_500 },
      ]);
    } finally {
      database.close();
    }
  });

  test('rolls back feed and entry writes when the unread state insert fails', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    database.connection.run(`
      CREATE TRIGGER reject_reading_state
      BEFORE INSERT ON entry_reading_states
      BEGIN
        SELECT RAISE(ABORT, 'reading state insert rejected');
      END
    `);
    const repository = createFeedRepository(database.connection);

    try {
      expect(() =>
        repository.createFeed(FEED, [ENTRIES[0]], {
          validators: { etag: null, lastModified: null },
        }),
      ).toThrow('reading state insert rejected');
      expect(repository.getFeed(FEED.id)).toBeNull();
      expect(
        database.connection.query<{ count: number }, []>('SELECT COUNT(*) AS count FROM entries').get()?.count,
      ).toBe(0);
    } finally {
      database.close();
    }
  });

  test('rolls back refreshed feed metadata and new entries when unread state creation fails', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const repository = createFeedRepository(database.connection);

    try {
      repository.createFeed(FEED, [ENTRIES[0]], {
        validators: { etag: '"fixture-v1"', lastModified: null },
      });
      database.connection.run(`
        CREATE TRIGGER reject_refreshed_reading_state
        BEFORE INSERT ON entry_reading_states
        WHEN NEW.entry_id = '${ENTRIES[1].id}'
        BEGIN
          SELECT RAISE(ABORT, 'refreshed reading state insert rejected');
        END
      `);

      expect(() =>
        repository.recordSuccessfulFetch(
          { ...FEED, title: 'Should roll back', lastCheckedAtMs: 3_000, lastSuccessfulAtMs: 3_000 },
          ENTRIES,
          { etag: '"fixture-v2"', lastModified: null },
        ),
      ).toThrow('refreshed reading state insert rejected');

      expect(repository.getFeedFetchState(FEED.id)).toEqual({
        feed: { ...FEED, entryCount: 1 },
        validators: { etag: '"fixture-v1"', lastModified: null },
      });
      expect(repository.listEntries(FEED.id, { limit: 10 }).entries).toEqual([ENTRIES[0]]);
      expect(
        database.connection
          .query<ReadingStateRow, []>('SELECT entry_id, read_at_ms FROM entry_reading_states ORDER BY entry_id')
          .all(),
      ).toEqual([{ entry_id: ENTRIES[0].id, read_at_ms: null }]);
    } finally {
      database.close();
    }
  });
});
