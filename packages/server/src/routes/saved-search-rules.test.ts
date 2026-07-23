import { resolve } from 'node:path';

import { describe, expect, test } from 'bun:test';
import type { Database } from 'bun:sqlite';
import { Hono } from 'hono';

import { createAdvancedSearchEntryEvaluator } from '@agent-collab/server/advanced-search';

import { createAdvancedSearchIndexBuilder } from '../advanced-search/index-builder';
import { markAdvancedSearchDocumentsDirty } from '../advanced-search/generation-state';
import { createAdvancedSearchRepository } from '../advanced-search/query-repository';
import { createAdvancedSearchService } from '../advanced-search/service';
import { createDatabase } from '../db/client';
import { createRuleEvaluationRepository } from '../db/rule-evaluation-repository';
import { createSavedSearchRuleRepository } from '../db/saved-search-rule-repository';
import { createStoredEntryRevision, insertEntryRevision } from '../revision/materializer';
import { createRuleEvaluationService } from '../rule/evaluation-service';
import { createRuleService } from '../rule/service';
import { createSavedSearchService } from '../saved-search/service';
import type { AppBindings } from '../types';
import { createRuleRoutes } from './rules';
import { createSavedSearchRoutes } from './saved-searches';

const RESOURCE_ROOT = resolve(import.meta.dir, '../../resources/advanced-search');
const engineeringQuery = {
  queryVersion: 1 as const,
  text: null,
  filter: { type: 'tags-all' as const, tagIds: ['tag-engineering'] },
  sort: { kind: 'created-at' as const, direction: 'desc' as const },
  limit: 50,
};

