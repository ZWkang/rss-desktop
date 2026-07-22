import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, test } from 'bun:test';

import { createDatabase } from './client';
import {
  ENTRY_READING_STATE_MIGRATION_ID,
  FEED_FETCH_DIAGNOSTICS_MIGRATION_ID,
  FEED_SCHEMA_MIGRATION_ID,
  FEED_SCHEMA_SQL,
  INITIAL_SCHEMA_MIGRATION_ID,
  OPML_FOLDER_SCHEMA_MIGRATION_ID,
  OPML_FOLDER_SCHEMA_SQL,
  SCHEMA_MIGRATIONS,
  SCHEMA_MIGRATIONS_TABLE_SQL,
} from './schema';

type SqliteNameRow = { name: string };
type ForeignKeysRow = { foreign_keys: number };
type CountRow = { count: number };

describe('createDatabase', () => {
  test('applies the migration harness and feed schema exactly once', () => {
    const database = createDatabase({ path: ':memory:' });

    try {
      database.initialize();
      database.initialize();

      const tables = database.connection
        .query<SqliteNameRow, []>("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name")
        .all();
      const migrationCount = database.connection
        .query<CountRow, []>('SELECT COUNT(*) AS count FROM schema_migrations')
        .get();

      expect(tables.map((table) => table.name)).toEqual([
        'entries',
        'entry_reading_states',
        'feeds',
        'folders',
        'schema_migrations',
      ]);
      expect(migrationCount?.count).toBe(SCHEMA_MIGRATIONS.length);
    } finally {
      database.close();
    }
  });

  test('upgrades a real 004 file database with legacy entries marked read and remains idempotent', () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-server-reading-upgrade-test-'));
    const databasePath = join(directory, 'control-plane.sqlite');

    try {
      const first = createDatabase({ path: databasePath });
      first.connection.run(SCHEMA_MIGRATIONS_TABLE_SQL);
      for (const statement of FEED_SCHEMA_SQL) first.connection.run(statement);
      for (const statement of OPML_FOLDER_SCHEMA_SQL) first.connection.run(statement);
      first.connection.run('ALTER TABLE feeds ADD COLUMN etag TEXT');
      first.connection.run('ALTER TABLE feeds ADD COLUMN last_modified TEXT');
      first.connection.run(
        'ALTER TABLE feeds ADD COLUMN last_http_status INTEGER CHECK (last_http_status BETWEEN 100 AND 599)',
      );
      first.connection.run(
        'ALTER TABLE feeds ADD COLUMN consecutive_failure_count INTEGER NOT NULL DEFAULT 0 CHECK (consecutive_failure_count >= 0)',
      );
      const recordMigration = first.connection.query('INSERT INTO schema_migrations (id, applied_at_ms) VALUES (?, ?)');
      recordMigration.run(INITIAL_SCHEMA_MIGRATION_ID, 1);
      recordMigration.run(FEED_SCHEMA_MIGRATION_ID, 2);
      recordMigration.run(OPML_FOLDER_SCHEMA_MIGRATION_ID, 3);
      recordMigration.run(FEED_FETCH_DIAGNOSTICS_MIGRATION_ID, 4);
      first.connection
        .query(
          `INSERT INTO feeds (
            id, url, site_url, title, description, format, folder_id,
            last_checked_at_ms, last_successful_at_ms,
            etag, last_modified, last_http_status, consecutive_failure_count,
            last_error_code, last_error_message, last_error_at_ms, created_at_ms
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          'legacy-feed',
          'https://legacy.example/feed.xml',
          null,
          'Legacy Feed',
          null,
          'rss',
          null,
          10,
          10,
          null,
          null,
          200,
          0,
          null,
          null,
          null,
          10,
        );
      first.connection
        .query(
          `INSERT INTO entries (
            id, feed_id, source_key, url, title, author, summary,
            content_html, content_text, published_at_ms, updated_at_ms, created_at_ms
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          'legacy-entry',
          'legacy-feed',
          'legacy-source',
          null,
          'Legacy entry',
          null,
          null,
          null,
          null,
          null,
          null,
          12,
        );
      first.close();

      const reopened = createDatabase({ path: databasePath });
      reopened.initialize();
      reopened.initialize();
      const state = reopened.connection
        .query<{ entry_id: string; read_at_ms: number | null }, []>(
          "SELECT entry_id, read_at_ms FROM entry_reading_states WHERE entry_id = 'legacy-entry'",
        )
        .get();
      const migrationCount = reopened.connection
        .query<CountRow, [string]>('SELECT COUNT(*) AS count FROM schema_migrations WHERE id = ?')
        .get(ENTRY_READING_STATE_MIGRATION_ID);

      expect(state).toEqual({ entry_id: 'legacy-entry', read_at_ms: 12 });
      expect(migrationCount?.count).toBe(1);

      reopened.connection.query("DELETE FROM entries WHERE id = 'legacy-entry'").run();
      const stateAfterCascade = reopened.connection
        .query<CountRow, []>("SELECT COUNT(*) AS count FROM entry_reading_states WHERE entry_id = 'legacy-entry'")
        .get();
      expect(stateAfterCascade?.count).toBe(0);
      reopened.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('upgrades a 003 database with private validators and public fetch diagnostics', () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-server-diagnostics-upgrade-test-'));
    const databasePath = join(directory, 'control-plane.sqlite');

    try {
      const first = createDatabase({ path: databasePath });
      first.connection.run(SCHEMA_MIGRATIONS_TABLE_SQL);
      for (const statement of FEED_SCHEMA_SQL) first.connection.run(statement);
      for (const statement of OPML_FOLDER_SCHEMA_SQL) first.connection.run(statement);
      const recordMigration = first.connection.query('INSERT INTO schema_migrations (id, applied_at_ms) VALUES (?, ?)');
      recordMigration.run(INITIAL_SCHEMA_MIGRATION_ID, 1);
      recordMigration.run(FEED_SCHEMA_MIGRATION_ID, 2);
      recordMigration.run(OPML_FOLDER_SCHEMA_MIGRATION_ID, 3);
      first.connection
        .query(
          `INSERT INTO feeds (
            id, url, site_url, title, description, format, folder_id,
            last_checked_at_ms, last_successful_at_ms,
            last_error_code, last_error_message, last_error_at_ms, created_at_ms
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          'legacy-feed',
          'https://legacy.example/feed.xml',
          null,
          'Legacy Feed',
          null,
          'rss',
          null,
          1,
          1,
          null,
          null,
          null,
          1,
        );
      first.close();

      const reopened = createDatabase({ path: databasePath });
      reopened.initialize();
      reopened.initialize();
      const legacyFeed = reopened.connection
        .query<
          {
            etag: string | null;
            last_modified: string | null;
            last_http_status: number | null;
            consecutive_failure_count: number;
          },
          []
        >(
          `SELECT etag, last_modified, last_http_status, consecutive_failure_count
           FROM feeds WHERE id = 'legacy-feed'`,
        )
        .get();
      const migrationCount = reopened.connection
        .query<CountRow, [string]>('SELECT COUNT(*) AS count FROM schema_migrations WHERE id = ?')
        .get(FEED_FETCH_DIAGNOSTICS_MIGRATION_ID);

      expect(legacyFeed).toEqual({
        etag: null,
        last_modified: null,
        last_http_status: null,
        consecutive_failure_count: 0,
      });
      expect(migrationCount?.count).toBe(1);
      reopened.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('upgrades an existing feed database with the folders table and nullable folder_id', () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-server-upgrade-test-'));
    const databasePath = join(directory, 'control-plane.sqlite');

    try {
      const first = createDatabase({ path: databasePath });
      first.connection.run(SCHEMA_MIGRATIONS_TABLE_SQL);
      for (const statement of FEED_SCHEMA_SQL) first.connection.run(statement);
      const recordMigration = first.connection.query('INSERT INTO schema_migrations (id, applied_at_ms) VALUES (?, ?)');
      recordMigration.run(INITIAL_SCHEMA_MIGRATION_ID, 1);
      recordMigration.run(FEED_SCHEMA_MIGRATION_ID, 2);
      first.connection
        .query(
          `INSERT INTO feeds (
            id, url, site_url, title, description, format,
            last_checked_at_ms, last_successful_at_ms,
            last_error_code, last_error_message, last_error_at_ms, created_at_ms
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          'legacy-feed',
          'https://legacy.example/feed.xml',
          null,
          'Legacy Feed',
          null,
          'rss',
          1,
          1,
          null,
          null,
          null,
          1,
        );
      first.close();

      const reopened = createDatabase({ path: databasePath });
      reopened.initialize();
      const folderColumn = reopened.connection
        .query<{ name: string; dflt_value: string | null }, []>("PRAGMA table_info('feeds')")
        .all()
        .find((column) => column.name === 'folder_id');
      const folderTable = reopened.connection
        .query<CountRow, []>("SELECT COUNT(*) AS count FROM sqlite_schema WHERE type = 'table' AND name = 'folders'")
        .get();
      const legacyFeed = reopened.connection
        .query<{ folder_id: string | null }, []>("SELECT folder_id FROM feeds WHERE id = 'legacy-feed'")
        .get();

      expect(folderColumn).toBeDefined();
      expect(folderColumn?.dflt_value).toBeNull();
      expect(folderTable?.count).toBe(1);
      expect(legacyFeed?.folder_id).toBeNull();
      reopened.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('enables SQLite foreign key enforcement', () => {
    const database = createDatabase({ path: ':memory:' });

    try {
      const pragma = database.connection.query<ForeignKeysRow, []>('PRAGMA foreign_keys').get();
      expect(pragma?.foreign_keys).toBe(1);
    } finally {
      database.close();
    }
  });

  test('creates parent directories for file databases', () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-server-path-test-'));
    const databasePath = join(directory, 'nested', 'control-plane.sqlite');
    const database = createDatabase({ path: databasePath });

    try {
      database.initialize();
      expect(existsSync(databasePath)).toBe(true);
    } finally {
      database.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('rejects an empty database path', () => {
    expect(() => createDatabase({ path: '' })).toThrow('Database path is required');
  });
});
