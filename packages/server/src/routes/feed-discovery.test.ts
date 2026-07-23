import { apiErrorResponseSchema, feedDiscoveryResponseSchema } from '@agent-collab/contracts';
import { describe, expect, test } from 'bun:test';

import { createApp } from '../app';
import type { FolderRepository } from '../db/folder-repository';
import { FeedDiscoveryServiceError, type FeedDiscoveryService } from '../feed/discovery-service';
import { FeedFetchError } from '../feed/fetcher';
import type { FeedService } from '../feed/service';
import type { ContentService } from '../content/service';
import type { Logger } from '../lib/logger';
import type { MediaService } from '../media/service';
import type { OpmlService } from '../opml/service';
import type { ReadingService } from '../reading/service';
import type { ReadingDataService } from '../reading-data/service';
import type { RevisionService } from '../revision/service';
import type { SearchService } from '../search/service';
import type { ServerConfig } from '../types';

describe('POST /api/feed-discovery', () => {
  test('returns typed candidates with request context', async () => {
    const service: FeedDiscoveryService = {
      discover: async (request) => ({
        candidates: [{ url: request.url, title: 'Discovered Feed', format: 'rss' }],
      }),
    };
    const response = await createDiscoveryApp(service).request('/api/feed-discovery', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-request-id': 'discover-request' },
      body: JSON.stringify({ url: 'https://example.com/feed.xml' }),
    });
    const parsed = feedDiscoveryResponseSchema.parse(await response.json());

    expect(response.status).toBe(200);
    expect(response.headers.get('x-request-id')).toBe('discover-request');
    expect(parsed.data.candidates).toEqual([
      { url: 'https://example.com/feed.xml', title: 'Discovered Feed', format: 'rss' },
    ]);
  });

  test('rejects malformed JSON and invalid URLs before calling the service', async () => {
    let discoverCallCount = 0;
    const app = createDiscoveryApp({
      discover: async () => {
        discoverCallCount += 1;
        throw new Error('Discovery should not be called');
      },
    });

    for (const body of ['{', JSON.stringify({ url: 'file:///tmp/feed.xml' })]) {
      const response = await app.request('/api/feed-discovery', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-request-id': 'invalid-discovery' },
        body,
      });
      const parsed = apiErrorResponseSchema.parse(await response.json());
      expect(response.status).toBe(400);
      expect(parsed.error).toMatchObject({ code: 'INVALID_REQUEST', requestId: 'invalid-discovery' });
    }
    expect(discoverCallCount).toBe(0);
  });

  test.each([
    [new FeedFetchError('FEED_URL_BLOCKED', 'blocked'), 403],
    [new FeedFetchError('FEED_REDIRECT_BLOCKED', 'redirect blocked'), 403],
    [new FeedFetchError('FEED_FETCH_FAILED', 'network failed'), 502],
    [new FeedFetchError('FEED_HTTP_ERROR', 'upstream failed'), 502],
    [new FeedDiscoveryServiceError('FEED_DISCOVERY_NO_CANDIDATES', 'none'), 422],
    [new FeedDiscoveryServiceError('FEED_DISCOVERY_UNSUPPORTED_DOCUMENT', 'unsupported'), 422],
    [new FeedDiscoveryServiceError('FEED_DISCOVERY_INVALID_CANDIDATE', 'invalid candidate'), 422],
  ] as const)('maps a stable discovery error to HTTP %i', async (error, status) => {
    const response = await createDiscoveryApp({ discover: async () => Promise.reject(error) }).request(
      '/api/feed-discovery',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-request-id': 'failed-discovery' },
        body: JSON.stringify({ url: 'https://example.com/' }),
      },
    );
    const parsed = apiErrorResponseSchema.parse(await response.json());

    expect(response.status).toBe(status);
    expect(parsed.error).toMatchObject({ code: error.code, message: error.message, requestId: 'failed-discovery' });
  });

  test('requires authentication and lets unknown service errors reach the global boundary', async () => {
    const service: FeedDiscoveryService = { discover: async () => Promise.reject(new Error('unexpected failure')) };
    const app = createDiscoveryApp(service, 'discovery-token');

    const unauthorized = await app.request('/api/feed-discovery', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: 'https://example.com/' }),
    });
    expect(unauthorized.status).toBe(401);

    const failed = await app.request('/api/feed-discovery', {
      method: 'POST',
      headers: {
        authorization: 'Bearer discovery-token',
        'content-type': 'application/json',
        'x-request-id': 'unknown-discovery',
      },
      body: JSON.stringify({ url: 'https://example.com/' }),
    });
    expect(failed.status).toBe(500);
    expect(apiErrorResponseSchema.parse(await failed.json()).error).toMatchObject({
      code: 'INTERNAL_SERVER_ERROR',
      requestId: 'unknown-discovery',
    });
  });
});

function createDiscoveryApp(feedDiscoveryService: FeedDiscoveryService, localApiToken?: string) {
  const config: ServerConfig = {
    host: '127.0.0.1',
    port: 0,
    environment: 'test',
    serviceName: '@agent-collab/server',
    serviceVersion: '0.1.0',
    databasePath: ':memory:',
    mediaCachePath: '/tmp/agent-collab-discovery-route-media',
    localApiToken,
  };
  return createApp({
    config,
    logger: noopLogger,
    contentService: {} as ContentService,
    feedDiscoveryService,
    feedService: {} as FeedService,
    folderRepository: {} as FolderRepository,
    mediaService: {} as MediaService,
    opmlService: {} as OpmlService,
    readingDataService: {} as ReadingDataService,
    readingService: {} as ReadingService,
    revisionService: {} as RevisionService,
    searchService: {} as SearchService,
  });
}

const noop = (): void => {};
const noopLogger: Logger = { debug: noop, info: noop, warn: noop, error: noop, child: () => noopLogger };
