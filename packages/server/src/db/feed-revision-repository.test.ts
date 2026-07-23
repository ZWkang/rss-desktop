import type { Entry, Feed } from '@agent-collab/contracts';
import { describe, expect, test } from 'bun:test';

import { createDatabase } from './client';
import { createFeedRepository } from './feed-repository';

const FEED: Feed = {
  id: 'feed-1',
  url: 'https://example.com/feed.xml',
  siteUrl: null,
  title: 'Feed',
  description: null,
  format: 'rss',
  folderId: null,
  lastCheckedAtMs: 1_000,
  lastSuccessfulAtMs: 1_000,
  lastHttpStatus: 200,
  consecutiveFailureCount: 0,
  lastError: null,
  entryCount: 2,
  createdAtMs: 1_000,
};

const ENTRY_A: Entry = {
  id: 'entry-a',
  feedId: FEED.id,
  sourceKey: 'source-a',
  url: 'https://example.com/a',
  title: 'A',
  author: 'Author',
  summary: 'Summary A',
  contentHtml: '<p>Alpha</p>',
  contentText: null,
  publishedAtMs: 900,
  updatedAtMs: 950,
  createdAtMs: 1_000,
};

const ENTRY_B: Entry = {
  ...ENTRY_A,
  id: 'entry-b',
  sourceKey: 'source-b',
  url: 'https://example.com/b',
  title: 'B',
  summary: 'Summary B',
  contentHtml: '<p>Beta</p>',
  createdAtMs: 1_001,
};

