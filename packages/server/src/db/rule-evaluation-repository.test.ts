import { resolve } from 'node:path';

import { describe, expect, test } from 'bun:test';

import type { Database } from 'bun:sqlite';
import type { CanonicalEntryQueryV1 } from '@agent-collab/contracts';
import { createAdvancedSearchEntryEvaluator } from '@agent-collab/server/advanced-search';

import { markAdvancedSearchDocumentsDirty } from '../advanced-search/generation-state';
import { createAdvancedSearchIndexBuilder } from '../advanced-search/index-builder';
import { getAdvancedSearchStatus } from '../advanced-search/query-repository';
import { createStoredEntryRevision, insertEntryRevision } from '../revision/materializer';
import { createDatabase } from './client';
import { createFolderRepository } from './folder-repository';
import { createRuleEvaluationRepository } from './rule-evaluation-repository';
import { createSavedSearchRuleRepository } from './saved-search-rule-repository';

const RESOURCE_ROOT = resolve(import.meta.dir, '../../resources/advanced-search');
const engineeringQuery: CanonicalEntryQueryV1 = {
  queryVersion: 1,
  text: null,
  filter: { type: 'tags-all', tagIds: ['tag-engineering'] },
  sort: { kind: 'created-at', direction: 'desc' },
  limit: 50,
};
const missingLexicalQuery: CanonicalEntryQueryV1 = {
  queryVersion: 1,
  text: { value: '不存在的关键词', retrieval: 'lexical' },
  filter: null,
  sort: { kind: 'relevance' },
  limit: 50,
};

