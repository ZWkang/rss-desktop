import type { Entry, Feed } from '@agent-collab/contracts';
import { describe, expect, test } from 'bun:test';

import { createDatabase } from './client';
import { createFeedRepository } from './feed-repository';
import { createTagFeedTransactionConsumer, createTagRepository } from './tag-repository';

const FEED: Feed = {
  id: 'feed-1',
  url: 'https://example.com/feed.xml',
  siteUrl: null,
  title: 'Feed',
  description: null,
  format: 'rss',
  folderId: null,
  lastCheckedAtMs: 10,
  lastSuccessfulAtMs: 10,
  lastHttpStatus: 200,
  consecutiveFailureCount: 0,
  lastError: null,
  entryCount: 1,
  createdAtMs: 10,
};

const ENTRY_A: Entry = {
  id: 'entry-a',
  feedId: FEED.id,
  sourceKey: 'source-a',
  url: null,
  title: 'A',
  author: null,
  summary: null,
  contentHtml: null,
  contentText: null,
  publishedAtMs: null,
  updatedAtMs: null,
  createdAtMs: 11,
};

const ENTRY_B: Entry = {
  ...ENTRY_A,
  id: 'entry-b',
  sourceKey: 'source-b',
  title: 'B',
  createdAtMs: 12,
};

const ENTRY_C: Entry = {
  ...ENTRY_A,
  id: 'entry-c',
  sourceKey: 'source-c',
  title: 'C',
  createdAtMs: 13,
};

