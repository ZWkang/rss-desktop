import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Hono } from 'hono';
import { resolve } from 'node:path';

import {
  advancedSearchRebuildResponseSchema,
  advancedSearchResponseSchema,
  advancedSearchStatusResponseSchema,
  apiErrorResponseSchema,
  searchEntriesResponseSchema,
  type Entry,
  type Feed,
} from '@agent-collab/contracts';

import { createAdvancedSearchIndexBuilder } from '../advanced-search/index-builder';
import { markAdvancedSearchDocumentsDirty } from '../advanced-search/generation-state';
import { createAdvancedSearchRepository } from '../advanced-search/query-repository';
import { createAdvancedSearchService } from '../advanced-search/service';
import { createDatabase, type AgentCollabDatabase } from '../db/client';
import { createFeedRepository } from '../db/feed-repository';
import { createReadingRepository } from '../db/reading-repository';
import { createSearchRepository } from '../db/search-repository';
import type { Logger } from '../lib/logger';
import { createErrorHandler } from '../middleware/error-handler';
import { requestContext } from '../middleware/request-context';
import { createSearchService } from '../search/service';
import type { AppBindings } from '../types';
import { createSearchRoutes } from './search';

const noop = (): void => {};
const logger: Logger = { debug: noop, info: noop, warn: noop, error: noop, child: () => logger };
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
  title: 'ＣＯＭＭＯＮ Article',
  author: null,
  summary: null,
  contentHtml: null,
  contentText: null,
  publishedAtMs: null,
  updatedAtMs: null,
  createdAtMs: 2,
};

let database: AgentCollabDatabase;
let app: Hono<AppBindings>;

beforeEach(() => {
  database = createDatabase({ path: ':memory:' });
  database.initialize();
  createFeedRepository(database.connection).createFeed(feed, [entry], {
    validators: { etag: null, lastModified: null },
  });
  createReadingRepository(database.connection).setReadState(entry.id, 'archive', 3);
  app = new Hono<AppBindings>();
  app.use('*', requestContext);
  app.onError(createErrorHandler(logger));
  app.route(
    '/api/reading/search',
    createSearchRoutes(createSearchService({ repository: createSearchRepository(database.connection) })),
  );
});

afterEach(() => database.close());

