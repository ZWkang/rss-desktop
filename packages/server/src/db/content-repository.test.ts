import { describe, expect, test } from 'bun:test';

import type { Entry, Feed } from '@agent-collab/contracts';

import { createDatabase } from './client';
import { createContentRepository } from './content-repository';
import { createFeedRepository } from './feed-repository';
import { ENTRY_WEB_CONTENT_MIGRATION_ID, SCHEMA_MIGRATIONS, SCHEMA_MIGRATIONS_TABLE_SQL } from './schema';
import { ContentOperationError } from '../content/errors';

const feed: Feed = {
  id: 'feed-1',
  url: 'https://example.com/feed.xml',
  siteUrl: 'https://example.com',
  title: 'Feed',
  description: null,
  format: 'rss',
  folderId: null,
  lastCheckedAtMs: 1_000,
  lastSuccessfulAtMs: 1_000,
  lastHttpStatus: 200,
  consecutiveFailureCount: 0,
  lastError: null,
  entryCount: 0,
  createdAtMs: 1_000,
};

const entry: Entry = {
  id: 'entry-1',
  feedId: feed.id,
  sourceKey: 'post-1',
  url: 'https://example.com/posts/1',
  title: '标题',
  author: null,
  summary: 'Feed 摘要',
  contentHtml: '<p>Feed 正文</p>',
  contentText: 'Feed 正文',
  publishedAtMs: 900,
  updatedAtMs: 950,
  createdAtMs: 1_000,
};