describe('Rule evaluation repository', () => {
  test('previews without writes and applies first-match decisions with idempotent audit history', async () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    try {
      seedEvaluationFixture(database.connection);
      markAdvancedSearchDocumentsDirty(database.connection, ['entry-a', 'entry-b'], 'entry-created', 40);
      await createAdvancedSearchIndexBuilder({
        connection: database.connection,
        resourceRoot: RESOURCE_ROOT,
        now: () => 41,
      }).rebuild();

      const definitions = createSavedSearchRuleRepository(database.connection);
      definitions.createRule({
        id: 'rule-miss',
        name: '先检查未命中',
        priority: 1,
        enabled: true,
        decision: 'keep',
        query: missingLexicalQuery,
        nowMs: 42,
      });
      definitions.createRule({
        id: 'rule-engineering',
        name: '排除工程',
        priority: 2,
        enabled: true,
        decision: 'exclude',
        query: engineeringQuery,
        nowMs: 43,
      });
      const evaluator = createAdvancedSearchEntryEvaluator({
        connection: database.connection,
        resourceRoot: RESOURCE_ROOT,
        now: () => 44,
      });
      const repository = createRuleEvaluationRepository(database.connection, definitions);
      const generation = requireLexicalGeneration(database.connection);
      const countWrites = () => ({
        runs: countRows(database.connection, 'rule_evaluation_runs'),
        items: countRows(database.connection, 'rule_evaluation_items'),
        decisions: countRows(database.connection, 'entry_rule_decisions'),
      });

      const beforePreview = countWrites();
      const preview = repository.preview({
        target: { kind: 'all-entries' },
        nowMs: 45,
        getIndexGeneration: () => generation,
        evaluateEntry: evaluator.evaluate,
      });
      expect(countWrites()).toEqual(beforePreview);
      expect(preview).toMatchObject({
        candidateCount: 2,
        matchedCount: 1,
        excludeCount: 1,
        keepCount: 0,
        unmatchedCount: 1,
      });
      expect(preview.items.map((item) => [item.entryId, item.status])).toEqual([
        ['entry-b', 'unmatched'],
        ['entry-a', 'matched'],
      ]);
      expect(preview.items[1]).toMatchObject({
        decision: 'exclude',
        matchedRule: { ruleId: 'rule-engineering' },
        evaluatedRules: [
          { ruleId: 'rule-miss', matched: false },
          { ruleId: 'rule-engineering', matched: true },
        ],
      });

      let nextRun = 1;
      const apply = () =>
        repository.apply({
          target: { kind: 'all-entries' },
          trigger: 'history-replay',
          idempotencyKey: 'apply-all-1',
          createRunId: () => `run-${nextRun++}`,
          nowMs: 46,
          getIndexGeneration: () => generation,
          evaluateEntry: evaluator.evaluate,
        });
      const first = apply();
      expect(first.replayed).toBeFalse();
      expect(first.run).toMatchObject({ id: 'run-1', status: 'succeeded', matchedCount: 1 });
      expect(repository.getDecisionStatus('entry-a', generation)).toMatchObject({
        status: 'current',
        decision: { ruleId: 'rule-engineering', decision: 'exclude', runId: 'run-1' },
      });
      expect(repository.getDecisionStatus('entry-b', generation)).toMatchObject({
        status: 'unmatched',
        runId: 'run-1',
      });

      const replayed = apply();
      expect(replayed).toMatchObject({ replayed: true, run: { id: 'run-1' } });
      expect(countRows(database.connection, 'rule_evaluation_runs')).toBe(1);
      expect(repository.listRuns({ limit: 1 })).toMatchObject({
        runs: [{ id: 'run-1' }],
        nextCursor: null,
      });
      expect(repository.getRun('run-1')?.items).toHaveLength(2);

      const currentRule = definitions.getRule('rule-engineering');
      expect(currentRule).not.toBeNull();
      definitions.updateRule({
        ruleId: 'rule-engineering',
        expectedVersion: currentRule!.version,
        name: currentRule!.name,
        priority: currentRule!.priority,
        enabled: currentRule!.enabled,
        decision: 'keep',
        query: currentRule!.query,
        nowMs: 47,
      });
      expect(repository.getDecisionStatus('entry-a', generation).status).toBe('stale');
      expect(() => apply()).toThrow(
        expect.objectContaining({
          details: { conflictCode: 'RULE_RUN_IDEMPOTENCY_CONFLICT' },
        }),
      );
    } finally {
      database.close();
    }
  }, 60_000);

  test('tracks pending feed changes and persists explicit failed evaluation state', async () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    try {
      seedEvaluationFixture(database.connection);
      markAdvancedSearchDocumentsDirty(database.connection, ['entry-a', 'entry-b'], 'entry-created', 40);
      await createAdvancedSearchIndexBuilder({
        connection: database.connection,
        resourceRoot: RESOURCE_ROOT,
        now: () => 41,
      }).rebuild();
      const definitions = createSavedSearchRuleRepository(database.connection);
      definitions.createRule({
        id: 'rule-engineering',
        name: '保留工程',
        priority: 1,
        enabled: true,
        decision: 'keep',
        query: engineeringQuery,
        nowMs: 42,
      });
      const repository = createRuleEvaluationRepository(database.connection, definitions);
      const generation = requireLexicalGeneration(database.connection);
      const evaluator = createAdvancedSearchEntryEvaluator({
        connection: database.connection,
        resourceRoot: RESOURCE_ROOT,
        now: () => 45,
      });

      expect(
        repository.enqueue(
          {
            insertedEntryIds: ['entry-a'],
            revisedEntryIds: ['entry-a'],
            unchangedEntryIds: ['entry-b'],
          },
          43,
        ),
      ).toEqual({ enqueuedEntryIds: ['entry-a'] });
      expect(repository.pendingTarget()).toEqual({ kind: 'entry-ids', entryIds: ['entry-a'] });
      expect(repository.getDecisionStatus('entry-a', generation).status).toBe('pending');

      const failed = repository.apply({
        target: { kind: 'entry-ids', entryIds: ['entry-a'] },
        trigger: 'feed-change',
        idempotencyKey: 'feed-change-1',
        createRunId: () => 'failed-run',
        nowMs: 44,
        getIndexGeneration: () => generation,
        evaluateEntry: () => {
          throw Object.assign(new Error('Lexical evaluator failed'), { code: 'SEARCH_INDEX_CORRUPTED' });
        },
      });
      expect(failed).toMatchObject({
        replayed: false,
        run: {
          id: 'failed-run',
          status: 'failed',
          error: { code: 'SEARCH_INDEX_CORRUPTED', message: 'Lexical evaluator failed' },
        },
        items: [],
      });
      expect(repository.getDecisionStatus('entry-a', generation)).toEqual({
        status: 'failed',
        entryId: 'entry-a',
        runId: 'failed-run',
        code: 'SEARCH_INDEX_CORRUPTED',
        message: 'Lexical evaluator failed',
      });
      expect(repository.pendingTarget()).toBeNull();

      const replayed = repository.apply({
        target: { kind: 'entry-ids', entryIds: ['entry-a'] },
        trigger: 'manual-apply',
        idempotencyKey: 'feed-change-retry-1',
        retryOfRunId: 'failed-run',
        createRunId: () => 'retry-run',
        nowMs: 46,
        getIndexGeneration: () => generation,
        evaluateEntry: evaluator.evaluate,
      });
      expect(replayed.run).toMatchObject({
        id: 'retry-run',
        status: 'succeeded',
        retryOfRunId: 'failed-run',
      });
      expect(countRows(database.connection, 'pending_rule_evaluations')).toBe(0);
      expect(repository.getDecisionStatus('entry-a', generation)).toMatchObject({
        status: 'current',
        decision: { runId: 'retry-run', decision: 'keep' },
      });
    } finally {
      database.close();
    }
  }, 60_000);

  test('invalidates folder-scoped snapshots and decisions after hierarchy or feed membership changes', async () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    try {
      seedEvaluationFixture(database.connection);
      markAdvancedSearchDocumentsDirty(database.connection, ['entry-a', 'entry-b'], 'entry-created', 40);
      await createAdvancedSearchIndexBuilder({
        connection: database.connection,
        resourceRoot: RESOURCE_ROOT,
        now: () => 41,
      }).rebuild();

      const folders = createFolderRepository(database.connection);
      const source = folders.createFolder({ parentId: null, name: 'Source' }, 42);
      const nested = folders.createFolder({ parentId: source.id, name: 'Nested' }, 43);
      const target = folders.createFolder({ parentId: null, name: 'Target' }, 44);
      folders.moveFeedToFolder({ feedId: 'feed-1', folderId: nested.id });

      const definitions = createSavedSearchRuleRepository(database.connection);
      definitions.createRule({
        id: 'rule-source-folder',
        name: '保留来源文件夹',
        priority: 1,
        enabled: true,
        decision: 'keep',
        query: {
          queryVersion: 1,
          text: null,
          filter: {
            type: 'scope',
            scope: { kind: 'folder', folderId: source.id },
          },
          sort: { kind: 'created-at', direction: 'desc' },
          limit: 50,
        },
        nowMs: 45,
      });
      const evaluator = createAdvancedSearchEntryEvaluator({
        connection: database.connection,
        resourceRoot: RESOURCE_ROOT,
        now: () => 46,
      });
      const repository = createRuleEvaluationRepository(database.connection, definitions);
      const generation = requireLexicalGeneration(database.connection);
      const firstPreview = repository.preview({
        target: { kind: 'entry-ids', entryIds: ['entry-a'] },
        nowMs: 47,
        getIndexGeneration: () => generation,
        evaluateEntry: evaluator.evaluate,
      });
      expect(firstPreview).toMatchObject({ matchedCount: 1, unmatchedCount: 0 });

      const apply = (indexGeneration: string) =>
        repository.apply({
          target: { kind: 'entry-ids', entryIds: ['entry-a'] },
          trigger: 'manual-apply',
          idempotencyKey: 'folder-scope-apply',
          createRunId: () => 'folder-scope-run',
          nowMs: 48,
          getIndexGeneration: () => indexGeneration,
          evaluateEntry: evaluator.evaluate,
        });
      apply(generation);
      expect(repository.getDecisionStatus('entry-a', generation).status).toBe('current');

      folders.moveFolder({ folderId: nested.id, parentId: target.id });
      const afterHierarchyMove = requireLexicalGeneration(database.connection);
      expect(afterHierarchyMove).not.toBe(generation);
      expect(repository.getDecisionStatus('entry-a', afterHierarchyMove).status).toBe('stale');
      const movedPreview = repository.preview({
        target: { kind: 'entry-ids', entryIds: ['entry-a'] },
        nowMs: 49,
        getIndexGeneration: () => afterHierarchyMove,
        evaluateEntry: evaluator.evaluate,
      });
      expect(movedPreview).toMatchObject({ matchedCount: 0, unmatchedCount: 1 });
      expect(movedPreview.inputSnapshotHash).not.toBe(firstPreview.inputSnapshotHash);
      expect(() => apply(afterHierarchyMove)).toThrow(
        expect.objectContaining({
          details: { conflictCode: 'RULE_RUN_IDEMPOTENCY_CONFLICT' },
        }),
      );

      folders.moveFeedToFolder({ feedId: 'feed-1', folderId: source.id });
      const afterFeedMove = requireLexicalGeneration(database.connection);
      expect(afterFeedMove).not.toBe(afterHierarchyMove);
      const restoredPreview = repository.preview({
        target: { kind: 'entry-ids', entryIds: ['entry-a'] },
        nowMs: 50,
        getIndexGeneration: () => afterFeedMove,
        evaluateEntry: evaluator.evaluate,
      });
      expect(restoredPreview).toMatchObject({ matchedCount: 1, unmatchedCount: 0 });
      expect(restoredPreview.inputSnapshotHash).not.toBe(movedPreview.inputSnapshotHash);
    } finally {
      database.close();
    }
  }, 60_000);

  test('fails explicitly instead of omitting entries without a current revision', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    try {
      seedEvaluationFixture(database.connection);
      database.connection.query("UPDATE entry_revisions SET is_current = 0 WHERE entry_id = 'entry-b'").run();
      const definitions = createSavedSearchRuleRepository(database.connection);
      const repository = createRuleEvaluationRepository(database.connection, definitions);
      const options = {
        nowMs: 40,
        getIndexGeneration: () => 'generation-a',
        evaluateEntry: () => {
          throw new Error('The evaluator must not run for an incomplete candidate snapshot');
        },
      };

      expect(() => repository.preview({ target: { kind: 'all-entries' }, ...options })).toThrow(
        expect.objectContaining({
          code: 'SAVED_SEARCH_RULE_INTEGRITY_ERROR',
          message: 'Current revision is missing for Rule evaluation: entry-b',
        }),
      );
      expect(() => repository.preview({ target: { kind: 'entry-ids', entryIds: ['entry-b'] }, ...options })).toThrow(
        expect.objectContaining({
          code: 'SAVED_SEARCH_RULE_INTEGRITY_ERROR',
          message: 'Current revision is missing for Rule evaluation: entry-b',
        }),
      );
    } finally {
      database.close();
    }
  });
});

