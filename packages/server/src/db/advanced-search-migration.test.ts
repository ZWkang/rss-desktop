import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, test } from 'bun:test';

import { ADVANCED_SEARCH_CONFIG_HASH } from '../advanced-search/constants';
import { createStoredEntryRevision, insertEntryRevision } from '../revision/materializer';
import { createDatabase } from './client';
import { ADVANCED_SEARCH_MIGRATION_ID, SCHEMA_MIGRATIONS, SCHEMA_MIGRATIONS_TABLE_SQL } from './schema';

type CountRow = { count: number };

describe('013 advanced search migration', () => {
  test('upgrades a real 012 file without changing source facts and remains idempotent after reopen', () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-advanced-search-upgrade-test-'));
    const databasePath = join(directory, 'control-plane.sqlite');

    try {
      const beforeUpgrade = createDatabase({ path: databasePath });
      beforeUpgrade.connection.run(SCHEMA_MIGRATIONS_TABLE_SQL);
      const recordMigration = beforeUpgrade.connection.query(
        'INSERT INTO schema_migrations (id, applied_at_ms) VALUES (?, ?)',
      );
      for (const [index, migration] of SCHEMA_MIGRATIONS.entries()) {
        if (migration.id === ADVANCED_SEARCH_MIGRATION_ID) break;
        for (const statement of migration.statements) beforeUpgrade.connection.run(statement);
        recordMigration.run(migration.id, index + 1);
      }

      beforeUpgrade.connection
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
          '技术周刊',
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
      beforeUpgrade.connection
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
          'https://example.com/entry',
          '南京市长江大桥',
          '作者',
          '摘要',
          '<p>Feed 正文</p>',
          'Feed 正文',
          11,
          12,
          13,
        );
      beforeUpgrade.connection
        .query(
          `INSERT INTO entry_reading_states (
             entry_id, read_at_ms, starred_at_ms, saved_for_later_at_ms, archived_at_ms
           ) VALUES (?, ?, ?, ?, ?)`,
        )
        .run('entry-1', null, 14, null, null);
      beforeUpgrade.connection
        .query(
          `INSERT INTO entry_search_documents (
             entry_id, title_text, author_text, feed_title_text, summary_text, content_text, html_text
           ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run('entry-1', '南京市长江大桥', '作者', '技术周刊', '摘要', 'feed 正文', 'feed 正文');

      const revision = createStoredEntryRevision(
        {
          id: 'entry-1',
          feedId: 'feed-1',
          sourceKey: 'source-1',
          url: 'https://example.com/entry',
          title: '南京市长江大桥',
          author: '作者',
          summary: '摘要',
          contentHtml: '<p>Feed 正文</p>',
          contentText: 'Feed 正文',
          publishedAtMs: 11,
          updatedAtMs: 12,
          createdAtMs: 13,
        },
        1,
        13,
        true,
      );
      insertEntryRevision(beforeUpgrade.connection, revision);
      beforeUpgrade.connection
        .query(
          'INSERT INTO tags (id, name, normalized_name, version, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run('tag-1', '工程', '工程', 1, 15, 15);
      beforeUpgrade.connection
        .query('INSERT INTO entry_tag_assignments (entry_id, tag_id, assigned_at_ms) VALUES (?, ?, ?)')
        .run('entry-1', 'tag-1', 15);
      beforeUpgrade.close();

      const upgraded = createDatabase({ path: databasePath });
      upgraded.initialize();
      upgraded.initialize();

      expect(
        upgraded.connection
          .query<
            {
              fact_revision: number;
              document_revision: number;
              lexical_status: string;
              semantic_status: string;
              config_hash: string;
            },
            []
          >(
            `SELECT fact_revision, document_revision, lexical_status, semantic_status, config_hash
             FROM entry_search_index_state`,
          )
          .get(),
      ).toEqual({
        fact_revision: 1,
        document_revision: 1,
        lexical_status: 'building',
        semantic_status: 'building',
        config_hash: ADVANCED_SEARCH_CONFIG_HASH,
      });
      expect(
        upgraded.connection
          .query<{ entry_id: string; target_document_revision: number; reason: string }, []>(
            `SELECT entry_id, target_document_revision, reason
             FROM entry_search_dirty_entries`,
          )
          .get(),
      ).toEqual({
        entry_id: 'entry-1',
        target_document_revision: 1,
        reason: 'config-changed',
      });
      expect(
        upgraded.connection
          .query<
            {
              title: string;
              revision_id: string;
              tag_name: string;
              starred_at_ms: number;
              projected_title: string;
            },
            []
          >(
            `SELECT
               entries.title,
               revisions.id AS revision_id,
               tags.name AS tag_name,
               reading.starred_at_ms,
               projected.title_text AS projected_title
             FROM entries
             JOIN entry_revisions AS revisions
               ON revisions.entry_id = entries.id AND revisions.is_current = 1
             JOIN entry_tag_assignments AS assignments ON assignments.entry_id = entries.id
             JOIN tags ON tags.id = assignments.tag_id
             JOIN entry_reading_states AS reading ON reading.entry_id = entries.id
             JOIN entry_search_documents AS projected ON projected.entry_id = entries.id`,
          )
          .get(),
      ).toEqual({
        title: '南京市长江大桥',
        revision_id: revision.id,
        tag_name: '工程',
        starred_at_ms: 14,
        projected_title: '南京市长江大桥',
      });
      expect(
        upgraded.connection
          .query<CountRow, string>('SELECT COUNT(*) AS count FROM schema_migrations WHERE id = ?')
          .get(ADVANCED_SEARCH_MIGRATION_ID),
      ).toEqual({ count: 1 });
      upgraded.close();

      const reopened = createDatabase({ path: databasePath });
      reopened.initialize();
      expect(
        reopened.connection.query<CountRow, []>('SELECT COUNT(*) AS count FROM entry_search_index_state').get(),
      ).toEqual({ count: 1 });
      expect(
        reopened.connection.query<CountRow, []>('SELECT COUNT(*) AS count FROM entry_search_dirty_entries').get(),
      ).toEqual({ count: 1 });
      reopened.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('enforces generation identities, embedding size, status shape, and entry cascade', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();

    try {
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
          'Feed',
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
        .run('entry-1', 'feed-1', 'source-1', null, 'Entry', null, null, null, null, null, null, 1);
      database.connection
        .query(
          `INSERT INTO entry_search_index_documents (
             build_generation, entry_id, base_revision_id, content_snapshot_id, content_kind,
             source_hash, tag_ids_json, title_text, author_text, feed_title_text,
             summary_text, body_text, tags_text, title_tokens, author_tokens,
             feed_title_tokens, summary_tokens, body_tokens, tags_tokens
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          'build-1',
          'entry-1',
          'revision-1',
          null,
          'metadata-only',
          'a'.repeat(64),
          '[]',
          'entry',
          '',
          'feed',
          '',
          '',
          '',
          'entry',
          '',
          'feed',
          '',
          '',
          '',
        );

      expect(() =>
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
            'chunk-1',
            'entry-1',
            0,
            'revision-1',
            null,
            0,
            0,
            'b'.repeat(64),
            '',
            'model',
            'revision',
            ADVANCED_SEARCH_CONFIG_HASH,
            Buffer.alloc(4),
          ),
      ).toThrow();
      expect(() =>
        database.connection.run(
          `UPDATE entry_search_index_state
           SET lexical_status = 'failed',
               lexical_error_code = NULL,
               lexical_error_message = NULL,
               lexical_error_request_id = NULL`,
        ),
      ).toThrow();

      database.connection
        .query(
          `INSERT INTO entry_search_lexical_fts (
             build_generation, entry_id, title, author, feed_title, summary, body, tags
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run('orphan-build', 'missing-entry', 'orphan', '', '', '', '', '');
      expect(
        database.connection
          .query<CountRow, []>(
            `SELECT COUNT(*) AS count
             FROM entry_search_lexical_fts
             WHERE build_generation = 'orphan-build'`,
          )
          .get(),
      ).toEqual({ count: 1 });

      database.connection.query('DELETE FROM entries WHERE id = ?').run('entry-1');
      expect(
        database.connection
          .query<CountRow, []>(
            `SELECT COUNT(*) AS count
             FROM entry_search_dirty_entries
             WHERE entry_id = 'entry-1'`,
          )
          .get(),
      ).toEqual({ count: 0 });
    } finally {
      database.close();
    }
  });
});
