import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import {
  apiErrorResponseSchema,
  createFeedResponseSchema,
  deleteFeedResponseSchema,
  entriesResponseSchema,
  feedAlreadyExistsErrorResponseSchema,
  feedEntriesResponseSchema,
  feedListResponseSchema,
  feedResponseSchema,
  feedDeletePreviewResponseSchema,
  refreshFeedResponseSchema,
} from '@agent-collab/contracts';

import { createApp } from '../app';
import { createContentService } from '../content/service';
import { createDatabase, type AgentCollabDatabase } from '../db/client';
import { createContentRepository } from '../db/content-repository';
import { createFeedRepository } from '../db/feed-repository';
import { createFolderRepository } from '../db/folder-repository';
import { createReadingRepository } from '../db/reading-repository';
import { createReadingDataRepository } from '../db/reading-data-repository';
import { createRevisionRepository } from '../db/revision-repository';
import { createSearchRepository } from '../db/search-repository';
import { createFeedDiscoveryService } from '../feed/discovery-service';
import { createFeedService } from '../feed/service';
import { normalizeFeedUrl } from '../feed/fetcher';
import type { Logger } from '../lib/logger';
import type { MediaService } from '../media/service';
import { createOpmlService } from '../opml/service';
import { createReadingService } from '../reading/service';
import { createReadingDataService } from '../reading-data/service';
import { createRevisionService } from '../revision/service';
import { createSearchService } from '../search/service';
import type { App, ServerConfig } from '../types';

const noop = (): void => {};
const noopLogger: Logger = {
  debug: noop,
  info: noop,
  warn: noop,
  error: noop,
  child: () => noopLogger,
};
const config: ServerConfig = {
  host: '127.0.0.1',
  port: 0,
  environment: 'test',
  serviceName: '@agent-collab/server',
  serviceVersion: '0.1.0',
  databasePath: ':memory:',
  mediaCachePath: '/tmp/agent-collab-route-media-cache',
};
const mediaService: MediaService = {
  get: async () => {
    throw new Error('Media is not requested by feed route tests');
  },
  getCacheStatus: async () => ({ byteCount: 0, entryCount: 0, maxByteCount: 1_073_741_824 }),
  clearCache: async () => ({ byteCount: 0, entryCount: 0, maxByteCount: 1_073_741_824 }),
};

let database: AgentCollabDatabase;
let fixtureServer: Bun.Server<undefined>;
let app: App;
let feedUrl: string;

beforeEach(() => {
  database = createDatabase({ path: ':memory:' });
  database.initialize();
  fixtureServer = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: (request) => {
      const url = new URL(request.url);
      if (url.pathname === '/invalid') {
        return new Response('<html>not a feed</html>');
      }
      if (request.headers.get('if-none-match') === '"route-v1"') {
        return new Response(null, { status: 304 });
      }
      return new Response(
        `
        <rss version="2.0"><channel><title>Route Feed</title><description>Route fixture</description>
          <item><guid>route-entry</guid><title>Route Entry</title><description>Body</description></item>
        </channel></rss>
      `,
        { headers: { etag: '"route-v1"' } },
      );
    },
  });
  feedUrl = `http://${fixtureServer.hostname}:${fixtureServer.port}/feed`;
  const feedRepository = createFeedRepository(database.connection);
  const folderRepository = createFolderRepository(database.connection);
  const feedService = createFeedService({
    repository: feedRepository,
    addressPolicy: { assertAllowed: async () => {} },
  });
  app = createApp({
    config,
    logger: noopLogger,
    contentService: createContentService({ repository: createContentRepository(database.connection) }),
    feedDiscoveryService: createFeedDiscoveryService({ addressPolicy: { assertAllowed: async () => {} } }),
    feedService,
    folderRepository,
    mediaService,
    opmlService: createOpmlService({ feedRepository, folderRepository, feedService }),
    readingDataService: createReadingDataService({
      repository: createReadingDataRepository(database.connection, { normalizeFeedUrl }),
      normalizeFeedUrl,
    }),
    readingService: createReadingService({ repository: createReadingRepository(database.connection) }),
    revisionService: createRevisionService({
      repository: createRevisionRepository(database.connection),
    }),
    searchService: createSearchService({ repository: createSearchRepository(database.connection) }),
  });
});

