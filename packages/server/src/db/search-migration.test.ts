import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, test } from 'bun:test';

import { createDatabase, initializeDatabase } from './client';
import { ENTRY_SEARCH_DOCUMENT_MIGRATION_ID, SCHEMA_MIGRATIONS, SCHEMA_MIGRATIONS_TABLE_SQL } from './schema';
import { createFeedRepository } from './feed-repository';
import type { Entry, Feed } from '@agent-collab/contracts';

describe('009 entry search document migration', () => {
  test('upgrades a real 008 file, backfills search documents, and preserves reading facts across reopen', () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-search-008-upgrade-'));
    const databasePath = join(directory, 'reader.sqlite');
    try {
      const legacy = createDatabase({ path: databasePath });
      legacy.connection.run(SCHEMA_MIGRATIONS_TABLE_SQL);
      const recordMigration = legacy.connection.query(
        'INSERT INTO schema_migrations (id, applied_at_ms) VALUES (?, ?)',
      );
      for (const [index, migration] of SCHEMA_MIGRATIONS.entries()) {
        if (migration.id === ENTRY_SEARCH_DOCUMENT_MIGRATION_ID) break;
        for (const statement of migration.statements) legacy.connection.run(statement);
        recordMigration.run(migration.id, index + 1);
      }
      legacy.connection
        .query(
          `INSERT INTO feeds (
            id, url, site_url, title, description, format, folder_id,
            last_checked_at_ms, last_successful_at_ms, etag, last_modified,
            last_http_status, consecutive_failure_count, last_error_code,
            last_error_message, last_error_at_ms, created_at_ms
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          'feed-008',
          'https://example.com/008.xml',
          null,
          'Legacy Feed',
          null,
          'rss',
          null,
          1,
          1,
          null,
          null,
          200,
          0,
          null,
          null,
          null,
          1,
        );
      legacy.connection
        .query(
          `INSERT INTO entries (
            id, feed_id, source_key, url, title, author, summary,
            content_html, content_text, published_at_ms, updated_at_ms, created_at_ms
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          'entry-008',
          'feed-008',
          'source-008',
          null,
          'Legacy Searchable Entry',
          null,
          null,
          null,
          null,
          null,
          null,
          2,
        );
      legacy.connection
        .query(
          `INSERT INTO entry_reading_states (
             entry_id, read_at_ms, starred_at_ms, saved_for_later_at_ms, archived_at_ms
           ) VALUES (?, ?, ?, ?, ?)`,
        )
        .run('entry-008', 10, 11, 12, null);
      legacy.connection
        .query('INSERT INTO entry_reading_positions (entry_id, progress, updated_at_ms) VALUES (?, ?, ?)')
        .run('entry-008', 0.625, 13);
      legacy.connection
        .query(
          `INSERT INTO reading_scope_positions (
             scope_key, scope_kind, scope_ref_id, anchor_entry_id, updated_at_ms
           ) VALUES (?, ?, ?, ?, ?)`,
        )
        .run('inbox', 'inbox', null, 'entry-008', 14);
      legacy.close();

      const upgraded = createDatabase({ path: databasePath });
      upgraded.initialize();
      upgraded.initialize();
      expect(
        upgraded.connection
          .query<{ title_text: string }, []>(
            `SELECT title_text FROM entry_search_documents WHERE entry_id = 'entry-008'`,
          )
          .get(),
      ).toEqual({ title_text: 'legacy searchable entry' });
      expect(
        upgraded.connection
          .query<{ read_at_ms: number; starred_at_ms: number; saved_for_later_at_ms: number }, []>(
            `SELECT read_at_ms, starred_at_ms, saved_for_later_at_ms
             FROM entry_reading_states WHERE entry_id = 'entry-008'`,
          )
          .get(),
      ).toEqual({ read_at_ms: 10, starred_at_ms: 11, saved_for_later_at_ms: 12 });
      expect(
        upgraded.connection
          .query<{ progress: number; updated_at_ms: number }, []>(
            `SELECT progress, updated_at_ms FROM entry_reading_positions WHERE entry_id = 'entry-008'`,
          )
          .get(),
      ).toEqual({ progress: 0.625, updated_at_ms: 13 });
      expect(
        upgraded.connection
          .query<{ anchor_entry_id: string; updated_at_ms: number }, []>(
            `SELECT anchor_entry_id, updated_at_ms FROM reading_scope_positions WHERE scope_key = 'inbox'`,
          )
          .get(),
      ).toEqual({ anchor_entry_id: 'entry-008', updated_at_ms: 14 });
      expect(
        upgraded.connection
          .query<{ count: number }, string>('SELECT COUNT(*) AS count FROM schema_migrations WHERE id = ?')
          .get(ENTRY_SEARCH_DOCUMENT_MIGRATION_ID)?.count,
      ).toBe(1);
      upgraded.close();

      const reopened = createDatabase({ path: databasePath });
      reopened.initialize();
      expect(
        reopened.connection.query<{ count: number }, []>('SELECT COUNT(*) AS count FROM entry_search_documents').get()
          ?.count,
      ).toBe(1);
      reopened.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('backfills existing entries after schema migration and remains idempotent', () => {
    const database = createDatabase({ path: ':memory:' });
    try {
      database.connection.run(SCHEMA_MIGRATIONS_TABLE_SQL);
      const recordMigration = database.connection.query(
        'INSERT INTO schema_migrations (id, applied_at_ms) VALUES (?, ?)',
      );
      for (const [index, migration] of SCHEMA_MIGRATIONS.entries()) {
        if (migration.id === ENTRY_SEARCH_DOCUMENT_MIGRATION_ID) break;
        for (const statement of migration.statements) database.connection.run(statement);
        recordMigration.run(migration.id, index + 1);
      }
      database.connection
        .query(
          `INSERT INTO feeds (
            id, url, site_url, title, description, format, folder_id,
            last_checked_at_ms, last_successful_at_ms, etag, last_modified,
            last_http_status, consecutive_failure_count, last_error_code,
            last_error_message, last_error_at_ms, created_at_ms
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          'feed-1',
          'https://example.com/feed.xml',
          null,
          ' ＦＥＥＤ Title ',
          null,
          'rss',
          null,
          1,
          1,
          null,
          null,
          200,
          0,
          null,
          null,
          null,
          1,
        );
      database.connection
        .query(
          `INSERT INTO entries (
            id, feed_id, source_key, url, title, author, summary,
            content_html, content_text, published_at_ms, updated_at_ms, created_at_ms
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          'entry-1',
          'feed-1',
          'source-1',
          null,
          ' ＬＥＧＡＣＹ Title ',
          'Author',
          'Summary',
          '<p>Visible</p><script>hidden</script>',
          'Body',
          null,
          null,
          2,
        );
      database.connection
        .query('INSERT INTO entry_reading_states (entry_id, read_at_ms) VALUES (?, ?)')
        .run('entry-1', 2);

      initializeDatabase(database.connection);
      initializeDatabase(database.connection);

      expect(
        database.connection
          .query<
            {
              entry_id: string;
              title_text: string;
              author_text: string;
              feed_title_text: string;
              summary_text: string;
              content_text: string;
              html_text: string;
            },
            []
          >('SELECT * FROM entry_search_documents')
          .get(),
      ).toEqual({
        entry_id: 'entry-1',
        title_text: 'legacy title',
        author_text: 'author',
        feed_title_text: 'feed title',
        summary_text: 'summary',
        content_text: 'body',
        html_text: 'visible',
      });
      expect(
        database.connection.query<{ count: number }, []>('SELECT COUNT(*) AS count FROM entry_search_documents').get()
          ?.count,
      ).toBe(1);
    } finally {
      database.close();
    }
  });

  test('blocks repeated initialization when a missing projection cannot be materialized', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const feed: Feed = {
      id: 'feed-1',
      url: 'https://example.com/feed.xml',
      siteUrl: null,
      title: 'Feed',
      description: null,
      format: 'rss',
      folderId: null,
      lastCheckedAtMs: 1,
      lastSuccessfulAtMs: 1,
      lastHttpStatus: 200,
      consecutiveFailureCount: 0,
      lastError: null,
      entryCount: 0,
      createdAtMs: 1,
    };
    const entry: Entry = {
      id: 'entry-1',
      feedId: feed.id,
      sourceKey: 'source-1',
      url: null,
      title: 'Entry',
      author: null,
      summary: null,
      contentHtml: null,
      contentText: null,
      publishedAtMs: null,
      updatedAtMs: null,
      createdAtMs: 2,
    };
    try {
      createFeedRepository(database.connection).createFeed(feed, [entry], {
        validators: { etag: null, lastModified: null },
      });
      database.connection.query('DELETE FROM entry_search_documents WHERE entry_id = ?').run(entry.id);
      database.connection.run(`
        CREATE TRIGGER reject_search_backfill
        BEFORE INSERT ON entry_search_documents
        BEGIN
          SELECT RAISE(ABORT, 'search backfill rejected');
        END
      `);
      expect(() => database.initialize()).toThrow('search backfill rejected');
      expect(
        database.connection.query<{ count: number }, []>('SELECT COUNT(*) AS count FROM entry_search_documents').get()
          ?.count,
      ).toBe(0);
    } finally {
      database.close();
    }
  });
});
