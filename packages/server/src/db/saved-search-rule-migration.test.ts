import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, test } from 'bun:test';

import { createStoredEntryRevision, insertEntryRevision } from '../revision/materializer';
import { buildEntrySearchDocument } from '../search/document';
import { insertEntrySearchDocument } from '../search/materializer';
import { createDatabase } from './client';
import {
  ADVANCED_SEARCH_MIGRATION_ID,
  SAVED_SEARCH_RULE_MIGRATION_ID,
  SCHEMA_MIGRATIONS,
  SCHEMA_MIGRATIONS_TABLE_SQL,
} from './schema';

type CountRow = { count: number };
type NameRow = { name: string };

describe('014 saved search and rule migration', () => {
  test('upgrades a real 013 file and remains idempotent after reopen', () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-saved-search-rule-upgrade-test-'));
    const databasePath = join(directory, 'control-plane.sqlite');

    try {
      const before = createDatabase({ path: databasePath });
      before.connection.run(SCHEMA_MIGRATIONS_TABLE_SQL);
      const record = before.connection.query('INSERT INTO schema_migrations (id, applied_at_ms) VALUES (?, ?)');
      for (const [index, migration] of SCHEMA_MIGRATIONS.entries()) {
        if (migration.id === SAVED_SEARCH_RULE_MIGRATION_ID) break;
        for (const statement of migration.statements) before.connection.run(statement);
        record.run(migration.id, index + 1);
      }
      expect(
        before.connection
          .query<CountRow, string>('SELECT COUNT(*) AS count FROM schema_migrations WHERE id = ?')
          .get(ADVANCED_SEARCH_MIGRATION_ID),
      ).toEqual({ count: 1 });
      before.connection
        .query(
          `INSERT INTO feeds (
             id, url, site_url, title, description, format, folder_id,
             last_checked_at_ms, last_successful_at_ms, etag, last_modified,
             last_http_status, consecutive_failure_count, last_error_code,
             last_error_message, last_error_at_ms, created_at_ms
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          'feed-013',
          'https://example.com/feed.xml',
          null,
          '013 订阅',
          null,
          'rss',
          null,
          10,
          10,
          'etag-013',
          null,
          200,
          0,
          null,
          null,
          null,
          10,
        );
      const entry = {
        id: 'entry-013',
        feedId: 'feed-013',
        sourceKey: 'source-013',
        url: 'https://example.com/entry',
        title: '013 文章',
        author: '作者',
        summary: '摘要',
        contentHtml: '<p>Feed 正文</p>',
        contentText: 'Feed 正文',
        publishedAtMs: 11,
        updatedAtMs: 12,
        createdAtMs: 13,
      };
      before.connection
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
      before.connection
        .query(
          `INSERT INTO entry_reading_states (
             entry_id, read_at_ms, starred_at_ms, saved_for_later_at_ms, archived_at_ms
           ) VALUES (?, ?, ?, ?, ?)`,
        )
        .run(entry.id, 20, 21, 22, null);
      before.connection
        .query('INSERT INTO entry_reading_positions (entry_id, progress, updated_at_ms) VALUES (?, ?, ?)')
        .run(entry.id, 0.75, 23);
      before.connection
        .query(
          `INSERT INTO reading_scope_positions (
             scope_key, scope_kind, scope_ref_id, anchor_entry_id, updated_at_ms
           ) VALUES (?, ?, ?, ?, ?)`,
        )
        .run('["inbox"]', 'inbox', null, entry.id, 24);
      insertEntrySearchDocument(before.connection, buildEntrySearchDocument(entry, '013 订阅'));
      const revision = createStoredEntryRevision(entry, 1, 13, true);
      insertEntryRevision(before.connection, revision);
      before.connection
        .query(
          `INSERT INTO entry_content_snapshots (
             id, entry_id, base_revision_id, extractor_version, source_url, final_url,
             title, byline, excerpt, content_html, content_text, content_hash, extracted_at_ms
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          'snapshot-013',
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
      before.connection
        .query(
          `INSERT INTO entry_content_extraction_states (
             base_revision_id, entry_id, status, last_extractor_version, last_attempted_at_ms,
             last_http_status, last_error_code, last_error_message, latest_snapshot_id
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(revision.id, entry.id, 'succeeded', 'readability-v1', 25, 200, null, null, 'snapshot-013');
      before.connection
        .query(
          'INSERT INTO tags (id, name, normalized_name, version, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run('tag-013', '工程', '工程', 1, 26, 26);
      before.connection
        .query('INSERT INTO entry_tag_assignments (entry_id, tag_id, assigned_at_ms) VALUES (?, ?, ?)')
        .run(entry.id, 'tag-013', 26);
      before.connection
        .query('INSERT INTO feed_default_tags (feed_id, tag_id, created_at_ms) VALUES (?, ?, ?)')
        .run(entry.feedId, 'tag-013', 26);
      before.connection
        .query(
          `UPDATE entry_search_index_state
           SET fact_revision = 7, document_revision = 8, next_build_number = 3, updated_at_ms = 27
           WHERE singleton_id = 1`,
        )
        .run();
      before.connection
        .query(
          `INSERT INTO entry_search_dirty_entries (
             entry_id, target_document_revision, reason, queued_at_ms
           ) VALUES (?, ?, ?, ?)`,
        )
        .run(entry.id, 8, 'entry-created', 27);
      before.close();

      const upgraded = createDatabase({ path: databasePath });
      upgraded.initialize();
      upgraded.initialize();
      expect(
        upgraded.connection
          .query<NameRow, []>(
            `SELECT name FROM sqlite_schema
             WHERE type = 'table'
               AND name IN (
                 'saved_searches',
                 'rules',
                 'rule_set_state',
                 'saved_search_tag_refs',
                 'rule_tag_refs',
                 'rule_evaluation_runs',
                 'rule_evaluation_items',
                 'entry_rule_decisions',
                 'pending_rule_evaluations'
               )
             ORDER BY name`,
          )
          .all()
          .map((row) => row.name),
      ).toEqual([
        'entry_rule_decisions',
        'pending_rule_evaluations',
        'rule_evaluation_items',
        'rule_evaluation_runs',
        'rule_set_state',
        'rule_tag_refs',
        'rules',
        'saved_search_tag_refs',
        'saved_searches',
      ]);
      expect(
        upgraded.connection
          .query<{ singleton_id: number; version: number }, []>('SELECT singleton_id, version FROM rule_set_state')
          .get(),
      ).toEqual({ singleton_id: 1, version: 1 });
      expect(
        upgraded.connection
          .query<
            {
              read_at_ms: number;
              starred_at_ms: number;
              saved_for_later_at_ms: number;
              progress: number;
              anchor_entry_id: string;
              revision_id: string;
              snapshot_id: string;
              tag_id: string;
              default_tag_id: string;
              fact_revision: number;
              document_revision: number;
              next_build_number: number;
              dirty_revision: number;
            },
            []
          >(
            `SELECT
               reading.read_at_ms,
               reading.starred_at_ms,
               reading.saved_for_later_at_ms,
               positions.progress,
               scopes.anchor_entry_id,
               revisions.id AS revision_id,
               snapshots.id AS snapshot_id,
               assignments.tag_id,
               defaults.tag_id AS default_tag_id,
               search_state.fact_revision,
               search_state.document_revision,
               search_state.next_build_number,
               dirty.target_document_revision AS dirty_revision
             FROM entries
             JOIN entry_reading_states AS reading ON reading.entry_id = entries.id
             JOIN entry_reading_positions AS positions ON positions.entry_id = entries.id
             JOIN reading_scope_positions AS scopes ON scopes.anchor_entry_id = entries.id
             JOIN entry_revisions AS revisions
               ON revisions.entry_id = entries.id AND revisions.is_current = 1
             JOIN entry_content_snapshots AS snapshots ON snapshots.base_revision_id = revisions.id
             JOIN entry_content_extraction_states AS extraction
               ON extraction.base_revision_id = revisions.id
             JOIN entry_tag_assignments AS assignments ON assignments.entry_id = entries.id
             JOIN feed_default_tags AS defaults ON defaults.feed_id = entries.feed_id
             JOIN entry_search_index_state AS search_state ON search_state.singleton_id = 1
             JOIN entry_search_dirty_entries AS dirty ON dirty.entry_id = entries.id
             WHERE entries.id = 'entry-013'`,
          )
          .get(),
      ).toEqual({
        read_at_ms: 20,
        starred_at_ms: 21,
        saved_for_later_at_ms: 22,
        progress: 0.75,
        anchor_entry_id: 'entry-013',
        revision_id: revision.id,
        snapshot_id: 'snapshot-013',
        tag_id: 'tag-013',
        default_tag_id: 'tag-013',
        fact_revision: 7,
        document_revision: 8,
        next_build_number: 3,
        dirty_revision: 8,
      });
      expect(
        upgraded.connection
          .query<CountRow, string>('SELECT COUNT(*) AS count FROM schema_migrations WHERE id = ?')
          .get(SAVED_SEARCH_RULE_MIGRATION_ID),
      ).toEqual({ count: 1 });
      upgraded.close();

      const reopened = createDatabase({ path: databasePath });
      reopened.initialize();
      expect(reopened.connection.query<CountRow, []>('SELECT COUNT(*) AS count FROM rule_set_state').get()).toEqual({
        count: 1,
      });
      expect(
        reopened.connection
          .query<{ revision_id: string; snapshot_id: string; tag_id: string; fact_revision: number }, []>(
            `SELECT
               revisions.id AS revision_id,
               snapshots.id AS snapshot_id,
               assignments.tag_id,
               state.fact_revision
             FROM entry_revisions AS revisions
             JOIN entry_content_snapshots AS snapshots ON snapshots.base_revision_id = revisions.id
             JOIN entry_tag_assignments AS assignments ON assignments.entry_id = revisions.entry_id
             JOIN entry_search_index_state AS state ON state.singleton_id = 1
             WHERE revisions.entry_id = 'entry-013' AND revisions.is_current = 1`,
          )
          .get(),
      ).toEqual({
        revision_id: revision.id,
        snapshot_id: 'snapshot-013',
        tag_id: 'tag-013',
        fact_revision: 7,
      });
      reopened.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('enforces names, priorities, references and run invariants', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    try {
      const filterQuery = JSON.stringify({
        queryVersion: 1,
        text: null,
        filter: { type: 'tags-all', tagIds: ['tag-a'] },
        sort: { kind: 'created-at', direction: 'desc' },
        limit: 50,
      });
      database.connection
        .query(
          'INSERT INTO saved_searches (id, name, normalized_name, version, query_version, query_json, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run('saved-a', 'A', 'a', 1, 1, filterQuery, 1, 1);
      expect(() =>
        database.connection
          .query(
            'INSERT INTO saved_searches (id, name, normalized_name, version, query_version, query_json, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          )
          .run('saved-b', 'Ａ', 'a', 1, 1, filterQuery, 1, 1),
      ).toThrow();
      database.connection
        .query(
          'INSERT INTO rules (id, name, normalized_name, version, priority, enabled, decision, query_version, query_json, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        )
        .run('rule-a', 'A', 'a', 1, 1, 1, 'keep', 1, filterQuery, 1, 1);
      expect(() =>
        database.connection
          .query(
            'INSERT INTO rules (id, name, normalized_name, version, priority, enabled, decision, query_version, query_json, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          )
          .run('rule-b', 'B', 'b', 1, 1, 1, 'exclude', 1, filterQuery, 1, 1),
      ).toThrow();
      expect(() =>
        database.connection
          .query(
            `INSERT INTO rule_evaluation_runs (
               id, trigger, target_json, idempotency_key, input_hash, retry_of_run_id,
               rule_set_version, index_generation, query_versions_json, status,
               candidate_count, matched_count, keep_count, exclude_count, unmatched_count,
               error_code, error_message, started_at_ms, completed_at_ms
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            'run-a',
            'manual-apply',
            '{"kind":"entry-ids","entryIds":["entry-a"]}',
            'key-a',
            'a'.repeat(64),
            null,
            1,
            'generation-a',
            '[1]',
            'failed',
            1,
            0,
            0,
            0,
            1,
            null,
            null,
            1,
            1,
          ),
      ).toThrow();
    } finally {
      database.close();
    }
  });
});