afterEach(async () => {
  await fixtureServer.stop(true);
  database.close();
});

describe('/api/feeds', () => {
  test('creates, detects duplicates, lists, reads, paginates, and refreshes a subscription', async () => {
    const createResponse = await app.request('/api/feeds', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-request-id': 'create-feed-request' },
      body: JSON.stringify({ url: feedUrl }),
    });
    const created = createFeedResponseSchema.parse(await createResponse.json());
    expect(createResponse.status).toBe(201);
    expect(created.data.feed.entryCount).toBe(1);

    const duplicateResponse = await app.request('/api/feeds', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: feedUrl }),
    });
    const duplicate = feedAlreadyExistsErrorResponseSchema.parse(await duplicateResponse.json());
    expect(duplicateResponse.status).toBe(409);
    expect(duplicate.error.existingFeedId).toBe(created.data.feed.id);

    const list = feedListResponseSchema.parse(await (await app.request('/api/feeds')).json());
    expect(list.data.feeds).toHaveLength(1);
    const detail = feedResponseSchema.parse(await (await app.request(`/api/feeds/${created.data.feed.id}`)).json());
    expect(detail.data.feed.id).toBe(created.data.feed.id);
    const entries = feedEntriesResponseSchema.parse(
      await (await app.request(`/api/feeds/${created.data.feed.id}/entries?limit=1`)).json(),
    );
    expect(entries.data.entries).toHaveLength(1);

    const allEntries = entriesResponseSchema.parse(await (await app.request('/api/entries?limit=1')).json());
    expect(allEntries.data.entries).toEqual([expect.objectContaining({ feedId: created.data.feed.id })]);

    const refresh = refreshFeedResponseSchema.parse(
      await (await app.request(`/api/feeds/${created.data.feed.id}/refresh`, { method: 'POST' })).json(),
    );
    expect(refresh.data.status).toBe('not-modified');
    expect(refresh.data.feed.lastHttpStatus).toBe(304);
  });

  test('maps invalid requests, missing feeds, and parser failures to stable errors with request ids', async () => {
    const invalidRequest = await app.request('/api/feeds', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-request-id': 'invalid-request' },
      body: JSON.stringify({ url: 'file:///tmp/feed.xml' }),
    });
    expect(invalidRequest.status).toBe(400);
    expect(apiErrorResponseSchema.parse(await invalidRequest.json()).error).toMatchObject({
      code: 'INVALID_REQUEST',
      requestId: 'invalid-request',
    });

    const missing = await app.request('/api/feeds/missing');
    expect(missing.status).toBe(404);
    expect(apiErrorResponseSchema.parse(await missing.json()).error.code).toBe('FEED_NOT_FOUND');

    const invalidFeed = await app.request('/api/feeds', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: `http://${fixtureServer.hostname}:${fixtureServer.port}/invalid` }),
    });
    expect(invalidFeed.status).toBe(422);
    expect(apiErrorResponseSchema.parse(await invalidFeed.json()).error.code).toBe('FEED_FORMAT_UNSUPPORTED');

    const invalidEntries = await app.request('/api/entries?limit=101', {
      headers: { 'x-request-id': 'invalid-entries-request' },
    });
    expect(invalidEntries.status).toBe(400);
    expect(apiErrorResponseSchema.parse(await invalidEntries.json()).error).toMatchObject({
      code: 'INVALID_REQUEST',
      requestId: 'invalid-entries-request',
    });
  });

  test('previews, confirms, replays, and rejects stale Feed deletion through authenticated HTTP', async () => {
    const createResponse = await app.request('/api/feeds', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: feedUrl }),
    });
    const created = createFeedResponseSchema.parse(await createResponse.json());
    const feedId = created.data.feed.id;

    const previewResponse = await app.request(`/api/feeds/${feedId}/delete-preview`);
    expect(previewResponse.status).toBe(200);
    expect(feedDeletePreviewResponseSchema.parse(await previewResponse.json()).data).toMatchObject({
      feed: { id: feedId },
      entryCount: 1,
    });

    const staleResponse = await app.request(`/api/feeds/${feedId}`, {
      method: 'DELETE',
      headers: { 'content-type': 'application/json', 'x-request-id': 'stale-delete-request' },
      body: JSON.stringify({ confirmFeedId: feedId, expectedEntryCount: 0 }),
    });
    expect(staleResponse.status).toBe(409);
    expect(apiErrorResponseSchema.parse(await staleResponse.json()).error.code).toBe('FEED_DELETE_PREVIEW_STALE');

    const deletionRequest = {
      method: 'DELETE',
      headers: { 'content-type': 'application/json', 'x-request-id': 'delete-feed-request' },
      body: JSON.stringify({ confirmFeedId: feedId, expectedEntryCount: 1 }),
    };
    const deletedResponse = await app.request(`/api/feeds/${feedId}`, deletionRequest);
    expect(deletedResponse.status).toBe(200);
    const deleted = deleteFeedResponseSchema.parse(await deletedResponse.json());
    expect(deleted.data).toMatchObject({ feedId, deletedEntryCount: 1 });

    const replayResponse = await app.request(`/api/feeds/${feedId}`, deletionRequest);
    expect(replayResponse.status).toBe(200);
    expect(deleteFeedResponseSchema.parse(await replayResponse.json())).toEqual(deleted);

    const missingResponse = await app.request(`/api/feeds/${feedId}/delete-preview`);
    expect(missingResponse.status).toBe(404);
    expect(apiErrorResponseSchema.parse(await missingResponse.json()).error.code).toBe('FEED_NOT_FOUND');
  });

  test('rejects malformed global entry cursors while preserving valid cursor pagination', async () => {
    for (const source of ['first', 'second']) {
      const response = await app.request('/api/feeds', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url: `${feedUrl}?source=${source}` }),
      });
      expect(response.status).toBe(201);
    }

    const firstPageResponse = await app.request('/api/entries?limit=1');
    const firstPage = entriesResponseSchema.parse(await firstPageResponse.json());
    expect(firstPageResponse.status).toBe(200);
    expect(firstPage.data.nextCursor).not.toBeNull();

    const secondPageResponse = await app.request(
      `/api/entries?limit=1&cursor=${encodeURIComponent(firstPage.data.nextCursor ?? '')}`,
    );
    const secondPage = entriesResponseSchema.parse(await secondPageResponse.json());
    expect(secondPageResponse.status).toBe(200);
    expect(secondPage.data.entries).toHaveLength(1);
    expect(secondPage.data.entries[0]?.id).not.toBe(firstPage.data.entries[0]?.id);
    expect(secondPage.data.nextCursor).toBeNull();

    const malformedCursor = await app.request('/api/entries?cursor=not-a-cursor', {
      headers: { 'x-request-id': 'malformed-cursor-request' },
    });
    expect(malformedCursor.status).toBe(400);
    expect(apiErrorResponseSchema.parse(await malformedCursor.json()).error).toMatchObject({
      code: 'INVALID_REQUEST',
      requestId: 'malformed-cursor-request',
    });

    const invalidStructure = Buffer.from(JSON.stringify({ createdAtMs: 'invalid', id: 42 })).toString('base64url');
    const invalidStructureCursor = await app.request(`/api/entries?cursor=${invalidStructure}`, {
      headers: { 'x-request-id': 'invalid-cursor-structure-request' },
    });
    expect(invalidStructureCursor.status).toBe(400);
    expect(apiErrorResponseSchema.parse(await invalidStructureCursor.json()).error).toMatchObject({
      code: 'INVALID_REQUEST',
      requestId: 'invalid-cursor-structure-request',
    });
  });
});