function seedEvaluationFixture(connection: Database): void {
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
      'feed-1',
      'https://example.com/feed.xml',
      null,
      '技术周刊',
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
  for (const [id, name] of [
    ['tag-engineering', '工程'],
    ['tag-life', '生活'],
  ] as const) {
    connection
      .query(
        'INSERT INTO tags (id, name, normalized_name, version, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(id, name, name, 1, 2, 2);
  }
  for (const entry of [
    {
      id: 'entry-a',
      title: '桥梁工程',
      contentText: '长江大桥维护',
      createdAtMs: 10,
      tagId: 'tag-engineering',
    },
    {
      id: 'entry-b',
      title: '周末阅读',
      contentText: '咖啡与散步',
      createdAtMs: 20,
      tagId: 'tag-life',
    },
  ] as const) {
    const sourceKey = `source-${entry.id}`;
    connection
      .query(
        `INSERT INTO entries (
           id, feed_id, source_key, url, title, author, summary,
           content_html, content_text, published_at_ms, updated_at_ms, created_at_ms
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.id,
        'feed-1',
        sourceKey,
        `https://example.com/${entry.id}`,
        entry.title,
        '作者',
        null,
        null,
        entry.contentText,
        entry.createdAtMs,
        entry.createdAtMs,
        entry.createdAtMs,
      );
    insertEntryRevision(
      connection,
      createStoredEntryRevision(
        {
          id: entry.id,
          feedId: 'feed-1',
          sourceKey,
          url: `https://example.com/${entry.id}`,
          title: entry.title,
          author: '作者',
          summary: null,
          contentHtml: null,
          contentText: entry.contentText,
          publishedAtMs: entry.createdAtMs,
          updatedAtMs: entry.createdAtMs,
          createdAtMs: entry.createdAtMs,
        },
        1,
        entry.createdAtMs,
        true,
      ),
    );
    connection
      .query(
        `INSERT INTO entry_reading_states (
           entry_id, read_at_ms, starred_at_ms, saved_for_later_at_ms, archived_at_ms
         ) VALUES (?, NULL, NULL, NULL, NULL)`,
      )
      .run(entry.id);
    connection
      .query('INSERT INTO entry_tag_assignments (entry_id, tag_id, assigned_at_ms) VALUES (?, ?, ?)')
      .run(entry.id, entry.tagId, entry.createdAtMs);
  }
}

function requireLexicalGeneration(connection: Database): string {
  const status = getAdvancedSearchStatus(connection);
  if (status.lexical.status !== 'ready') throw new Error('Expected a ready lexical generation');
  return status.indexGeneration;
}

function countRows(connection: Database, table: string): number {
  return connection.query<{ count: number }, []>(`SELECT COUNT(*) AS count FROM ${table}`).get()!.count;
}
