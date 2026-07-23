import { describe, expect, test } from 'bun:test';

import type { CanonicalEntryQueryV1 } from '@agent-collab/contracts';

import { createStoredEntryRevision, insertEntryRevision } from '../revision/materializer';
import { createDatabase } from './client';
import { createRuleEvaluationRepository } from './rule-evaluation-repository';
import {
  assertSavedSearchRuleIntegrity,
  createSavedSearchRuleRepository,
  SavedSearchRuleRepositoryError,
} from './saved-search-rule-repository';

const filterQuery = {
  queryVersion: 1 as const,
  text: null,
  filter: { type: 'tags-all' as const, tagIds: ['tag-a'] },
  sort: { kind: 'created-at' as const, direction: 'desc' as const },
  limit: 50,
};

describe('Saved Search and Rule repository', () => {
  test('normalizes names, keeps exact updates idempotent and replaces Tag refs atomically', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    try {
      database.connection
        .query(
          'INSERT INTO tags (id, name, normalized_name, version, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run('tag-a', '标签 A', '标签 a', 1, 1, 1);
      const repository = createSavedSearchRuleRepository(database.connection);
      const created = repository.createSavedSearch({
        id: 'saved-a',
        name: '  Ａ  主题  ',
        query: filterQuery,
        nowMs: 10,
      });
      expect(created).toMatchObject({ name: 'A 主题', version: 1, updatedAtMs: 10 });
      expect(repository.listSavedSearches().map((item) => item.id)).toEqual(['saved-a']);
      expect(
        database.connection
          .query<{ tag_id: string }, []>('SELECT tag_id FROM saved_search_tag_refs')
          .all()
          .map((row) => row.tag_id),
      ).toEqual(['tag-a']);

      const unchanged = repository.updateSavedSearch({
        savedSearchId: 'saved-a',
        expectedVersion: 1,
        name: 'Ａ 主题',
        query: filterQuery,
        nowMs: 20,
      });
      expect(unchanged).toMatchObject({ version: 1, updatedAtMs: 10 });
      expect(() =>
        repository.createSavedSearch({
          id: 'saved-b',
          name: 'a 主题',
          query: filterQuery,
          nowMs: 20,
        }),
      ).toThrow(SavedSearchRuleRepositoryError);
      expect(() =>
        repository.updateSavedSearch({
          savedSearchId: 'saved-a',
          expectedVersion: 2,
          name: '其他',
          query: filterQuery,
          nowMs: 20,
        }),
      ).toThrow(
        expect.objectContaining({
          code: 'SAVED_SEARCH_VERSION_CONFLICT',
        }),
      );
    } finally {
      database.close();
    }
  });

  test('tracks semantic Rule-set versions, rejects unsupported retrieval and reorders atomically', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    try {
      database.connection
        .query(
          'INSERT INTO tags (id, name, normalized_name, version, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run('tag-a', '标签 A', '标签 a', 1, 1, 1);
      const repository = createSavedSearchRuleRepository(database.connection);
      const first = repository.createRule({
        id: 'rule-a',
        name: '保留 A',
        priority: 10,
        enabled: true,
        decision: 'keep',
        query: filterQuery,
        nowMs: 10,
      });
      const second = repository.createRule({
        id: 'rule-b',
        name: '排除 B',
        priority: 20,
        enabled: true,
        decision: 'exclude',
        query: filterQuery,
        nowMs: 11,
      });
      expect(first.ruleSet.version).toBe(2);
      expect(second.ruleSet.version).toBe(3);

      const renamed = repository.updateRule({
        ruleId: 'rule-a',
        expectedVersion: 1,
        name: '保留标签 A',
        priority: 10,
        enabled: true,
        decision: 'keep',
        query: filterQuery,
        nowMs: 12,
      });
      expect(renamed).toMatchObject({ rule: { version: 2 }, ruleSet: { version: 3 } });

      const reordered = repository.reorderRules({
        expectedRuleSetVersion: 3,
        ruleIds: ['rule-b', 'rule-a'],
        nowMs: 13,
      });
      expect(reordered.rules.map((rule) => [rule.id, rule.priority])).toEqual([
        ['rule-b', 1],
        ['rule-a', 2],
      ]);
      expect(reordered.ruleSet.version).toBe(4);
      expect(() =>
        repository.reorderRules({
          expectedRuleSetVersion: 4,
          ruleIds: ['rule-a'],
          nowMs: 14,
        }),
      ).toThrow(expect.objectContaining({ code: 'RULE_REORDER_CONFLICT' }));
      expect(() =>
        repository.createRule({
          id: 'rule-c',
          name: '语义规则',
          priority: 3,
          enabled: true,
          decision: 'keep',
          query: {
            queryVersion: 1,
            text: { value: 'AI', retrieval: 'semantic' },
            filter: null,
            sort: { kind: 'relevance' },
            limit: 50,
          },
          nowMs: 15,
        }),
      ).toThrow(expect.objectContaining({ code: 'INVALID_REQUEST' }));
    } finally {
      database.close();
    }
  });

  test('rejects corrupted definition, audit and pending identities during startup validation', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    try {
      seedIntegrityFixture(database.connection);
      const definitions = createSavedSearchRuleRepository(database.connection);
      definitions.createSavedSearch({ id: 'saved-a', name: '标签 A', query: filterQuery, nowMs: 10 });
      definitions.createRule({
        id: 'rule-a',
        name: '保留 A',
        priority: 1,
        enabled: true,
        decision: 'keep',
        query: filterQuery,
        nowMs: 11,
      });
      const evaluations = createRuleEvaluationRepository(database.connection, definitions);
      const evaluateEntry = ({ entryId, query }: { entryId: string; query: CanonicalEntryQueryV1 }) => ({
        entryId,
        query,
        matched: true,
        lexical: null,
        filterTrace: {
          type: 'tags-all' as const,
          matched: true,
          tagIds: ['tag-a'],
          matchedTagIds: ['tag-a'],
        },
        indexedSource: {
          baseRevisionId: requireCurrentRevisionId(database.connection, entryId),
          contentSnapshotId: null,
          contentKind: 'feed-text' as const,
          tagIds: ['tag-a'],
          indexGeneration: 'generation-a',
        },
      });
      evaluations.apply({
        target: { kind: 'entry-ids', entryIds: ['entry-a'] },
        trigger: 'manual-apply',
        idempotencyKey: 'apply-a',
        createRunId: () => 'run-a',
        nowMs: 12,
        getIndexGeneration: () => 'generation-a',
        evaluateEntry,
      });

      database.connection.query("UPDATE saved_searches SET normalized_name = 'wrong' WHERE id = 'saved-a'").run();
      expect(() => assertSavedSearchRuleIntegrity(database.connection)).toThrow(
        expect.objectContaining({ code: 'SAVED_SEARCH_RULE_INTEGRITY_ERROR' }),
      );
      database.connection.query("UPDATE saved_searches SET normalized_name = '标签 a' WHERE id = 'saved-a'").run();

      database.connection
        .query("UPDATE rule_evaluation_items SET evaluated_index_generation = 'generation-b' WHERE run_id = 'run-a'")
        .run();
      expect(() => assertSavedSearchRuleIntegrity(database.connection)).toThrow(
        expect.objectContaining({ code: 'SAVED_SEARCH_RULE_INTEGRITY_ERROR' }),
      );
      database.connection
        .query("UPDATE rule_evaluation_items SET evaluated_index_generation = 'generation-a' WHERE run_id = 'run-a'")
        .run();

      evaluations.enqueue({ insertedEntryIds: ['entry-a'], revisedEntryIds: [], unchangedEntryIds: [] }, 13);
      evaluations.apply({
        target: { kind: 'entry-ids', entryIds: ['entry-a'] },
        trigger: 'feed-change',
        idempotencyKey: 'feed-failure-a',
        createRunId: () => 'failed-run-a',
        nowMs: 14,
        getIndexGeneration: () => 'generation-a',
        evaluateEntry: () => {
          throw Object.assign(new Error('evaluation failed'), { code: 'SEARCH_INDEX_FAILED' });
        },
      });
      database.connection
        .query("UPDATE pending_rule_evaluations SET last_error_message = 'different' WHERE entry_id = 'entry-a'")
        .run();
      expect(() => assertSavedSearchRuleIntegrity(database.connection)).toThrow(
        expect.objectContaining({ code: 'SAVED_SEARCH_RULE_INTEGRITY_ERROR' }),
      );
    } finally {
      database.close();
    }
  });
});