describe('Feed default tag transaction consumer', () => {
  test('materializes only inserted entries and leaves revised/unchanged tags untouched', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    try {
      const initialFeedRepository = createFeedRepository(database.connection);
      initialFeedRepository.createFeed({ ...FEED, entryCount: 2 }, [ENTRY_A, ENTRY_C], {
        validators: { etag: null, lastModified: null },
      });
      const tagRepository = createTagRepository(database.connection);
      tagRepository.createTag({ id: 'tag-1', name: 'Tech', normalizedName: 'tech', nowMs: 20 });
      tagRepository.commandFeedDefaultTags({
        feedId: FEED.id,
        tagIds: ['tag-1'],
        command: 'add',
        nowMs: 21,
      });
      tagRepository.commandEntryTags({
        entryIds: [ENTRY_A.id, ENTRY_C.id],
        tagIds: ['tag-1'],
        command: 'add',
        nowMs: 22,
      });

      const repository = createFeedRepository(database.connection, {
        transactionConsumers: [createTagFeedTransactionConsumer({ now: () => 30 })],
      });
      const result = repository.recordSuccessfulFetch(
        { ...FEED, lastCheckedAtMs: 30, lastSuccessfulAtMs: 30, entryCount: 3 },
        [{ ...ENTRY_A, id: 'temporary-a', title: 'A revised' }, ENTRY_C, ENTRY_B],
        { etag: null, lastModified: null },
      );
      expect(result.changeSet).toEqual({
        insertedEntryIds: [ENTRY_B.id],
        revisedEntryIds: [ENTRY_A.id],
        unchangedEntryIds: [ENTRY_C.id],
      });
      expect(tagRepository.listEntryTags(ENTRY_A.id).items[0]?.assignment.assignedAtMs).toBe(22);
      expect(tagRepository.listEntryTags(ENTRY_C.id).items[0]?.assignment.assignedAtMs).toBe(22);
      expect(tagRepository.listEntryTags(ENTRY_B.id).items[0]?.assignment.assignedAtMs).toBe(30);
    } finally {
      database.close();
    }
  });

  test('rolls back Feed, revision, projection, reading, and assignment facts when materialization fails', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    try {
      createFeedRepository(database.connection).createFeed(FEED, [ENTRY_A], {
        validators: { etag: '"v1"', lastModified: null },
      });
      const tagRepository = createTagRepository(database.connection);
      tagRepository.createTag({ id: 'tag-1', name: 'Tech', normalizedName: 'tech', nowMs: 20 });
      tagRepository.commandFeedDefaultTags({
        feedId: FEED.id,
        tagIds: ['tag-1'],
        command: 'add',
        nowMs: 21,
      });
      database.connection
        .query(
          `UPDATE entry_reading_states
           SET read_at_ms = ?, starred_at_ms = ?, saved_for_later_at_ms = ?
           WHERE entry_id = ?`,
        )
        .run(22, 23, 24, ENTRY_A.id);
      database.connection
        .query('INSERT INTO entry_reading_positions (entry_id, progress, updated_at_ms) VALUES (?, ?, ?)')
        .run(ENTRY_A.id, 0.4, 25);
      const before = {
        entry: database.connection
          .query<Record<string, string | number | null>, [string]>('SELECT * FROM entries WHERE id = ?')
          .get(ENTRY_A.id),
        revisions: database.connection
          .query<Record<string, string | number | null>, [string]>(
            'SELECT * FROM entry_revisions WHERE entry_id = ? ORDER BY sequence_no',
          )
          .all(ENTRY_A.id),
        reading: database.connection
          .query<Record<string, string | number | null>, [string]>(
            'SELECT * FROM entry_reading_states WHERE entry_id = ?',
          )
          .get(ENTRY_A.id),
        position: database.connection
          .query<Record<string, string | number | null>, [string]>(
            'SELECT * FROM entry_reading_positions WHERE entry_id = ?',
          )
          .get(ENTRY_A.id),
        search: database.connection
          .query<Record<string, string | number | null>, [string]>(
            'SELECT * FROM entry_search_documents WHERE entry_id = ?',
          )
          .get(ENTRY_A.id),
      };
      database.connection.run(`
        CREATE TRIGGER reject_tag_materialization
        BEFORE INSERT ON entry_tag_assignments
        BEGIN
          SELECT RAISE(ABORT, 'tag materialization rejected');
        END
      `);
      const repository = createFeedRepository(database.connection, {
        transactionConsumers: [createTagFeedTransactionConsumer({ now: () => 30 })],
      });
      expect(() =>
        repository.recordSuccessfulFetch(
          {
            ...FEED,
            title: 'Renamed',
            lastCheckedAtMs: 30,
            lastSuccessfulAtMs: 30,
            entryCount: 2,
          },
          [{ ...ENTRY_A, id: 'temporary-a', title: 'A revised' }, ENTRY_B],
          { etag: '"v2"', lastModified: null },
        ),
      ).toThrow('tag materialization rejected');

      expect(repository.getFeedFetchState(FEED.id)).toMatchObject({
        feed: { title: FEED.title, entryCount: 1 },
        validators: { etag: '"v1"', lastModified: null },
      });
      expect(repository.listEntries(FEED.id, { limit: 10 }).entries).toEqual([ENTRY_A]);
      expect(
        database.connection
          .query<Record<string, string | number | null>, [string]>('SELECT * FROM entries WHERE id = ?')
          .get(ENTRY_A.id),
      ).toEqual(before.entry);
      expect(
        database.connection
          .query<Record<string, string | number | null>, [string]>(
            'SELECT * FROM entry_revisions WHERE entry_id = ? ORDER BY sequence_no',
          )
          .all(ENTRY_A.id),
      ).toEqual(before.revisions);
      expect(
        database.connection
          .query<Record<string, string | number | null>, [string]>(
            'SELECT * FROM entry_reading_states WHERE entry_id = ?',
          )
          .get(ENTRY_A.id),
      ).toEqual(before.reading);
      expect(
        database.connection
          .query<Record<string, string | number | null>, [string]>(
            'SELECT * FROM entry_reading_positions WHERE entry_id = ?',
          )
          .get(ENTRY_A.id),
      ).toEqual(before.position);
      expect(
        database.connection
          .query<Record<string, string | number | null>, [string]>(
            'SELECT * FROM entry_search_documents WHERE entry_id = ?',
          )
          .get(ENTRY_A.id),
      ).toEqual(before.search);
      expect(tagRepository.listEntryTags(ENTRY_A.id).items).toHaveLength(0);
      expect(
        database.connection
          .query<{ count: number }, []>("SELECT COUNT(*) AS count FROM entries WHERE id = 'entry-b'")
          .get(),
      ).toEqual({ count: 0 });
    } finally {
      database.close();
    }
  });
});
