import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, test } from 'bun:test';

import { createStoredEntryRevision, insertEntryRevision } from '../revision/materializer';
import { createDatabase } from './client';
import {
  ENTRY_WEB_CONTENT_MIGRATION_ID,
  SCHEMA_MIGRATIONS,
  SCHEMA_MIGRATIONS_TABLE_SQL,
  TAG_ORGANIZATION_MIGRATION_ID,
} from './schema';

type CountRow = { count: number };
type NameRow = { name: string };

describe('012 tag organization migration', () => {
  test('upgrades a real 011 file, preserves prior facts, reopens idempotently, and enforces ownership rules', () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-server-tags-upgrade-test-'));
    const databasePath = join(directory, 'control-plane.sqlite');

    try {
      const first = createDatabase({ path: databasePath });
      first.connection.run(SCHEMA_MIGRATIONS_TABLE_SQL);
      const recordMigration = first.connection.query('INSERT INTO schema_migrations (id, applied_at_ms) VALUES (?, ?)');
      for (const [index, migration] of SCHEMA_MIGRATIONS.entries()) {
        if (migration.id === TAG_ORGANIZATION_MIGRATION_ID) break;
        for (const statement of migration.statements) first.connection.run(statement);
        recordMigration.run(migration.id, index + 1);
      }
      expect(
        first.connection
          .query<CountRow, string>('SELECT COUNT(*) AS count FROM schema_migrations WHERE id = ?')
          .get(ENTRY_WEB_CONTENT_MIGRATION_ID),
      ).toEqual({ count: 1 });

      first.connection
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
          'Feed',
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
        .run('entry-1', 'feed-1', 'source-1', null, 'Entry', null, null, null, null, null, null, 11);
      first.connection
        .query(
          `INSERT INTO entry_reading_states (
             entry_id, read_at_ms, starred_at_ms, saved_for_later_at_ms, archived_at_ms
           ) VALUES (?, ?, ?, ?, ?)`,
        )
        .run('entry-1', 12, 13, null, null);
      first.connection
        .query('INSERT INTO entry_reading_positions (entry_id, progress, updated_at_ms) VALUES (?, ?, ?)')
        .run('entry-1', 0.5, 14);
      first.connection
        .query(
          `INSERT INTO reading_scope_positions (
             scope_key, scope_kind, scope_ref_id, anchor_entry_id, updated_at_ms
           ) VALUES (?, ?, ?, ?, ?)`,
        )
        .run('["inbox"]', 'inbox', null, 'entry-1', 15);
      first.connection
        .query(
          `INSERT INTO entry_search_documents (
             entry_id, title_text, author_text, feed_title_text, summary_text, content_text, html_text
           ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run('entry-1', 'entry', '', 'feed', '', '', '');
      const revision = createStoredEntryRevision(
        {
          id: 'entry-1',
          feedId: 'feed-1',
          sourceKey: 'source-1',
          url: null,
          title: 'Entry',
          author: null,
          summary: null,
          contentHtml: null,
          contentText: null,
          publishedAtMs: null,
          updatedAtMs: null,
          createdAtMs: 11,
        },
        1,
        11,
        true,
      );
      insertEntryRevision(first.connection, revision);
      first.connection
        .query(
          `INSERT INTO entry_content_snapshots (
             id, entry_id, base_revision_id, extractor_version, source_url, final_url,
             title, byline, excerpt, content_html, content_text, content_hash, extracted_at_ms
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          'snapshot-1',
          'entry-1',
          revision.id,
          'readability-v1',
          'https://example.com/article',
          'https://example.com/article',
          'Web Entry',
          null,
          null,
          '<p>Web content</p>',
          'Web content',
          'b'.repeat(64),
          16,
        );
      first.connection
        .query(
          `INSERT INTO entry_content_extraction_states (
             base_revision_id, entry_id, status, last_extractor_version, last_attempted_at_ms,
             last_http_status, last_error_code, last_error_message, latest_snapshot_id
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(revision.id, 'entry-1', 'succeeded', 'readability-v1', 16, 200, null, null, 'snapshot-1');
      first.close();

      const upgraded = createDatabase({ path: databasePath });
      upgraded.initialize();
      upgraded.initialize();
      expect(
        upgraded.connection
          .query<NameRow, []>(
            `SELECT name FROM sqlite_schema
             WHERE type = 'table' AND name IN ('tags', 'entry_tag_assignments', 'feed_default_tags')
             ORDER BY name`,
          )
          .all()
          .map((row) => row.name),
      ).toEqual(['entry_tag_assignments', 'feed_default_tags', 'tags']);
      expect(
        upgraded.connection
          .query<NameRow, []>(
            `SELECT name FROM sqlite_schema
             WHERE type = 'index'
               AND name IN ('entry_tag_assignments_tag_entry_idx', 'feed_default_tags_tag_feed_idx')
             ORDER BY name`,
          )
          .all()
          .map((row) => row.name),
      ).toEqual(['entry_tag_assignments_tag_entry_idx', 'feed_default_tags_tag_feed_idx']);
      expect(
        upgraded.connection
          .query<CountRow, string>('SELECT COUNT(*) AS count FROM schema_migrations WHERE id = ?')
          .get(TAG_ORGANIZATION_MIGRATION_ID),
      ).toEqual({ count: 1 });
      expect(
        upgraded.connection
          .query<
            {
              read_at_ms: number;
              starred_at_ms: number;
              progress: number;
              anchor_entry_id: string;
            },
            []
          >(
            `SELECT
               states.read_at_ms,
               states.starred_at_ms,
               positions.progress,
               scope_positions.anchor_entry_id
             FROM entry_reading_states AS states
             JOIN entry_reading_positions AS positions ON positions.entry_id = states.entry_id
             JOIN reading_scope_positions AS scope_positions ON scope_positions.anchor_entry_id = states.entry_id
             WHERE states.entry_id = 'entry-1'`,
          )
          .get(),
      ).toEqual({ read_at_ms: 12, starred_at_ms: 13, progress: 0.5, anchor_entry_id: 'entry-1' });
      expect(
        upgraded.connection
          .query<
            {
              revision_id: string;
              snapshot_id: string;
              status: string;
              latest_snapshot_id: string;
              title_text: string;
            },
            []
          >(
            `SELECT
               revisions.id AS revision_id,
               snapshots.id AS snapshot_id,
               states.status,
               states.latest_snapshot_id,
               search.title_text
             FROM entry_revisions AS revisions
             JOIN entry_content_snapshots AS snapshots ON snapshots.base_revision_id = revisions.id
             JOIN entry_content_extraction_states AS states ON states.base_revision_id = revisions.id
             JOIN entry_search_documents AS search ON search.entry_id = revisions.entry_id
             WHERE revisions.entry_id = 'entry-1' AND revisions.is_current = 1`,
          )
          .get(),
      ).toEqual({
        revision_id: revision.id,
        snapshot_id: 'snapshot-1',
        status: 'succeeded',
        latest_snapshot_id: 'snapshot-1',
        title_text: 'entry',
      });

      upgraded.connection
        .query(
          `INSERT INTO tags (id, name, normalized_name, version, created_at_ms, updated_at_ms)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run('tag-1', 'Tech', 'tech', 1, 20, 20);
      expect(() =>
        upgraded.connection
          .query(
            `INSERT INTO tags (id, name, normalized_name, version, created_at_ms, updated_at_ms)
             VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .run('tag-invalid-version', 'Invalid', 'invalid', 0, 20, 20),
      ).toThrow();
      expect(() =>
        upgraded.connection
          .query(
            `INSERT INTO tags (id, name, normalized_name, version, created_at_ms, updated_at_ms)
             VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .run('tag-duplicate-name', 'TECH', 'tech', 1, 20, 20),
      ).toThrow();
      upgraded.connection
        .query('INSERT INTO entry_tag_assignments (entry_id, tag_id, assigned_at_ms) VALUES (?, ?, ?)')
        .run('entry-1', 'tag-1', 21);
      upgraded.connection
        .query('INSERT INTO feed_default_tags (feed_id, tag_id, created_at_ms) VALUES (?, ?, ?)')
        .run('feed-1', 'tag-1', 22);
      expect(() => upgraded.connection.query('DELETE FROM tags WHERE id = ?').run('tag-1')).toThrow();

      upgraded.connection.query('DELETE FROM feeds WHERE id = ?').run('feed-1');
      expect(
        upgraded.connection.query<CountRow, []>('SELECT COUNT(*) AS count FROM entry_tag_assignments').get(),
      ).toEqual({ count: 0 });
      expect(upgraded.connection.query<CountRow, []>('SELECT COUNT(*) AS count FROM feed_default_tags').get()).toEqual({
        count: 0,
      });
      expect(upgraded.connection.query<CountRow, []>('SELECT COUNT(*) AS count FROM tags').get()).toEqual({
        count: 1,
      });
      upgraded.connection.query('DELETE FROM tags WHERE id = ?').run('tag-1');
      upgraded.close();

      const reopened = createDatabase({ path: databasePath });
      reopened.initialize();
      expect(
        reopened.connection
          .query<CountRow, string>('SELECT COUNT(*) AS count FROM schema_migrations WHERE id = ?')
          .get(TAG_ORGANIZATION_MIGRATION_ID),
      ).toEqual({ count: 1 });
      reopened.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('rolls back every 012 statement and its migration record when a later statement fails', () => {
    const database = createDatabase({ path: ':memory:' });
    try {
      database.connection.run(SCHEMA_MIGRATIONS_TABLE_SQL);
      const recordMigration = database.connection.query(
        'INSERT INTO schema_migrations (id, applied_at_ms) VALUES (?, ?)',
      );
      for (const [index, migration] of SCHEMA_MIGRATIONS.entries()) {
        if (migration.id === TAG_ORGANIZATION_MIGRATION_ID) break;
        for (const statement of migration.statements) database.connection.run(statement);
        recordMigration.run(migration.id, index + 1);
      }
      database.connection.run('CREATE TABLE feed_default_tags (fixture INTEGER)');

      expect(() => database.initialize()).toThrow();
      for (const tableName of ['tags', 'entry_tag_assignments']) {
        expect(
          database.connection
            .query<NameRow, string>("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = ?")
            .get(tableName),
        ).toBeNull();
      }
      expect(
        database.connection
          .query<CountRow, string>('SELECT COUNT(*) AS count FROM schema_migrations WHERE id = ?')
          .get(TAG_ORGANIZATION_MIGRATION_ID),
      ).toEqual({ count: 0 });
      expect(
        database.connection
          .query<NameRow, string>("SELECT name FROM sqlite_schema WHERE type = 'table' AND name = ?")
          .get('feed_default_tags'),
      ).toEqual({ name: 'feed_default_tags' });
    } finally {
      database.close();
    }
  });
});