describe('feed revision transaction', () => {
  test('runs creation consumers in order inside the Feed transaction and rolls back every fact on failure', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    database.connection.run('CREATE TABLE consumer_writes (consumer_order INTEGER NOT NULL)');
    const observations: Array<{ order: number; feedId: string; insertedEntryIds: readonly string[] }> = [];
    const repository = createFeedRepository(database.connection, {
      transactionConsumers: [
        ({ connection, feedId, changeSet }) => {
          observations.push({
            order: 1,
            feedId,
            insertedEntryIds: changeSet.insertedEntryIds,
          });
          connection.run('INSERT INTO consumer_writes (consumer_order) VALUES (1)');
        },
        async ({ connection, feedId, changeSet }) => {
          observations.push({
            order: 2,
            feedId,
            insertedEntryIds: changeSet.insertedEntryIds,
          });
          connection.run('INSERT INTO consumer_writes (consumer_order) VALUES (2)');
        },
      ],
    });

    try {
      expect(() =>
        repository.createFeed(FEED, [ENTRY_A, ENTRY_B], {
          validators: { etag: '"v1"', lastModified: null },
        }),
      ).toThrow('Feed write transaction consumers must complete synchronously');
      expect(observations).toEqual([
        { order: 1, feedId: FEED.id, insertedEntryIds: [ENTRY_A.id, ENTRY_B.id] },
        { order: 2, feedId: FEED.id, insertedEntryIds: [ENTRY_A.id, ENTRY_B.id] },
      ]);
      expect(
        database.connection
          .query<
            {
              feed_count: number;
              entry_count: number;
              revision_count: number;
              state_count: number;
              search_count: number;
              consumer_count: number;
            },
            []
          >(
            `SELECT
               (SELECT COUNT(*) FROM feeds) AS feed_count,
               (SELECT COUNT(*) FROM entries) AS entry_count,
               (SELECT COUNT(*) FROM entry_revisions) AS revision_count,
               (SELECT COUNT(*) FROM entry_reading_states) AS state_count,
               (SELECT COUNT(*) FROM entry_search_documents) AS search_count,
               (SELECT COUNT(*) FROM consumer_writes) AS consumer_count`,
          )
          .get(),
      ).toEqual({
        feed_count: 0,
        entry_count: 0,
        revision_count: 0,
        state_count: 0,
        search_count: 0,
        consumer_count: 0,
      });
    } finally {
      database.close();
    }
  });

  test('runs refresh consumers after stable classification and rolls back inserted and revised facts on failure', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    database.connection.run('CREATE TABLE consumer_writes (entry_id TEXT NOT NULL)');
    const seedRepository = createFeedRepository(database.connection);
    seedRepository.createFeed(FEED, [ENTRY_A], {
      validators: { etag: '"v1"', lastModified: null },
    });
    const observations: Array<{ feedId: string; changeSet: unknown }> = [];
    const repository = createFeedRepository(database.connection, {
      transactionConsumers: [
        ({ connection, feedId, changeSet }) => {
          observations.push({ feedId, changeSet });
          connection.query('INSERT INTO consumer_writes (entry_id) VALUES (?)').run(changeSet.insertedEntryIds[0]!);
          throw new Error('refresh consumer rejected');
        },
      ],
    });

    try {
      expect(() =>
        repository.recordSuccessfulFetch(
          {
            ...FEED,
            title: 'Renamed Feed',
            lastCheckedAtMs: 2_000,
            lastSuccessfulAtMs: 2_000,
            entryCount: 2,
          },
          [{ ...ENTRY_A, id: 'temporary-a', title: 'A revised', createdAtMs: 2_000 }, ENTRY_B],
          { etag: '"v2"', lastModified: 'Thu, 24 Jul 2026 00:00:00 GMT' },
        ),
      ).toThrow('refresh consumer rejected');
      expect(observations).toEqual([
        {
          feedId: FEED.id,
          changeSet: {
            insertedEntryIds: [ENTRY_B.id],
            revisedEntryIds: [ENTRY_A.id],
            unchangedEntryIds: [],
          },
        },
      ]);
      expect(repository.getFeedFetchState(FEED.id)).toMatchObject({
        feed: {
          title: FEED.title,
          lastCheckedAtMs: FEED.lastCheckedAtMs,
          entryCount: 1,
        },
        validators: { etag: '"v1"', lastModified: null },
      });
      expect(repository.listEntries(FEED.id, { limit: 10 }).entries).toEqual([ENTRY_A]);
      expect(
        database.connection
          .query<{ sequence_no: number; is_current: number; title: string }, string>(
            `SELECT sequence_no, is_current, title
               FROM entry_revisions WHERE entry_id = ? ORDER BY sequence_no`,
          )
          .all(ENTRY_A.id),
      ).toEqual([{ sequence_no: 1, is_current: 1, title: ENTRY_A.title }]);
      expect(
        database.connection
          .query<{ title_text: string; feed_title_text: string }, string>(
            'SELECT title_text, feed_title_text FROM entry_search_documents WHERE entry_id = ?',
          )
          .get(ENTRY_A.id),
      ).toEqual({ title_text: 'a', feed_title_text: 'feed' });
      expect(
        database.connection.query<{ count: number }, []>('SELECT COUNT(*) AS count FROM consumer_writes').get(),
      ).toEqual({ count: 0 });
    } finally {
      database.close();
    }
  });

  test('classifies every created entry as inserted and writes its initial revision atomically', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    try {
      const result = createFeedRepository(database.connection).createFeed(FEED, [ENTRY_A, ENTRY_B], {
        validators: { etag: '"v1"', lastModified: null },
      });
      expect(result).toEqual({
        feed: { ...FEED, entryCount: 2 },
        changeSet: {
          insertedEntryIds: [ENTRY_A.id, ENTRY_B.id],
          revisedEntryIds: [],
          unchangedEntryIds: [],
        },
      });
      expect(
        database.connection
          .query<{ entry_id: string; sequence_no: number; is_current: number; discovered_at_ms: number }, []>(
            `SELECT entry_id, sequence_no, is_current, discovered_at_ms
               FROM entry_revisions ORDER BY entry_id`,
          )
          .all(),
      ).toEqual([
        { entry_id: ENTRY_A.id, sequence_no: 1, is_current: 1, discovered_at_ms: ENTRY_A.createdAtMs },
        { entry_id: ENTRY_B.id, sequence_no: 1, is_current: 1, discovered_at_ms: ENTRY_B.createdAtMs },
      ]);
    } finally {
      database.close();
    }
  });

  test('returns one stable ordered classification for unchanged, inserted, and revised entries', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    try {
      const repository = createFeedRepository(database.connection);
      repository.createFeed(FEED, [ENTRY_A, ENTRY_B], {
        validators: { etag: '"v1"', lastModified: null },
      });
      database.connection
        .query(
          `UPDATE entry_reading_states
              SET read_at_ms = 1_500, starred_at_ms = 1_501,
                  saved_for_later_at_ms = 1_502, archived_at_ms = 1_503
            WHERE entry_id = ?`,
        )
        .run(ENTRY_B.id);
      database.connection
        .query(`INSERT INTO entry_reading_positions (entry_id, progress, updated_at_ms) VALUES (?, ?, ?)`)
        .run(ENTRY_B.id, 0.75, 1_504);
      database.connection
        .query(
          `INSERT INTO reading_scope_positions (
            scope_key, scope_kind, scope_ref_id, anchor_entry_id, updated_at_ms
          ) VALUES (?, ?, ?, ?, ?)`,
        )
        .run('inbox', 'inbox', null, ENTRY_B.id, 1_505);

      const incomingUnchanged = {
        ...ENTRY_A,
        id: 'temporary-a',
        contentHtml: '<article data-change="markup"> Alpha </article>',
        contentText: 'ignored',
        updatedAtMs: 9_999,
        createdAtMs: 2_000,
      };
      const incomingInserted: Entry = {
        ...ENTRY_A,
        id: 'entry-c',
        sourceKey: 'source-c',
        url: 'https://example.com/c',
        title: 'C',
        contentHtml: '<p>Gamma</p>',
        createdAtMs: 2_000,
      };
      const incomingRevised = {
        ...ENTRY_B,
        id: 'temporary-b',
        title: 'B revised',
        contentHtml: '<p>Beta revised</p>',
        updatedAtMs: 100,
        createdAtMs: 2_000,
      };
      const result = repository.recordSuccessfulFetch(
        {
          ...FEED,
          lastCheckedAtMs: 2_000,
          lastSuccessfulAtMs: 2_000,
          entryCount: 3,
        },
        [incomingUnchanged, incomingInserted, incomingRevised],
        { etag: '"v2"', lastModified: null },
      );

      expect(result.changeSet).toEqual({
        insertedEntryIds: [incomingInserted.id],
        revisedEntryIds: [ENTRY_B.id],
        unchangedEntryIds: [ENTRY_A.id],
      });
      expect(repository.listEntries(FEED.id, { limit: 10 }).entries).toEqual(
        expect.arrayContaining([
          ENTRY_A,
          incomingInserted,
          {
            ...incomingRevised,
            id: ENTRY_B.id,
            feedId: ENTRY_B.feedId,
            sourceKey: ENTRY_B.sourceKey,
            createdAtMs: ENTRY_B.createdAtMs,
          },
        ]),
      );
      expect(
        database.connection
          .query<{ sequence_no: number; is_current: number; title: string }, string>(
            `SELECT sequence_no, is_current, title
               FROM entry_revisions WHERE entry_id = ? ORDER BY sequence_no`,
          )
          .all(ENTRY_B.id),
      ).toEqual([
        { sequence_no: 1, is_current: 0, title: ENTRY_B.title },
        { sequence_no: 2, is_current: 1, title: incomingRevised.title },
      ]);
      expect(
        database.connection
          .query<
            {
              read_at_ms: number;
              starred_at_ms: number;
              saved_for_later_at_ms: number;
              archived_at_ms: number;
            },
            string
          >(
            `SELECT read_at_ms, starred_at_ms, saved_for_later_at_ms, archived_at_ms
               FROM entry_reading_states WHERE entry_id = ?`,
          )
          .get(ENTRY_B.id),
      ).toEqual({
        read_at_ms: 1_500,
        starred_at_ms: 1_501,
        saved_for_later_at_ms: 1_502,
        archived_at_ms: 1_503,
      });
      expect(
        database.connection
          .query<{ progress: number; updated_at_ms: number }, string>(
            'SELECT progress, updated_at_ms FROM entry_reading_positions WHERE entry_id = ?',
          )
          .get(ENTRY_B.id),
      ).toEqual({ progress: 0.75, updated_at_ms: 1_504 });
      expect(
        database.connection
          .query<{ anchor_entry_id: string; updated_at_ms: number }, []>(
            `SELECT anchor_entry_id, updated_at_ms FROM reading_scope_positions WHERE scope_key = 'inbox'`,
          )
          .get(),
      ).toEqual({ anchor_entry_id: ENTRY_B.id, updated_at_ms: 1_505 });
      expect(
        database.connection
          .query<{ title_text: string; html_text: string }, string>(
            `SELECT title_text, html_text FROM entry_search_documents WHERE entry_id = ?`,
          )
          .get(ENTRY_B.id),
      ).toEqual({ title_text: 'b revised', html_text: 'beta revised' });
    } finally {
      database.close();
    }
  });

  test('creates sequence three when content returns from B to historical A', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    try {
      const repository = createFeedRepository(database.connection);
      repository.createFeed(FEED, [ENTRY_A], {
        validators: { etag: null, lastModified: null },
      });
      repository.recordSuccessfulFetch(
        { ...FEED, lastCheckedAtMs: 2_000, lastSuccessfulAtMs: 2_000 },
        [{ ...ENTRY_A, id: 'temporary-b', title: 'B', createdAtMs: 2_000 }],
        { etag: null, lastModified: null },
      );
      const reverted = repository.recordSuccessfulFetch(
        { ...FEED, lastCheckedAtMs: 3_000, lastSuccessfulAtMs: 3_000 },
        [{ ...ENTRY_A, id: 'temporary-a2', updatedAtMs: 99_999, createdAtMs: 3_000 }],
        { etag: null, lastModified: null },
      );
      expect(reverted.changeSet.revisedEntryIds).toEqual([ENTRY_A.id]);
      expect(
        database.connection
          .query<{ sequence_no: number; is_current: number; title: string }, string>(
            `SELECT sequence_no, is_current, title
               FROM entry_revisions WHERE entry_id = ? ORDER BY sequence_no`,
          )
          .all(ENTRY_A.id),
      ).toEqual([
        { sequence_no: 1, is_current: 0, title: 'A' },
        { sequence_no: 2, is_current: 0, title: 'B' },
        { sequence_no: 3, is_current: 1, title: 'A' },
      ]);
    } finally {
      database.close();
    }
  });

  test('rolls back metadata, validators, current Entry, revision, and projection for every revised write failure', () => {
    for (const failure of revisedWriteFailures()) {
      const database = createDatabase({ path: ':memory:' });
      database.initialize();
      try {
        const repository = createFeedRepository(database.connection);
        repository.createFeed(FEED, [ENTRY_A], {
          validators: { etag: '"v1"', lastModified: null },
        });
        database.connection.run(failure.trigger);
        expect(() =>
          repository.recordSuccessfulFetch(
            {
              ...FEED,
              title: 'Renamed Feed',
              lastCheckedAtMs: 2_000,
              lastSuccessfulAtMs: 2_000,
            },
            [{ ...ENTRY_A, id: 'temporary', title: 'Revised', createdAtMs: 2_000 }],
            { etag: '"v2"', lastModified: null },
          ),
        ).toThrow(failure.message);
        expect(repository.getFeedFetchState(FEED.id)).toMatchObject({
          feed: { title: FEED.title, lastCheckedAtMs: FEED.lastCheckedAtMs },
          validators: { etag: '"v1"', lastModified: null },
        });
        expect(repository.listEntries(FEED.id, { limit: 10 }).entries).toEqual([ENTRY_A]);
        expect(
          database.connection
            .query<{ sequence_no: number; is_current: number }, string>(
              `SELECT sequence_no, is_current FROM entry_revisions WHERE entry_id = ?`,
            )
            .all(ENTRY_A.id),
        ).toEqual([{ sequence_no: 1, is_current: 1 }]);
        expect(
          database.connection
            .query<{ title_text: string; feed_title_text: string }, string>(
              `SELECT title_text, feed_title_text FROM entry_search_documents WHERE entry_id = ?`,
            )
            .get(ENTRY_A.id),
        ).toEqual({ title_text: 'a', feed_title_text: 'feed' });
      } finally {
        database.close();
      }
    }
  });

  test('rejects duplicate input identities before changing confirmed Feed facts', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    try {
      const repository = createFeedRepository(database.connection);
      repository.createFeed(FEED, [ENTRY_A], {
        validators: { etag: '"v1"', lastModified: null },
      });
      expect(() =>
        repository.recordSuccessfulFetch(
          { ...FEED, lastCheckedAtMs: 2_000, lastSuccessfulAtMs: 2_000 },
          [ENTRY_A, { ...ENTRY_A, id: 'duplicate-input' }],
          { etag: '"v2"', lastModified: null },
        ),
      ).toThrow('Duplicate Entry source key in feed result');
      expect(repository.getFeedFetchState(FEED.id)).toMatchObject({
        feed: { lastCheckedAtMs: FEED.lastCheckedAtMs },
        validators: { etag: '"v1"' },
      });
    } finally {
      database.close();
    }
  });
});

function revisedWriteFailures(): readonly { trigger: string; message: string }[] {
  return [
    {
      trigger: `
        CREATE TRIGGER reject_current_flip
        BEFORE UPDATE OF is_current ON entry_revisions
        BEGIN SELECT RAISE(ABORT, 'current flip rejected'); END
      `,
      message: 'current flip rejected',
    },
    {
      trigger: `
        CREATE TRIGGER reject_revision_insert
        BEFORE INSERT ON entry_revisions
        BEGIN SELECT RAISE(ABORT, 'revision insert rejected'); END
      `,
      message: 'revision insert rejected',
    },
    {
      trigger: `
        CREATE TRIGGER reject_entry_update
        BEFORE UPDATE OF title ON entries
        BEGIN SELECT RAISE(ABORT, 'entry update rejected'); END
      `,
      message: 'entry update rejected',
    },
    {
      trigger: `
        CREATE TRIGGER reject_projection_replace
        BEFORE UPDATE OF title_text ON entry_search_documents
        BEGIN SELECT RAISE(ABORT, 'projection replace rejected'); END
      `,
      message: 'projection replace rejected',
    },
  ];
}
