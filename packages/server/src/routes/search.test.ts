import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Hono } from 'hono';

import { apiErrorResponseSchema, searchEntriesResponseSchema, type Entry, type Feed } from '@agent-collab/contracts';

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