describe('Saved Search and Rule routes', () => {
  test('exposes strict CRUD, pure Saved Search execution and auditable Rule evaluation', async () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    try {
      seedRouteFixture(database.connection);
      markAdvancedSearchDocumentsDirty(database.connection, ['entry-a', 'entry-b'], 'entry-created', 40);
      const builder = createAdvancedSearchIndexBuilder({
        connection: database.connection,
        resourceRoot: RESOURCE_ROOT,
        now: () => 41,
      });
      await builder.rebuild();
      const advancedRepository = createAdvancedSearchRepository({
        connection: database.connection,
        resourceRoot: RESOURCE_ROOT,
        now: () => 42,
      });
      const advancedService = createAdvancedSearchService({
        repository: advancedRepository,
        builder,
      });
      const definitions = createSavedSearchRuleRepository(database.connection);
      const evaluationRepository = createRuleEvaluationRepository(database.connection, definitions);
      let nowMs = 50;
      const evaluationService = createRuleEvaluationService({
        repository: evaluationRepository,
        definitions,
        evaluator: createAdvancedSearchEntryEvaluator({
          connection: database.connection,
          resourceRoot: RESOURCE_ROOT,
          now: () => nowMs,
        }),
        advancedSearchService: advancedService,
        createRunId: () => 'run-a',
        now: () => nowMs++,
      });
      const savedSearchService = createSavedSearchService({
        repository: definitions,
        advancedSearchService: advancedService,
        createId: () => 'saved-a',
        now: () => nowMs++,
      });
      const ruleIds = ['rule-a', 'rule-conflict', 'rule-b'];
      const ruleService = createRuleService({
        repository: definitions,
        createId: () => ruleIds.shift()!,
        now: () => nowMs++,
      });
      const app = new Hono<AppBindings>();
      app.use('*', async (context, next) => {
        context.set('requestId', 'request-test');
        await next();
      });
      app.route('/api/saved-searches', createSavedSearchRoutes(savedSearchService));
      app.route('/api', createRuleRoutes(ruleService, evaluationService));

      for (const [path, method, body] of [
        ['/api/saved-searches', 'POST', { name: '不支持的搜索', query: { ...engineeringQuery, queryVersion: 2 } }],
        [
          '/api/rules',
          'POST',
          {
            name: '不支持的规则',
            priority: 1,
            enabled: true,
            decision: 'keep',
            query: { ...engineeringQuery, queryVersion: '1' },
          },
        ],
      ] as const) {
        expect(await jsonRequest(app, path, method, body)).toMatchObject({
          status: 400,
          body: {
            success: false,
            error: { code: 'ENTRY_QUERY_VERSION_UNSUPPORTED', requestId: 'request-test' },
          },
        });
      }

      const createdSaved = await jsonRequest(app, '/api/saved-searches', 'POST', {
        name: '工程',
        query: engineeringQuery,
      });
      expect(createdSaved.status).toBe(201);
      expect(createdSaved.body).toMatchObject({
        success: true,
        data: { savedSearch: { id: 'saved-a', version: 1 } },
      });
      const beforeSavedExecution = evaluationTableCounts(database.connection);
      const executed = await jsonRequest(app, '/api/saved-searches/saved-a/entries?limit=1', 'GET');
      expect(executed).toMatchObject({
        status: 200,
        body: {
          success: true,
          data: {
            savedSearchId: 'saved-a',
            savedSearchVersion: 1,
            hits: [{ entry: { entry: { id: 'entry-a' } } }],
          },
        },
      });
      expect(evaluationTableCounts(database.connection)).toEqual(beforeSavedExecution);

      const firstRule = await jsonRequest(app, '/api/rules', 'POST', {
        name: '排除工程',
        priority: 1,
        enabled: true,
        decision: 'exclude',
        query: engineeringQuery,
      });
      expect(firstRule.status).toBe(201);
      const priorityConflict = await jsonRequest(app, '/api/rules', 'POST', {
        name: '另一个规则',
        priority: 1,
        enabled: true,
        decision: 'keep',
        query: engineeringQuery,
      });
      expect(priorityConflict).toMatchObject({
        status: 409,
        body: { success: false, error: { code: 'RULE_PRIORITY_CONFLICT', requestId: 'request-test' } },
      });
      const secondRule = await jsonRequest(app, '/api/rules', 'POST', {
        name: '保留生活',
        priority: 2,
        enabled: false,
        decision: 'keep',
        query: {
          ...engineeringQuery,
          filter: { type: 'tags-all', tagIds: ['tag-life'] },
        },
      });
      expect(secondRule.status).toBe(201);
      const listed = await jsonRequest(app, '/api/rules', 'GET');
      expect(listed.body).toMatchObject({
        data: {
          rules: [{ id: 'rule-a' }, { id: 'rule-b' }],
          ruleSet: { version: 3 },
        },
      });

      const beforePreview = evaluationTableCounts(database.connection);
      const preview = await jsonRequest(app, '/api/rules/evaluations/preview', 'POST', {
        target: { kind: 'all-entries' },
        limit: 1,
      });
      expect(preview).toMatchObject({
        status: 200,
        body: {
          success: true,
          data: {
            candidateCount: 2,
            matchedCount: 1,
            excludeCount: 1,
            items: [{ entryId: 'entry-b', status: 'unmatched' }],
          },
        },
      });
      expect(preview.body.data.nextCursor).toBeString();
      expect(evaluationTableCounts(database.connection)).toEqual(beforePreview);
      const previewCursor = preview.body.data.nextCursor as string;
      const previewSecondPage = await jsonRequest(app, '/api/rules/evaluations/preview', 'POST', {
        target: { kind: 'all-entries' },
        limit: 1,
        cursor: previewCursor,
      });
      expect(previewSecondPage.body).toMatchObject({
        success: true,
        data: { items: [{ entryId: 'entry-a', status: 'matched' }], nextCursor: null },
      });
      const renamed = await jsonRequest(app, '/api/rules/rule-a', 'PATCH', {
        expectedVersion: 1,
        name: '排除工程内容',
        priority: 1,
        enabled: true,
        decision: 'exclude',
        query: engineeringQuery,
      });
      expect(renamed.body).toMatchObject({
        success: true,
        data: { rule: { id: 'rule-a', version: 2 }, ruleSet: { version: 3 } },
      });
      const stalePreview = await jsonRequest(app, '/api/rules/evaluations/preview', 'POST', {
        target: { kind: 'all-entries' },
        limit: 1,
        cursor: previewCursor,
      });
      expect(stalePreview).toMatchObject({
        status: 409,
        body: { success: false, error: { code: 'RULE_PREVIEW_STALE', requestId: 'request-test' } },
      });

      const applied = await jsonRequest(app, '/api/rules/evaluations', 'POST', {
        target: { kind: 'all-entries' },
        idempotencyKey: 'apply-all',
      });
      expect(applied).toMatchObject({
        status: 200,
        body: {
          success: true,
          data: {
            run: {
              id: 'run-a',
              trigger: 'history-replay',
              status: 'succeeded',
              candidateCount: 2,
              matchedCount: 1,
            },
          },
        },
      });
      const decision = await jsonRequest(app, '/api/entries/entry-a/rule-decision', 'GET');
      expect(decision.body).toMatchObject({
        success: true,
        data: {
          status: 'current',
          decision: { entryId: 'entry-a', ruleId: 'rule-a', decision: 'exclude', runId: 'run-a' },
        },
      });
      const detail = await jsonRequest(app, '/api/rules/evaluations/run-a', 'GET');
      expect(detail.body).toMatchObject({
        success: true,
        data: { run: { id: 'run-a' }, items: [{ entryId: 'entry-a' }, { entryId: 'entry-b' }] },
      });
      const history = await jsonRequest(app, '/api/rules/evaluations?limit=1', 'GET');
      expect(history.body).toMatchObject({
        success: true,
        data: { runs: [{ id: 'run-a' }], nextCursor: null },
      });
    } finally {
      database.close();
    }
  }, 60_000);
});

async function jsonRequest(
  app: Hono<AppBindings>,
  path: string,
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  body?: unknown,
): Promise<{ status: number; body: any }> {
  const response = await app.request(path, {
    method,
    ...(body === undefined
      ? {}
      : {
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
  });
  return { status: response.status, body: await response.json() };
}

function evaluationTableCounts(connection: Database): Record<string, number> {
  return Object.fromEntries(
    ['rule_evaluation_runs', 'rule_evaluation_items', 'entry_rule_decisions'].map((table) => [
      table,
      connection.query<{ count: number }, []>(`SELECT COUNT(*) AS count FROM ${table}`).get()!.count,
    ]),
  );
}

function seedRouteFixture(connection: Database): void {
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
    { id: 'entry-a', title: '工程实践', tagId: 'tag-engineering', createdAtMs: 10 },
    { id: 'entry-b', title: '生活记录', tagId: 'tag-life', createdAtMs: 20 },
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
        null,
        null,
        null,
        entry.title,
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
          author: null,
          summary: null,
          contentHtml: null,
          contentText: entry.title,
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