function seedIntegrityFixture(connection: import('bun:sqlite').Database): void {
  connection
    .query(
      `INSERT INTO feeds (
         id, url, site_url, title, description, format, folder_id,
         last_checked_at_ms, last_successful_at_ms, etag, last_modified,
         last_http_status, consecutive_failure_count, last_error_code,
         last_error_message, last_error_at_ms, created_at_ms
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      'feed-a',
      'https://example.com/feed.xml',
      null,
      '测试订阅',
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
  connection
    .query(
      'INSERT INTO tags (id, name, normalized_name, version, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .run('tag-a', '标签 A', '标签 a', 1, 1, 1);
  const entry = {
    id: 'entry-a',
    feedId: 'feed-a',
    sourceKey: 'source-a',
    url: 'https://example.com/entry-a',
    title: '测试文章',
    author: null,
    summary: null,
    contentHtml: null,
    contentText: '正文',
    publishedAtMs: 2,
    updatedAtMs: 2,
    createdAtMs: 2,
  };
  connection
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
  insertEntryRevision(connection, createStoredEntryRevision(entry, 1, 2, true));
  connection
    .query(
      `INSERT INTO entry_reading_states (
         entry_id, read_at_ms, starred_at_ms, saved_for_later_at_ms, archived_at_ms
       ) VALUES (?, NULL, NULL, NULL, NULL)`,
    )
    .run(entry.id);
  connection
    .query('INSERT INTO entry_tag_assignments (entry_id, tag_id, assigned_at_ms) VALUES (?, ?, ?)')
    .run(entry.id, 'tag-a', 2);
}

function requireCurrentRevisionId(connection: import('bun:sqlite').Database, entryId: string): string {
  const row = connection
    .query<{ id: string }, string>('SELECT id FROM entry_revisions WHERE entry_id = ? AND is_current = 1')
    .get(entryId);
  if (row === null) throw new Error(`Missing current revision: ${entryId}`);
  return row.id;
}
