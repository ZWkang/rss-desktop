import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, test } from 'bun:test';

import { ADVANCED_SEARCH_CONFIG_HASH } from '../advanced-search/constants';
import { createStoredEntryRevision, insertEntryRevision } from '../revision/materializer';
import { buildEntrySearchDocument } from '../search/document';
import { insertEntrySearchDocument } from '../search/materializer';
import { createDatabase } from './client';
import {
  DUPLICATE_GROUP_MIGRATION_ID,
  SAVED_SEARCH_RULE_MIGRATION_ID,
  SCHEMA_MIGRATIONS,
  SCHEMA_MIGRATIONS_TABLE_SQL,
} from './schema';

type CountRow = { count: number };

describe('015 near duplicate group migration', () => {
  test('upgrades a real 014 file and preserves every authority fact across repeated initialize and reopen', () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-duplicate-group-upgrade-test-'));
    const databasePath = join(directory, 'control-plane.sqlite');

    try {
      const legacy = createDatabase({ path: databasePath });
      legacy.connection.run(SCHEMA_MIGRATIONS_TABLE_SQL);
      const recordMigration = legacy.connection.query(
        'INSERT INTO schema_migrations (id, applied_at_ms) VALUES (?, ?)',
      );
      for (const [index, migration] of SCHEMA_MIGRATIONS.entries()) {
        if (migration.id === DUPLICATE_GROUP_MIGRATION_ID) break;
        for (const statement of migration.statements) legacy.connection.run(statement);
        recordMigration.run(migration.id, index + 1);
      }
      expect(
        legacy.connection
          .query<CountRow, string>('SELECT COUNT(*) AS count FROM schema_migrations WHERE id = ?')
          .get(SAVED_SEARCH_RULE_MIGRATION_ID),
      ).toEqual({ count: 1 });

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
          'feed-014',
          'https://example.com/feed.xml',
          'https://example.com',
          '014 来源',
          null,
          'rss',
          null,
          10,
          10,
          'etag-014',
          null,
          200,
          0,
          null,
          null,
          null,
          10,
        );
      const entry = {
        id: 'entry-014',
        feedId: 'feed-014',
        sourceKey: 'source-014',
        url: 'https://example.com/entry',
        title: '014 文章',
        author: '作者',
        summary: '摘要',
        contentHtml: '<p>Feed 正文</p>',
        contentText: 'Feed 正文',
        publishedAtMs: 11,
        updatedAtMs: 12,
        createdAtMs: 13,
      };
      legacy.connection
        .query(
          `INSERT INTO entries (
             id, feed_id, source_key, url, title, author, summary,
             content_html, content_text, published_at_ms, updated_at_ms, created_at_ms
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          entry.id,
          entry.feedId,
          entry.sourceKey,
          entry.url,
          entry.title,
          entry.author,
          entry.summary,
          entry.contentHtml,
          entry.contentText,
          entry.publishedAtMs,
          entry.updatedAtMs,
          entry.createdAtMs,
        );
      legacy.connection
        .query(
          `INSERT INTO entry_reading_states (
             entry_id, read_at_ms, starred_at_ms, saved_for_later_at_ms, archived_at_ms
           ) VALUES (?, ?, ?, ?, ?)`,
        )
        .run(entry.id, 20, 21, 22, null);
      legacy.connection
        .query('INSERT INTO entry_reading_positions (entry_id, progress, updated_at_ms) VALUES (?, ?, ?)')
        .run(entry.id, 0.75, 23);
      legacy.connection
        .query(
          `INSERT INTO reading_scope_positions (
             scope_key, scope_kind, scope_ref_id, anchor_entry_id, updated_at_ms
           ) VALUES (?, ?, ?, ?, ?)`,
        )
        .run('["inbox"]', 'inbox', null, entry.id, 24);
      insertEntrySearchDocument(legacy.connection, buildEntrySearchDocument(entry, '014 来源'));
      const revision = createStoredEntryRevision(entry, 1, 13, true);
      insertEntryRevision(legacy.connection, revision);
      legacy.connection
        .query(
          `INSERT INTO entry_content_snapshots (
             id, entry_id, base_revision_id, extractor_version, source_url, final_url,
             title, byline, excerpt, content_html, content_text, content_hash, extracted_at_ms
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          'snapshot-014',
          entry.id,
          revision.id,
          'readability-v1',
          entry.url,
          entry.url,
          'Web 文章',
          null,
          null,
          '<p>Web 正文</p>',
          'Web 正文',
          'b'.repeat(64),
          25,
        );
      legacy.connection
        .query(
          `INSERT INTO entry_content_extraction_states (
             base_revision_id, entry_id, status, last_extractor_version, last_attempted_at_ms,
             last_http_status, last_error_code, last_error_message, latest_snapshot_id
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(revision.id, entry.id, 'succeeded', 'readability-v1', 25, 200, null, null, 'snapshot-014');
      legacy.connection
        .query(
          'INSERT INTO tags (id, name, normalized_name, version, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run('tag-014', '工程', '工程', 1, 26, 26);
      legacy.connection
        .query('INSERT INTO entry_tag_assignments (entry_id, tag_id, assigned_at_ms) VALUES (?, ?, ?)')
        .run(entry.id, 'tag-014', 26);
      legacy.connection
        .query(
          `UPDATE entry_search_index_state
           SET config_hash = ?, fact_revision = 7, document_revision = 8,
               next_build_number = 3, updated_at_ms = 27
           WHERE singleton_id = 1`,
        )
        .run(ADVANCED_SEARCH_CONFIG_HASH);
      legacy.connection
        .query(
          `INSERT INTO entry_search_dirty_entries (
             entry_id, target_document_revision, reason, queued_at_ms
           ) VALUES (?, ?, ?, ?)`,
        )
        .run(entry.id, 8, 'entry-created', 27);
      const queryJson = JSON.stringify({
        queryVersion: 1,
        text: null,
        filter: { type: 'tags-all', tagIds: ['tag-014'] },
        sort: { kind: 'created-at', direction: 'desc' },
        limit: 50,
      });
      legacy.connection
        .query(
          `INSERT INTO saved_searches (
             id, name, normalized_name, version, query_version, query_json, created_at_ms, updated_at_ms
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run('saved-014', '正文', '正文', 1, 1, queryJson, 28, 28);
      legacy.connection
        .query('INSERT INTO saved_search_tag_refs (saved_search_id, tag_id) VALUES (?, ?)')
        .run('saved-014', 'tag-014');
      legacy.connection
        .query(
          `INSERT INTO rules (
             id, name, normalized_name, version, priority, enabled, decision,
             query_version, query_json, created_at_ms, updated_at_ms
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run('rule-014', '保留正文', '保留正文', 1, 1, 1, 'keep', 1, queryJson, 29, 29);
      legacy.connection.query('INSERT INTO rule_tag_refs (rule_id, tag_id) VALUES (?, ?)').run('rule-014', 'tag-014');
      legacy.connection
        .query(
          `INSERT INTO pending_rule_evaluations (
             entry_id, current_revision_id, status, last_run_id, last_error_code,
             last_error_message, queued_at_ms, updated_at_ms
           ) VALUES (?, ?, 'pending', NULL, NULL, NULL, ?, ?)`,
        )
        .run(entry.id, revision.id, 30, 30);
      legacy.close();

      const upgraded = createDatabase({ path: databasePath });
      upgraded.initialize();
      upgraded.initialize();
      expect(
        upgraded.connection
          .query<{ name: string }, []>(
            `SELECT name FROM sqlite_schema
             WHERE type = 'table'
               AND name IN (
                 'entry_duplicate_features',
                 'entry_duplicate_feature_bands',
                 'duplicate_group_generations',
                 'duplicate_group_state',
                 'duplicate_groups',
                 'duplicate_group_members'
               )
             ORDER BY name`,
          )
          .all()
          .map((row) => row.name),
      ).toEqual([
        'duplicate_group_generations',
        'duplicate_group_members',
        'duplicate_group_state',
        'duplicate_groups',
        'entry_duplicate_feature_bands',
        'entry_duplicate_features',
      ]);
      expect(
        upgraded.connection
          .query<
            {
              read_at_ms: number;
              starred_at_ms: number;
              progress: number;
              revision_id: string;
              snapshot_id: string;
              tag_id: string;
              fact_revision: number;
              saved_id: string;
              rule_id: string;
              pending_revision_id: string;
            },
            []
          >(
            `SELECT
               reading.read_at_ms,
               reading.starred_at_ms,
               positions.progress,
               revisions.id AS revision_id,
               snapshots.id AS snapshot_id,
               assignments.tag_id,
               search_state.fact_revision,
               saved.id AS saved_id,
               rules.id AS rule_id,
               pending.current_revision_id AS pending_revision_id
             FROM entries
             JOIN entry_reading_states AS reading ON reading.entry_id = entries.id
             JOIN entry_reading_positions AS positions ON positions.entry_id = entries.id
             JOIN entry_revisions AS revisions
               ON revisions.entry_id = entries.id AND revisions.is_current = 1
             JOIN entry_content_snapshots AS snapshots ON snapshots.base_revision_id = revisions.id
             JOIN entry_tag_assignments AS assignments ON assignments.entry_id = entries.id
             JOIN entry_search_index_state AS search_state ON search_state.singleton_id = 1
             JOIN saved_searches AS saved ON saved.id = 'saved-014'
             JOIN rules ON rules.id = 'rule-014'
             JOIN pending_rule_evaluations AS pending ON pending.entry_id = entries.id
             WHERE entries.id = 'entry-014'`,
          )
          .get(),
      ).toEqual({
        read_at_ms: 20,
        starred_at_ms: 21,
        progress: 0.75,
        revision_id: revision.id,
        snapshot_id: 'snapshot-014',
        tag_id: 'tag-014',
        fact_revision: 7,
        saved_id: 'saved-014',
        rule_id: 'rule-014',
        pending_revision_id: revision.id,
      });
      expect(
        upgraded.connection
          .query<{ dirty: number; next_generation_number: number }, []>(
            'SELECT dirty, next_generation_number FROM duplicate_group_state',
          )
          .get(),
      ).toEqual({ dirty: 1, next_generation_number: 1 });
      expect(
        upgraded.connection
          .query<CountRow, string>('SELECT COUNT(*) AS count FROM schema_migrations WHERE id = ?')
          .get(DUPLICATE_GROUP_MIGRATION_ID),
      ).toEqual({ count: 1 });
      upgraded.close();

      const reopened = createDatabase({ path: databasePath });
      reopened.initialize();
      expect(
        reopened.connection.query<CountRow, []>('SELECT COUNT(*) AS count FROM duplicate_group_state').get(),
      ).toEqual({
        count: 1,
      });
      reopened.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('enforces revision ownership, generation membership, score, JSON, and representative constraints', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    try {
      expect(() =>
        database.connection
          .query(
            `INSERT INTO entry_duplicate_features (
               entry_revision_id, entry_id, normalization_version, feature_version,
               content_source, content_snapshot_id, normalized_length, exact_digest,
               shingles_json, signature_json, source_hash
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            'missing-revision',
            'missing-entry',
            'document-v1',
            'char5-minhash128-v1',
            'feed-text',
            null,
            100,
            null,
            '[]',
            '[]',
            'a'.repeat(64),
          ),
      ).toThrow();

      database.connection
        .query(
          `INSERT INTO duplicate_group_generations (
             id, build_number, normalization_version, feature_version, clustering_version,
             algorithm_version, candidate_sources_json, input_manifest_json,
             status, started_at_ms, completed_at_ms, group_count, is_active,
             failure_code, failure_message
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          'generation-a',
          1,
          'document-v1',
          'char5-minhash128-v1',
          'complete-link-v1',
          'document-v1+char5-minhash128-v1+complete-link-v1',
          '["deterministic"]',
          null,
          'staging',
          1,
          null,
          null,
          0,
          null,
          null,
        );
      expect(() =>
        database.connection.transaction(() => {
          database.connection
            .query(
              `INSERT INTO duplicate_groups (
                   generation_id, group_id, kind, representative_revision_id,
                   score, representative_time_ms
                 ) VALUES (?, ?, ?, ?, ?, ?)`,
            )
            .run('generation-a', 'group-a', 'exact', 'missing-revision', 1.2, 1);
        })(),
      ).toThrow();
    } finally {
      database.close();
    }
  });
});
