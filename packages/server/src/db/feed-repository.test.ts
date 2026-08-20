import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Entry, Feed } from '@agent-collab/contracts';
import { describe, expect, test } from 'bun:test';

import { createDatabase } from './client';
import { createFeedRepository } from './feed-repository';
import { createDuplicateGroupService } from '../duplicate/service';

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
  test('writes each new entry search document in the feed transaction', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const repository = createFeedRepository(database.connection);

    try {
      repository.createFeed(FEED, [ENTRIES[1]], {
        validators: { etag: null, lastModified: null },
      });
      expect(
        database.connection
          .query<
            { entry_id: string; title_text: string; author_text: string; feed_title_text: string; html_text: string },
            []
          >(
            `SELECT entry_id, title_text, author_text, feed_title_text, html_text
             FROM entry_search_documents`,
          )
          .get(),
      ).toEqual({
        entry_id: ENTRIES[1].id,
        title_text: 'first',
        author_text: 'author',
        feed_title_text: 'example feed',
        html_text: 'first post',
      });
    } finally {
      database.close();
    }
  });

  test('rolls back feed creation when a search document cannot be written', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    database.connection.run(`
      CREATE TRIGGER reject_search_document
      BEFORE INSERT ON entry_search_documents
      BEGIN
        SELECT RAISE(ABORT, 'search document insert rejected');
      END
    `);
    const repository = createFeedRepository(database.connection);
    try {
      expect(() =>
        repository.createFeed(FEED, [ENTRIES[0]], { validators: { etag: null, lastModified: null } }),
      ).toThrow('search document insert rejected');
      expect(repository.getFeed(FEED.id)).toBeNull();
      expect(
        database.connection.query<{ count: number }, []>('SELECT COUNT(*) AS count FROM entries').get()?.count,
      ).toBe(0);
    } finally {
      database.close();
    }
  });

  test('synchronizes a changed Feed title while revising changed duplicate entry content', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const repository = createFeedRepository(database.connection);
    try {
      repository.createFeed(FEED, [ENTRIES[0]], { validators: { etag: null, lastModified: null } });
      repository.recordSuccessfulFetch(
        { ...FEED, title: 'Renamed Feed', lastCheckedAtMs: 3_000, lastSuccessfulAtMs: 3_000 },
        [{ ...ENTRIES[0], title: 'Duplicate must not replace' }, ENTRIES[1]],
        { etag: null, lastModified: null },
      );
      expect(
        database.connection
          .query<{ entry_id: string; title_text: string; feed_title_text: string }, []>(
            `SELECT entry_id, title_text, feed_title_text
             FROM entry_search_documents ORDER BY entry_id`,
          )
          .all(),
      ).toEqual([
        { entry_id: 'entry-1', title_text: 'first', feed_title_text: 'renamed feed' },
        { entry_id: 'entry-2', title_text: 'duplicate must not replace', feed_title_text: 'renamed feed' },
      ]);
    } finally {
      database.close();
    }
  });

  test('rolls back a Feed title change when existing projection coverage is incomplete', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const repository = createFeedRepository(database.connection);
    try {
      repository.createFeed(FEED, [ENTRIES[0]], { validators: { etag: null, lastModified: null } });
      database.connection.query('DELETE FROM entry_search_documents WHERE entry_id = ?').run(ENTRIES[0].id);
      database.connection
        .query('UPDATE entry_reading_states SET read_at_ms = ? WHERE entry_id = ?')
        .run(2_500, ENTRIES[0].id);

      expect(() =>
        repository.recordSuccessfulFetch(
          { ...FEED, title: 'Renamed Feed', lastCheckedAtMs: 3_000, lastSuccessfulAtMs: 3_000 },
          [ENTRIES[0]],
          { etag: 'new-etag', lastModified: null },
        ),
      ).toThrow(`Search document coverage mismatch for feed: ${FEED.id}`);

      expect(repository.getFeed(FEED.id)).toMatchObject({
        title: FEED.title,
        lastCheckedAtMs: FEED.lastCheckedAtMs,
      });
      expect(
        database.connection
          .query<ReadingStateRow, string>('SELECT entry_id, read_at_ms FROM entry_reading_states WHERE entry_id = ?')
          .get(ENTRIES[0].id),
      ).toEqual({ entry_id: ENTRIES[0].id, read_at_ms: 2_500 });
    } finally {
      database.close();
    }
  });

  test('rolls back refreshed Feed metadata, projection changes, and new state when a new projection write fails', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const repository = createFeedRepository(database.connection);
    try {
      repository.createFeed(FEED, [ENTRIES[0]], { validators: { etag: null, lastModified: null } });
      database.connection
        .query('UPDATE entry_reading_states SET read_at_ms = ? WHERE entry_id = ?')
        .run(2_500, ENTRIES[0].id);
      database.connection.run(`
        CREATE TRIGGER reject_refreshed_search_document
        BEFORE INSERT ON entry_search_documents
        WHEN NEW.entry_id = '${ENTRIES[1].id}'
        BEGIN
          SELECT RAISE(ABORT, 'refreshed search document rejected');
        END
      `);

      expect(() =>
        repository.recordSuccessfulFetch(
          { ...FEED, title: 'Renamed Feed', lastCheckedAtMs: 3_000, lastSuccessfulAtMs: 3_000 },
          ENTRIES,
          { etag: 'new-etag', lastModified: null },
        ),
      ).toThrow('refreshed search document rejected');

      expect(repository.getFeed(FEED.id)).toMatchObject({
        title: FEED.title,
        lastCheckedAtMs: FEED.lastCheckedAtMs,
        entryCount: 1,
      });
      expect(
        database.connection
          .query<{ feed_title_text: string }, string>(
            'SELECT feed_title_text FROM entry_search_documents WHERE entry_id = ?',
          )
          .get(ENTRIES[0].id),
      ).toEqual({ feed_title_text: 'example feed' });
      expect(
        database.connection
          .query<ReadingStateRow, string>('SELECT entry_id, read_at_ms FROM entry_reading_states WHERE entry_id = ?')
          .get(ENTRIES[0].id),
      ).toEqual({ entry_id: ENTRIES[0].id, read_at_ms: 2_500 });
      expect(
        database.connection
          .query<{ count: number }, string>('SELECT COUNT(*) AS count FROM entries WHERE id = ?')
          .get(ENTRIES[1].id)?.count,
      ).toBe(0);
    } finally {
      database.close();
    }
  });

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
        }).feed.entryCount,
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
      expect(created.feed.folderId).not.toBeNull();

      const folders = database.connection.query<{ name: string; id: string }, []>('SELECT id, name FROM folders').all();
      const nested = folders.find((folder) => folder.name === 'Nested');
      expect(created.feed.folderId).toBe(nested?.id ?? '');
      expect(repository.getFeed(FEED.id)?.folderId).toBe(created.feed.folderId);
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
        changeSet: {
          insertedEntryIds: [ENTRIES[1].id],
          revisedEntryIds: [],
          unchangedEntryIds: [ENTRIES[0].id],
        },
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

  test('previews and permanently deletes a Feed with duplicate/search derivatives in one idempotent transaction', async () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const repository = createFeedRepository(database.connection);
    const sharedBody = 'Shared duplicate body '.repeat(80);
    const targetEntry = { ...ENTRIES[0], contentText: sharedBody, contentHtml: null };
    const retainedEntry = { ...SECOND_FEED_ENTRY, contentText: sharedBody, contentHtml: null };

    try {
      repository.createFeed(FEED, [targetEntry], { validators: { etag: null, lastModified: null } });
      repository.createFeed(SECOND_FEED, [retainedEntry], { validators: { etag: null, lastModified: null } });
      await createDuplicateGroupService({ connection: database.connection, now: () => 5_000 }).rebuild();
      const targetRevisionId = database.connection
        .query<{ id: string }, string>('SELECT id FROM entry_revisions WHERE entry_id = ? AND is_current = 1')
        .get(targetEntry.id)?.id;
      if (targetRevisionId === undefined) throw new Error('Expected the target Entry revision');
      database.connection
        .query('INSERT INTO entry_reading_positions (entry_id, progress, updated_at_ms) VALUES (?, ?, ?)')
        .run(targetEntry.id, 0.5, 4_000);
      database.connection
        .query(
          `INSERT INTO reading_scope_positions (
             scope_key, scope_kind, scope_ref_id, anchor_entry_id, updated_at_ms
           ) VALUES (?, 'feed', ?, ?, ?)`,
        )
        .run(JSON.stringify(['feed', FEED.id]), FEED.id, targetEntry.id, 4_000);
      database.connection
        .query(
          `INSERT INTO reading_scope_positions (
             scope_key, scope_kind, scope_ref_id, anchor_entry_id, updated_at_ms
           ) VALUES (?, 'feed', ?, ?, ?)`,
        )
        .run(JSON.stringify(['feed', SECOND_FEED.id]), SECOND_FEED.id, retainedEntry.id, 4_000);
      database.connection
        .query(
          `INSERT INTO entry_content_snapshots (
             id, entry_id, base_revision_id, extractor_version, source_url, final_url,
             title, byline, excerpt, content_html, content_text, content_hash, extracted_at_ms
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          'snapshot-target',
          targetEntry.id,
          targetRevisionId,
          'extractor-v1',
          targetEntry.url,
          targetEntry.url,
          targetEntry.title,
          null,
          null,
          '<p>Extracted body</p>',
          'Extracted body',
          'b'.repeat(64),
          4_100,
        );
      database.connection
        .query(
          `INSERT INTO entry_content_extraction_states (
             base_revision_id, entry_id, status, last_extractor_version, last_attempted_at_ms,
             last_http_status, last_error_code, last_error_message, latest_snapshot_id
           ) VALUES (?, ?, 'succeeded', ?, ?, ?, NULL, NULL, ?)`,
        )
        .run(targetRevisionId, targetEntry.id, 'extractor-v1', 4_100, 200, 'snapshot-target');
      database.connection
        .query(
          `INSERT INTO tags (id, name, normalized_name, version, created_at_ms, updated_at_ms)
           VALUES ('tag-target', 'Target', 'target', 1, 4000, 4000)`,
        )
        .run();
      database.connection
        .query('INSERT INTO entry_tag_assignments (entry_id, tag_id, assigned_at_ms) VALUES (?, ?, ?)')
        .run(targetEntry.id, 'tag-target', 4_200);
      database.connection
        .query('INSERT INTO feed_default_tags (feed_id, tag_id, created_at_ms) VALUES (?, ?, ?)')
        .run(FEED.id, 'tag-target', 4_200);
      database.connection
        .query(
          `INSERT INTO entry_search_index_documents (
             build_generation, entry_id, base_revision_id, content_snapshot_id, content_kind,
             source_hash, tag_ids_json, title_text, author_text, feed_title_text, summary_text,
             body_text, tags_text, title_tokens, author_tokens, feed_title_tokens,
             summary_tokens, body_tokens, tags_tokens
           )
           SELECT 'build-1', entries.id, revisions.id, NULL, 'feed-text', ?, '[]',
             entries.title, '', feeds.title, '', entries.content_text, '', '', '', '', '', '', ''
           FROM entries
           JOIN feeds ON feeds.id = entries.feed_id
           JOIN entry_revisions AS revisions ON revisions.entry_id = entries.id AND revisions.is_current = 1
           WHERE entries.id = ?`,
        )
        .run('a'.repeat(64), targetEntry.id);
      database.connection
        .query(
          `INSERT INTO entry_search_embedding_chunks (
             build_generation, chunk_id, entry_id, ordinal, base_revision_id,
             content_snapshot_id, body_token_start, body_token_end, text_hash,
             excerpt_text, model_id, model_revision, config_hash, embedding
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          'build-1',
          'chunk-target',
          targetEntry.id,
          0,
          targetRevisionId,
          null,
          0,
          10,
          'c'.repeat(64),
          'Target excerpt',
          'model-1',
          'revision-1',
          'd'.repeat(64),
          Buffer.alloc(2_048),
        );
      database.connection
        .query(
          `INSERT INTO entry_search_lexical_fts (
             build_generation, entry_id, title, author, feed_title, summary, body, tags
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run('build-1', targetEntry.id, targetEntry.title, '', FEED.title, '', sharedBody, '');
      database.connection
        .query(
          `INSERT INTO rule_evaluation_runs (
             id, trigger, target_json, idempotency_key, input_hash, retry_of_run_id,
             rule_set_version, index_generation, query_versions_json, status,
             candidate_count, matched_count, keep_count, exclude_count, unmatched_count,
             error_code, error_message, started_at_ms, completed_at_ms
           ) VALUES (
             'run-target', 'feed-change', '{}', 'run-target-key', ?, NULL,
             1, 'build-1', '[1]', 'succeeded', 1, 1, 1, 0, 0, NULL, NULL, 4300, 4400
           )`,
        )
        .run('e'.repeat(64));
      database.connection
        .query(
          `INSERT INTO rule_evaluation_items (
             run_id, entry_id, evaluated_revision_id, evaluated_index_generation,
             rule_set_version, status, evaluated_rules_json, matched_rule_id,
             matched_rule_version, matched_rule_name, matched_rule_priority,
             decision, evaluated_at_ms
           ) VALUES (?, ?, ?, 'build-1', 1, 'matched', '[]', 'rule-target', 1, 'Target rule', 1, 'keep', 4400)`,
        )
        .run('run-target', targetEntry.id, targetRevisionId);
      database.connection
        .query(
          `INSERT INTO entry_rule_decisions (
             entry_id, evaluated_revision_id, evaluated_index_generation,
             evaluated_rule_set_version, rule_id, rule_version, query_version,
             decision, run_id, decided_at_ms
           ) VALUES (?, ?, 'build-1', 1, 'rule-target', 1, 1, 'keep', 'run-target', 4400)`,
        )
        .run(targetEntry.id, targetRevisionId);
      database.connection
        .query(
          `INSERT INTO pending_rule_evaluations (
             entry_id, current_revision_id, status, last_run_id, last_error_code,
             last_error_message, queued_at_ms, updated_at_ms
           ) VALUES (?, ?, 'pending', NULL, NULL, NULL, 4500, 4500)`,
        )
        .run(targetEntry.id, targetRevisionId);

      expect(repository.previewFeedDeletion(FEED.id)).toEqual({
        feed: { id: FEED.id, title: FEED.title, url: FEED.url },
        entryCount: 1,
      });
      expect(() => database.connection.query('DELETE FROM feeds WHERE id = ?').run(FEED.id)).toThrow();

      const deleted = repository.deleteFeed({
        feedId: FEED.id,
        confirmFeedId: FEED.id,
        expectedEntryCount: 1,
        requestId: 'delete-feed-request',
        deletedAtMs: 6_000,
      });
      expect(deleted).toEqual({ feedId: FEED.id, deletedEntryCount: 1, deletedAtMs: 6_000 });
      expect(
        repository.deleteFeed({
          ...deleted,
          confirmFeedId: FEED.id,
          expectedEntryCount: 1,
          requestId: 'delete-feed-request',
        }),
      ).toEqual(deleted);
      expect(repository.getFeed(FEED.id)).toBeNull();
      expect(repository.getFeed(SECOND_FEED.id)?.entryCount).toBe(1);
      expect(
        database.connection
          .query<
            {
              reading_count: number;
              position_count: number;
              scope_position_count: number;
              revision_count: number;
              content_count: number;
              extraction_count: number;
              tag_assignment_count: number;
              feed_default_tag_count: number;
              search_document_count: number;
              rule_item_count: number;
              rule_decision_count: number;
              pending_rule_count: number;
            },
            { $entryId: string; $feedId: string }
          >(
            `SELECT
               (SELECT COUNT(*) FROM entry_reading_states WHERE entry_id = $entryId) AS reading_count,
               (SELECT COUNT(*) FROM entry_reading_positions WHERE entry_id = $entryId) AS position_count,
               (SELECT COUNT(*) FROM reading_scope_positions
                WHERE scope_kind = 'feed' AND scope_ref_id = $feedId) AS scope_position_count,
               (SELECT COUNT(*) FROM entry_revisions WHERE entry_id = $entryId) AS revision_count,
               (SELECT COUNT(*) FROM entry_content_snapshots WHERE entry_id = $entryId) AS content_count,
               (SELECT COUNT(*) FROM entry_content_extraction_states WHERE entry_id = $entryId) AS extraction_count,
               (SELECT COUNT(*) FROM entry_tag_assignments WHERE entry_id = $entryId) AS tag_assignment_count,
               (SELECT COUNT(*) FROM feed_default_tags WHERE feed_id = $feedId) AS feed_default_tag_count,
               (SELECT COUNT(*) FROM entry_search_documents WHERE entry_id = $entryId) AS search_document_count,
               (SELECT COUNT(*) FROM rule_evaluation_items WHERE entry_id = $entryId) AS rule_item_count,
               (SELECT COUNT(*) FROM entry_rule_decisions WHERE entry_id = $entryId) AS rule_decision_count,
               (SELECT COUNT(*) FROM pending_rule_evaluations WHERE entry_id = $entryId) AS pending_rule_count`,
          )
          .get({ $entryId: targetEntry.id, $feedId: FEED.id }),
      ).toEqual({
        reading_count: 0,
        position_count: 0,
        scope_position_count: 0,
        revision_count: 0,
        content_count: 0,
        extraction_count: 0,
        tag_assignment_count: 0,
        feed_default_tag_count: 0,
        search_document_count: 0,
        rule_item_count: 0,
        rule_decision_count: 0,
        pending_rule_count: 0,
      });
      expect(
        database.connection
          .query<{ count: number }, string>(
            `SELECT COUNT(*) AS count FROM reading_scope_positions
             WHERE scope_kind = 'feed' AND scope_ref_id = ?`,
          )
          .get(SECOND_FEED.id)?.count,
      ).toBe(1);
      expect(
        database.connection
          .query<{ count: number }, []>('SELECT COUNT(*) AS count FROM entry_search_index_documents')
          .get()?.count,
      ).toBe(0);
      expect(
        database.connection.query<{ count: number }, []>('SELECT COUNT(*) AS count FROM entry_search_lexical_fts').get()
          ?.count,
      ).toBe(0);
      expect(
        database.connection
          .query<{ count: number }, []>('SELECT COUNT(*) AS count FROM duplicate_group_generations')
          .get()?.count,
      ).toBe(0);
      expect(
        database.connection
          .query<{ dirty: number; active_generation_id: string | null }, []>(
            'SELECT dirty, active_generation_id FROM duplicate_group_state WHERE singleton_id = 1',
          )
          .get(),
      ).toEqual({ dirty: 1, active_generation_id: null });
    } finally {
      database.close();
    }
  });

  test('rolls back every Feed fact when the deletion receipt cannot be committed', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const repository = createFeedRepository(database.connection);
    try {
      repository.createFeed(FEED, [ENTRIES[0]], { validators: { etag: null, lastModified: null } });
      database.connection
        .query(
          `INSERT INTO reading_scope_positions (
             scope_key, scope_kind, scope_ref_id, anchor_entry_id, updated_at_ms
           ) VALUES (?, 'feed', ?, ?, ?)`,
        )
        .run(JSON.stringify(['feed', FEED.id]), FEED.id, ENTRIES[0].id, 6_500);
      database.connection.run(`
        CREATE TRIGGER reject_feed_deletion_receipt
        BEFORE INSERT ON feed_deletion_receipts
        BEGIN
          SELECT RAISE(ABORT, 'deletion receipt rejected');
        END
      `);

      expect(() =>
        repository.deleteFeed({
          feedId: FEED.id,
          confirmFeedId: FEED.id,
          expectedEntryCount: 1,
          requestId: 'failed-delete-request',
          deletedAtMs: 7_000,
        }),
      ).toThrow('deletion receipt rejected');
      expect(repository.getFeed(FEED.id)?.entryCount).toBe(1);
      expect(repository.listEntries(FEED.id, { limit: 10 }).entries).toEqual([ENTRIES[0]]);
      expect(
        database.connection
          .query<{ count: number }, string>(
            `SELECT COUNT(*) AS count FROM reading_scope_positions
             WHERE scope_kind = 'feed' AND scope_ref_id = ?`,
          )
          .get(FEED.id)?.count,
      ).toBe(1);
      expect(
        database.connection.query<{ count: number }, []>('SELECT COUNT(*) AS count FROM feed_deletion_receipts').get()
          ?.count,
      ).toBe(0);
    } finally {
      database.close();
    }
  });

  test('rejects stale confirmation, mismatched identity, missing targets, and request-id reuse across Feeds', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const repository = createFeedRepository(database.connection);
    try {
      repository.createFeed(FEED, [ENTRIES[0]], { validators: { etag: null, lastModified: null } });
      repository.createFeed(SECOND_FEED, [SECOND_FEED_ENTRY], { validators: { etag: null, lastModified: null } });
      for (const [input, code] of [
        [
          {
            feedId: FEED.id,
            confirmFeedId: SECOND_FEED.id,
            expectedEntryCount: 1,
            requestId: 'mismatch-request',
            deletedAtMs: 8_000,
          },
          'FEED_DELETE_CONFIRMATION_MISMATCH',
        ],
        [
          {
            feedId: FEED.id,
            confirmFeedId: FEED.id,
            expectedEntryCount: 0,
            requestId: 'stale-request',
            deletedAtMs: 8_000,
          },
          'FEED_DELETE_PREVIEW_STALE',
        ],
        [
          {
            feedId: 'missing-feed',
            confirmFeedId: 'missing-feed',
            expectedEntryCount: 0,
            requestId: 'missing-request',
            deletedAtMs: 8_000,
          },
          'FEED_NOT_FOUND',
        ],
      ] as const) {
        expect(() => repository.deleteFeed(input)).toThrow(expect.objectContaining({ code }));
      }

      repository.deleteFeed({
        feedId: FEED.id,
        confirmFeedId: FEED.id,
        expectedEntryCount: 1,
        requestId: 'bound-request',
        deletedAtMs: 8_000,
      });
      expect(() =>
        repository.deleteFeed({
          feedId: SECOND_FEED.id,
          confirmFeedId: SECOND_FEED.id,
          expectedEntryCount: 1,
          requestId: 'bound-request',
          deletedAtMs: 9_000,
        }),
      ).toThrow(expect.objectContaining({ code: 'FEED_DELETE_IDEMPOTENCY_CONFLICT' }));
      expect(repository.getFeed(SECOND_FEED.id)?.entryCount).toBe(1);
    } finally {
      database.close();
    }
  });
});
