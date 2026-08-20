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
  FOLDER_EDITING_MIGRATION_ID,
  FOLDER_EDITING_SQL,
  INITIAL_SCHEMA_MIGRATION_ID,
  OPML_FOLDER_SCHEMA_MIGRATION_ID,
  OPML_FOLDER_SCHEMA_SQL,
  READING_COLLECTIONS_MIGRATION_ID,
  READING_POSITION_MIGRATION_ID,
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
        'duplicate_group_generations',
        'duplicate_group_members',
        'duplicate_group_state',
        'duplicate_groups',
        'entries',
        'entry_content_extraction_states',
        'entry_content_snapshots',
        'entry_duplicate_feature_bands',
        'entry_duplicate_features',
        'entry_reading_positions',
        'entry_reading_states',
        'entry_revisions',
        'entry_rule_decisions',
        'entry_search_dirty_entries',
        'entry_search_documents',
        'entry_search_embedding_chunks',
        'entry_search_index_documents',
        'entry_search_index_state',
        'entry_search_lexical_fts',
        'entry_search_lexical_fts_config',
        'entry_search_lexical_fts_content',
        'entry_search_lexical_fts_data',
        'entry_search_lexical_fts_docsize',
        'entry_search_lexical_fts_idx',
        'entry_tag_assignments',
        'feed_default_tags',
        'feed_deletion_receipts',
        'feeds',
        'folders',
        'pending_rule_evaluations',
        'reading_scope_positions',
        'rule_evaluation_items',
        'rule_evaluation_runs',
        'rule_set_state',
        'rule_tag_refs',
        'rules',
        'saved_search_tag_refs',
        'saved_searches',
        'schema_migrations',
        'tags',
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

  test('adds 006 to a pre-collections database with 007 already applied and remains idempotent', () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-server-collections-upgrade-test-'));
    const databasePath = join(directory, 'control-plane.sqlite');

    try {
      const first = createDatabase({ path: databasePath });
      first.connection.run(SCHEMA_MIGRATIONS_TABLE_SQL);
      const recordMigration = first.connection.query('INSERT INTO schema_migrations (id, applied_at_ms) VALUES (?, ?)');
      for (const [index, migration] of SCHEMA_MIGRATIONS.entries()) {
        if (migration.id === READING_COLLECTIONS_MIGRATION_ID) break;
        for (const statement of migration.statements) first.connection.run(statement);
        recordMigration.run(migration.id, index + 1);
      }
      for (const statement of FOLDER_EDITING_SQL) first.connection.run(statement);
      recordMigration.run(FOLDER_EDITING_MIGRATION_ID, 7);
      expect(SCHEMA_MIGRATIONS.map((migration) => migration.id).slice(4, 7)).toEqual([
        ENTRY_READING_STATE_MIGRATION_ID,
        READING_COLLECTIONS_MIGRATION_ID,
        FOLDER_EDITING_MIGRATION_ID,
      ]);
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
          'collection-feed',
          'https://collections.example/feed.xml',
          null,
          'Collection Feed',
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
          'collection-entry',
          'collection-feed',
          'collection-source',
          null,
          'Collection entry',
          null,
          null,
          null,
          null,
          null,
          null,
          12,
        );
      first.connection
        .query('INSERT INTO entry_reading_states (entry_id, read_at_ms) VALUES (?, ?)')
        .run('collection-entry', 15);
      expect(
        first.connection
          .query<{ name: string }, []>("PRAGMA table_info('entry_reading_states')")
          .all()
          .map((column) => column.name),
      ).toEqual(['entry_id', 'read_at_ms']);
      first.close();

      const reopened = createDatabase({ path: databasePath });
      reopened.initialize();
      reopened.initialize();
      const columns = reopened.connection
        .query<{ name: string }, []>("PRAGMA table_info('entry_reading_states')")
        .all()
        .map((column) => column.name);
      const indexes = reopened.connection
        .query<SqliteNameRow, []>(
          "SELECT name FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'entry_reading_states' ORDER BY name",
        )
        .all()
        .map((index) => index.name);
      const state = reopened.connection
        .query<
          {
            read_at_ms: number | null;
            starred_at_ms: number | null;
            saved_for_later_at_ms: number | null;
            archived_at_ms: number | null;
          },
          []
        >(
          `SELECT read_at_ms, starred_at_ms, saved_for_later_at_ms, archived_at_ms
           FROM entry_reading_states WHERE entry_id = 'collection-entry'`,
        )
        .get();
      const migrationCount = reopened.connection
        .query<CountRow, [string]>('SELECT COUNT(*) AS count FROM schema_migrations WHERE id = ?')
        .get(READING_COLLECTIONS_MIGRATION_ID);

      expect(columns).toEqual(['entry_id', 'read_at_ms', 'starred_at_ms', 'saved_for_later_at_ms', 'archived_at_ms']);
      expect(indexes).toEqual(
        expect.arrayContaining([
          'entry_reading_states_archived_order_idx',
          'entry_reading_states_later_order_idx',
          'entry_reading_states_starred_order_idx',
        ]),
      );
      expect(state).toEqual({
        read_at_ms: 15,
        starred_at_ms: null,
        saved_for_later_at_ms: null,
        archived_at_ms: null,
      });
      expect(migrationCount?.count).toBe(1);
      reopened.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('upgrades a real 007 file database with position tables without changing existing reading facts', () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-server-position-upgrade-test-'));
    const databasePath = join(directory, 'control-plane.sqlite');

    try {
      const first = createDatabase({ path: databasePath });
      first.connection.run(SCHEMA_MIGRATIONS_TABLE_SQL);
      const recordMigration = first.connection.query('INSERT INTO schema_migrations (id, applied_at_ms) VALUES (?, ?)');
      for (const [index, migration] of SCHEMA_MIGRATIONS.entries()) {
        if (migration.id === READING_POSITION_MIGRATION_ID) break;
        for (const statement of migration.statements) first.connection.run(statement);
        recordMigration.run(migration.id, index + 1);
      }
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
          'position-feed',
          'https://positions.example/feed.xml',
          null,
          'Position Feed',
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
          'position-entry',
          'position-feed',
          'position-source',
          null,
          'Position entry',
          null,
          null,
          null,
          null,
          null,
          null,
          12,
        );
      first.connection
        .query(
          `INSERT INTO entry_reading_states (
            entry_id, read_at_ms, starred_at_ms, saved_for_later_at_ms, archived_at_ms
          ) VALUES (?, ?, ?, ?, ?)`,
        )
        .run('position-entry', 15, 16, null, null);
      first.close();

      const reopened = createDatabase({ path: databasePath });
      reopened.initialize();
      reopened.initialize();
      const tables = reopened.connection
        .query<SqliteNameRow, []>(
          `SELECT name FROM sqlite_schema
           WHERE type = 'table' AND name IN ('entry_reading_positions', 'reading_scope_positions')
           ORDER BY name`,
        )
        .all();
      const state = reopened.connection
        .query<{ read_at_ms: number | null; starred_at_ms: number | null }, []>(
          `SELECT read_at_ms, starred_at_ms FROM entry_reading_states WHERE entry_id = 'position-entry'`,
        )
        .get();
      const migrationCount = reopened.connection
        .query<CountRow, [string]>('SELECT COUNT(*) AS count FROM schema_migrations WHERE id = ?')
        .get(READING_POSITION_MIGRATION_ID);

      expect(tables.map((table) => table.name)).toEqual(['entry_reading_positions', 'reading_scope_positions']);
      expect(state).toEqual({ read_at_ms: 15, starred_at_ms: 16 });
      expect(migrationCount?.count).toBe(1);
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