describe('GET /api/reading/search', () => {
  test('returns archived local results and never fetches network content', async () => {
    const originalFetch = globalThis.fetch;
    let networkRequestCount = 0;
    globalThis.fetch = (() => {
      networkRequestCount += 1;
      throw new Error('Search must not request network content');
    }) as unknown as typeof fetch;
    try {
      const response = await app.request('/api/reading/search?query=common&limit=10');
      const page = searchEntriesResponseSchema.parse(await response.json());
      expect(response.status).toBe(200);
      expect(page.data.entries.map((item) => [item.entry.id, item.state.isArchived])).toEqual([['entry-1', true]]);
      expect(networkRequestCount).toBe(0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test('preserves GET while exposing real POST, status, and explicit rebuild endpoints', async () => {
    markAdvancedSearchDocumentsDirty(database.connection, [entry.id], 'entry-created', 4);
    const resourceRoot = resolve(import.meta.dir, '../../resources/advanced-search');
    const builder = createAdvancedSearchIndexBuilder({
      connection: database.connection,
      resourceRoot,
      now: () => 5,
    });
    const advancedRepository = createAdvancedSearchRepository({
      connection: database.connection,
      resourceRoot,
    });
    const advancedService = createAdvancedSearchService({
      repository: advancedRepository,
      builder,
    });
    const advancedApp = new Hono<AppBindings>();
    advancedApp.use('*', requestContext);
    advancedApp.onError(createErrorHandler(logger));
    advancedApp.route(
      '/api/reading/search',
      createSearchRoutes(
        createSearchService({ repository: createSearchRepository(database.connection) }),
        advancedService,
      ),
    );

    const building = await advancedApp.request('/api/reading/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-request-id': 'building-search' },
      body: JSON.stringify({
        queryVersion: 1,
        text: { value: 'common', retrieval: 'lexical' },
        filter: null,
        sort: { kind: 'relevance' },
        limit: 10,
      }),
    });
    expect(building.status).toBe(503);
    expect(apiErrorResponseSchema.parse(await building.json()).error).toMatchObject({
      code: 'SEARCH_INDEX_BUILDING',
      requestId: 'building-search',
    });

    const rebuilt = await advancedApp.request('/api/reading/search/rebuild', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    expect(rebuilt.status).toBe(200);
    expect(advancedSearchRebuildResponseSchema.parse(await rebuilt.json()).data.hybrid.status).toBe('ready');

    const status = await advancedApp.request('/api/reading/search/status');
    expect(advancedSearchStatusResponseSchema.parse(await status.json()).data).toMatchObject({
      dirtyEntryCount: 0,
      lexical: { status: 'ready' },
      semantic: { status: 'ready' },
      hybrid: { status: 'ready' },
    });

    const response = await advancedApp.request('/api/reading/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        queryVersion: 1,
        text: { value: 'common', retrieval: 'lexical' },
        filter: null,
        sort: { kind: 'relevance' },
        limit: 10,
      }),
    });
    const result = advancedSearchResponseSchema.parse(await response.json());
    expect(response.status).toBe(200);
    expect(result.data.hits.map((hit) => hit.entry.entry.id)).toEqual([entry.id]);

    const legacy = await advancedApp.request('/api/reading/search?query=common&limit=10');
    expect(legacy.status).toBe(200);
    expect(searchEntriesResponseSchema.parse(await legacy.json()).data.entries).toHaveLength(1);

    const unavailableApp = new Hono<AppBindings>();
    unavailableApp.use('*', requestContext);
    unavailableApp.onError(createErrorHandler(logger));
    const missingResourceRoot = resolve(import.meta.dir, 'missing-search-resources');
    unavailableApp.route(
      '/api/reading/search',
      createSearchRoutes(
        createSearchService({ repository: createSearchRepository(database.connection) }),
        createAdvancedSearchService({
          repository: createAdvancedSearchRepository({
            connection: database.connection,
            resourceRoot: missingResourceRoot,
          }),
          builder: createAdvancedSearchIndexBuilder({
            connection: database.connection,
            resourceRoot: missingResourceRoot,
          }),
        }),
      ),
    );
    const unavailable = await unavailableApp.request('/api/reading/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-request-id': 'unavailable-search' },
      body: JSON.stringify({
        queryVersion: 1,
        text: { value: 'common', retrieval: 'lexical' },
        filter: null,
        sort: { kind: 'relevance' },
        limit: 10,
      }),
    });
    expect(unavailable.status).toBe(503);
    expect(apiErrorResponseSchema.parse(await unavailable.json()).error).toMatchObject({
      code: 'SEARCH_LEXICAL_UNAVAILABLE',
      requestId: 'unavailable-search',
    });
  }, 60_000);

  test('distinguishes unsupported query versions from other strict contract failures', async () => {
    const resourceRoot = resolve(import.meta.dir, '../../resources/advanced-search');
    const advancedApp = new Hono<AppBindings>();
    advancedApp.use('*', requestContext);
    advancedApp.onError(createErrorHandler(logger));
    advancedApp.route(
      '/api/reading/search',
      createSearchRoutes(
        createSearchService({ repository: createSearchRepository(database.connection) }),
        createAdvancedSearchService({
          repository: createAdvancedSearchRepository({
            connection: database.connection,
            resourceRoot,
          }),
          builder: createAdvancedSearchIndexBuilder({
            connection: database.connection,
            resourceRoot,
          }),
        }),
      ),
    );
    const validQuery = {
      queryVersion: 1,
      text: { value: 'common', retrieval: 'lexical' },
      filter: null,
      sort: { kind: 'relevance' },
      limit: 10,
    };

    for (const [requestId, queryVersion] of [
      ['unsupported-number-version', 2],
      ['unsupported-string-version', '1'],
      ['unsupported-null-version', null],
    ] as const) {
      const unsupported = await advancedApp.request('/api/reading/search', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-request-id': requestId },
        body: JSON.stringify({ ...validQuery, queryVersion }),
      });
      expect(unsupported.status).toBe(400);
      expect(apiErrorResponseSchema.parse(await unsupported.json()).error).toMatchObject({
        code: 'ENTRY_QUERY_VERSION_UNSUPPORTED',
        requestId,
      });
    }

    for (const [requestId, body] of [
      ['missing-version', { ...validQuery, queryVersion: undefined }],
      ['invalid-version-one', { ...validQuery, limit: 0 }],
      ['unknown-field-version-one', { ...validQuery, extra: true }],
    ] as const) {
      const response = await advancedApp.request('/api/reading/search', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-request-id': requestId },
        body: JSON.stringify(body),
      });
      expect(response.status).toBe(400);
      expect(apiErrorResponseSchema.parse(await response.json()).error).toMatchObject({
        code: 'INVALID_REQUEST',
        requestId,
      });
    }
  });

  test('rejects blank queries and bad cursors with request-scoped errors', async () => {
    for (const path of ['/api/reading/search?query=%20%20', '/api/reading/search?query=common&cursor=bad']) {
      const response = await app.request(path, { headers: { 'x-request-id': 'bad-search' } });
      expect(response.status).toBe(400);
      expect(apiErrorResponseSchema.parse(await response.json()).error).toMatchObject({
        code: 'INVALID_REQUEST',
        requestId: 'bad-search',
      });
    }
  });

  test('does not turn a missing projection into an empty success page', async () => {
    database.connection.query('DELETE FROM entry_search_documents WHERE entry_id = ?').run(entry.id);
    const response = await app.request('/api/reading/search?query=common', {
      headers: { 'x-request-id': 'broken-search' },
    });
    expect(response.status).toBe(500);
    expect(apiErrorResponseSchema.parse(await response.json()).error).toMatchObject({
      code: 'INTERNAL_SERVER_ERROR',
      requestId: 'broken-search',
    });
  });

  test('does not search through a corrupted projection', async () => {
    database.connection
      .query('UPDATE entry_search_documents SET title_text = ? WHERE entry_id = ?')
      .run('tampered projection', entry.id);
    const response = await app.request('/api/reading/search?query=tampered', {
      headers: { 'x-request-id': 'corrupt-search' },
    });
    expect(response.status).toBe(500);
    expect(apiErrorResponseSchema.parse(await response.json()).error).toMatchObject({
      code: 'INTERNAL_SERVER_ERROR',
      requestId: 'corrupt-search',
    });
  });
});