describe('entry content repository', () => {
  test('rolls back every 011 statement and its migration record when a later statement fails', () => {
    const database = createDatabase({ path: ':memory:' });
    try {
      database.connection.run(SCHEMA_MIGRATIONS_TABLE_SQL);
      const recordMigration = database.connection.query(
        'INSERT INTO schema_migrations (id, applied_at_ms) VALUES (?, ?)',
      );
      for (const [index, migration] of SCHEMA_MIGRATIONS.entries()) {
        if (migration.id === ENTRY_WEB_CONTENT_MIGRATION_ID) break;
        for (const statement of migration.statements) database.connection.run(statement);
        recordMigration.run(migration.id, index + 1);
      }
      createFeedRepository(database.connection).createFeed(feed, [entry], {
        validators: { etag: null, lastModified: null },
      });
      database.connection.run('CREATE TABLE entry_content_extraction_states (fixture INTEGER)');

      expect(() => database.initialize()).toThrow();
      expect(
        database.connection
          .query<{ name: string }, string>("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
          .get('entry_content_snapshots'),
      ).toBeNull();
      expect(
        database.connection
          .query<{ count: number }, string>('SELECT COUNT(*) AS count FROM schema_migrations WHERE id = ?')
          .get(ENTRY_WEB_CONTENT_MIGRATION_ID)?.count,
      ).toBe(0);
      expect(
        database.connection.query<{ id: string }, string>('SELECT id FROM entries WHERE id = ?').get(entry.id),
      ).toEqual({ id: entry.id });
    } finally {
      database.close();
    }
  });

  test('applies migration 011 once and persists created/unchanged snapshots across reopen semantics', () => {
    const database = createDatabase({ path: ':memory:' });
    try {
      database.initialize();
      database.initialize();
      expect(
        database.connection
          .query<{ count: number }, string>('SELECT COUNT(*) AS count FROM schema_migrations WHERE id = ?')
          .get(ENTRY_WEB_CONTENT_MIGRATION_ID)?.count,
      ).toBe(1);

      createFeedRepository(database.connection).createFeed(feed, [entry], {
        validators: { etag: null, lastModified: null },
      });
      const repository = createContentRepository(database.connection);
      const target = repository.getExtractionTarget(entry.id);
      expect(target).toMatchObject({
        entryId: entry.id,
        sourceUrl: entry.url,
        feedContentHtml: entry.contentHtml,
        feedContentText: entry.contentText,
        feedSummary: entry.summary,
      });

      const created = repository.recordSuccess({
        entryId: entry.id,
        baseRevisionId: target!.baseRevisionId,
        extractorVersion: 'readability-v1',
        snapshotId: 'snapshot-1',
        sourceUrl: entry.url!,
        finalUrl: 'https://example.com/articles/1',
        title: '网页标题',
        byline: '作者',
        excerpt: '网页摘要',
        contentHtml: '<article><p>网页正文</p></article>',
        contentText: '网页正文',
        contentHash: 'a'.repeat(64),
        attemptedAtMs: 2_000,
        httpStatus: 200,
      });
      expect(created.status).toBe('created');
      expect(created.detail.effectiveContent.source).toBe('web-snapshot');

      const unchanged = repository.recordSuccess({
        ...created.detail.extractionState.latestSnapshot!,
        snapshotId: 'snapshot-ignored',
        attemptedAtMs: 2_100,
        httpStatus: 200,
      });
      expect(unchanged.status).toBe('unchanged');
      expect(unchanged.detail.extractionState.latestSnapshot?.id).toBe('snapshot-1');
      expect(
        database.connection.query<{ count: number }, []>('SELECT COUNT(*) AS count FROM entry_content_snapshots').get()
          ?.count,
      ).toBe(1);
    } finally {
      database.close();
    }
  });

  test('records failures without deleting the latest success and rejects a stale base revision', () => {
    const database = createDatabase({ path: ':memory:' });
    try {
      database.initialize();
      const feedRepository = createFeedRepository(database.connection);
      feedRepository.createFeed(feed, [entry], { validators: { etag: null, lastModified: null } });
      const repository = createContentRepository(database.connection);
      const target = repository.getExtractionTarget(entry.id)!;
      repository.recordSuccess({
        entryId: entry.id,
        baseRevisionId: target.baseRevisionId,
        extractorVersion: 'readability-v1',
        snapshotId: 'snapshot-1',
        sourceUrl: entry.url!,
        finalUrl: entry.url!,
        title: null,
        byline: null,
        excerpt: null,
        contentHtml: '<article><p>网页正文</p></article>',
        contentText: '网页正文',
        contentHash: 'b'.repeat(64),
        attemptedAtMs: 2_000,
        httpStatus: 200,
      });

      repository.recordFailure({
        entryId: entry.id,
        baseRevisionId: target.baseRevisionId,
        extractorVersion: 'readability-v1',
        attemptedAtMs: 2_100,
        httpStatus: null,
        error: { code: 'CONTENT_FETCH_FAILED', message: '正文获取失败' },
      });
      const failedDetail = repository.getDetail(entry.id, 'readability-v1');
      expect(failedDetail?.extractionState).toMatchObject({
        status: 'failed',
        latestSnapshot: { id: 'snapshot-1' },
      });
      expect(failedDetail?.effectiveContent.source).toBe('web-snapshot');

      feedRepository.recordSuccessfulFetch(
        { ...feed, lastCheckedAtMs: 3_000, lastSuccessfulAtMs: 3_000, entryCount: 1 },
        [{ ...entry, id: 'temporary-id', title: '修订标题' }],
        { etag: null, lastModified: null },
      );
      expect(() =>
        repository.recordFailure({
          entryId: entry.id,
          baseRevisionId: target.baseRevisionId,
          extractorVersion: 'readability-v1',
          attemptedAtMs: 3_100,
          httpStatus: null,
          error: { code: 'CONTENT_FETCH_FAILED', message: '旧版本失败' },
        }),
      ).toThrow(ContentOperationError);
      expect(repository.getDetail(entry.id, 'readability-v1')?.baseRevisionId).not.toBe(target.baseRevisionId);
    } finally {
      database.close();
    }
  });

  test('cascades content facts with the Entry and exposes corruption instead of returning an empty detail', () => {
    const database = createDatabase({ path: ':memory:' });
    try {
      database.initialize();
      createFeedRepository(database.connection).createFeed(feed, [entry], {
        validators: { etag: null, lastModified: null },
      });
      const repository = createContentRepository(database.connection);
      const target = repository.getExtractionTarget(entry.id)!;
      const successInput = {
        entryId: entry.id,
        baseRevisionId: target.baseRevisionId,
        extractorVersion: 'readability-v1',
        snapshotId: 'snapshot-1',
        sourceUrl: entry.url!,
        finalUrl: entry.url!,
        title: null,
        byline: null,
        excerpt: null,
        contentHtml: '<p>正文</p>',
        contentText: '正文',
        contentHash: 'c'.repeat(64),
        attemptedAtMs: 2_000,
        httpStatus: 200,
      };
      repository.recordSuccess(successInput);
      database.connection.query('DELETE FROM entry_content_extraction_states').run();
      expect(() => repository.getDetail(entry.id, 'readability-v1')).toThrow(/without extraction state/);
      repository.recordSuccess(successInput);

      database.connection.run('PRAGMA foreign_keys = OFF');
      database.connection
        .query("UPDATE entry_content_extraction_states SET latest_snapshot_id = 'missing-snapshot'")
        .run();
      database.connection.run('PRAGMA foreign_keys = ON');
      expect(() => repository.getDetail(entry.id, 'readability-v1')).toThrow();

      database.connection.run('PRAGMA foreign_keys = OFF');
      database.connection.query("UPDATE entry_content_extraction_states SET latest_snapshot_id = 'snapshot-1'").run();
      database.connection.run('PRAGMA foreign_keys = ON');
      database.connection.query('DELETE FROM entries WHERE id = ?').run(entry.id);
      expect(
        database.connection.query<{ count: number }, []>('SELECT COUNT(*) AS count FROM entry_content_snapshots').get()
          ?.count,
      ).toBe(0);
    } finally {
      database.close();
    }
  });
});
