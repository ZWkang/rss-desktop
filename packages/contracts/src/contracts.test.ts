import { describe, expect, test } from 'bun:test';

import {
  apiErrorResponseSchema,
  appMetadataSchema,
  createFeedRequestSchema,
  createFeedResponseSchema,
  entrySchema,
  entriesActionResultSchema,
  entriesQuerySchema,
  entriesResponseSchema,
  feedEntriesResponseSchema,
  feedListResponseSchema,
  feedResponseSchema,
  healthResponseSchema,
  localServiceStatusSchema,
  mediaCacheActionResultSchema,
  mediaCacheResponseSchema,
  refreshFeedResponseSchema,
  serviceIndexResponseSchema,
  sidecarFailureEventSchema,
  sidecarReadyEventSchema,
} from './index';

describe('shared contracts', () => {
  test('parses a service index response', () => {
    const parsed = serviceIndexResponseSchema.parse({
      success: true,
      data: {
        serviceName: '@agent-collab/server',
        serviceVersion: '0.1.0',
        endpoints: ['/api', '/api/health'],
        requestId: 'request-1',
      },
    });

    expect(parsed.data.endpoints).toEqual(['/api', '/api/health']);
  });

  test('rejects an error response without a request id', () => {
    expect(() =>
      apiErrorResponseSchema.parse({
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: 'Missing route',
        },
      }),
    ).toThrow();
  });

  test('parses a healthy service response with millisecond timestamps', () => {
    const parsed = healthResponseSchema.parse({
      success: true,
      data: {
        status: 'ok',
        serviceName: '@agent-collab/server',
        serviceVersion: '0.1.0',
        environment: 'test',
        uptimeMs: 42,
        timestampMs: 1_750_000_000_000,
        requestId: 'request-2',
      },
    });

    expect(parsed.data.timestampMs).toBe(1_750_000_000_000);
  });

  test('rejects invalid environments and timestamps', () => {
    const invalidResponse = {
      success: true,
      data: {
        status: 'ok',
        serviceName: '@agent-collab/server',
        serviceVersion: '0.1.0',
        environment: 'preview',
        uptimeMs: 42,
        timestampMs: -1,
        requestId: 'request-3',
      },
    };

    expect(() => healthResponseSchema.parse(invalidResponse)).toThrow();
  });

  test('validates application metadata crossing the Electron IPC boundary', () => {
    const parsed = appMetadataSchema.parse({
      productName: 'Agent Collab',
      version: '0.1.0',
      platform: 'darwin',
    });

    expect(parsed.productName).toBe('Agent Collab');
  });

  test('validates the structured event that announces a ready local sidecar', () => {
    const parsed = sidecarReadyEventSchema.parse({
      type: 'sidecar-ready',
      protocolVersion: 1,
      host: '127.0.0.1',
      port: 43_210,
      pid: 1234,
      serviceName: '@agent-collab/server',
      serviceVersion: '0.1.0',
    });

    expect(parsed.port).toBe(43_210);
    expect(() => sidecarReadyEventSchema.parse({ ...parsed, port: 0 })).toThrow();
  });

  test('validates structured sidecar startup failures without collapsing migration into startup', () => {
    const parsed = sidecarFailureEventSchema.parse({
      type: 'sidecar-failure',
      protocolVersion: 1,
      stage: 'migration',
      message: 'Failed to initialize the user database',
    });

    expect(parsed.stage).toBe('migration');
    expect(() => sidecarFailureEventSchema.parse({ ...parsed, stage: 'feed-fetch' })).toThrow();
    expect(
      localServiceStatusSchema.parse({
        status: 'failed',
        error: { stage: parsed.stage, message: parsed.message, exitCode: 1 },
      }),
    ).toMatchObject({ status: 'failed', error: { stage: 'migration' } });
  });

  test('keeps local service lifecycle failures distinct from feed failures', () => {
    const failed = localServiceStatusSchema.parse({
      status: 'failed',
      error: {
        stage: 'health',
        message: 'The local sidecar did not pass its health check',
        exitCode: null,
      },
    });

    expect(failed.status).toBe('failed');
    expect(() =>
      localServiceStatusSchema.parse({ status: 'failed', error: { stage: 'feed-fetch', message: 'wrong layer' } }),
    ).toThrow();
  });

  test('parses feed create, list, detail, refresh, and entry page contracts', () => {
    const feed = {
      id: 'feed-1',
      url: 'https://example.com/feed.xml',
      siteUrl: 'https://example.com/',
      title: 'Example Feed',
      description: null,
      format: 'rss' as const,
      lastCheckedAtMs: 1_750_000_000_000,
      lastSuccessfulAtMs: 1_750_000_000_000,
      lastError: null,
      entryCount: 1,
      createdAtMs: 1_750_000_000_000,
    };
    const entry = {
      id: 'entry-1',
      feedId: 'feed-1',
      sourceKey: 'guid:entry-1',
      url: 'https://example.com/posts/1',
      title: 'First post',
      author: null,
      summary: null,
      contentHtml: '<p>Hello</p>',
      contentText: null,
      publishedAtMs: 1_749_999_000_000,
      updatedAtMs: null,
      createdAtMs: 1_750_000_000_000,
    };

    expect(createFeedRequestSchema.parse({ url: feed.url })).toEqual({ url: feed.url });
    expect(
      createFeedResponseSchema.parse({
        success: true,
        data: { feed, status: 'updated', checkedAtMs: feed.lastCheckedAtMs, insertedEntryCount: 1 },
      }).data.feed,
    ).toEqual(feed);
    expect(feedListResponseSchema.parse({ success: true, data: { feeds: [feed] } }).data.feeds).toHaveLength(1);
    expect(feedResponseSchema.parse({ success: true, data: { feed } }).data.feed.id).toBe('feed-1');
    expect(
      refreshFeedResponseSchema.parse({
        success: true,
        data: { feed, status: 'unchanged', checkedAtMs: feed.lastCheckedAtMs, insertedEntryCount: 0 },
      }).data.status,
    ).toBe('unchanged');
    expect(
      feedEntriesResponseSchema.parse({ success: true, data: { entries: [entry], nextCursor: null } }).data.entries[0],
    ).toEqual(entry);
    expect(entriesQuerySchema.parse({})).toEqual({ limit: 50 });
    expect(entriesQuerySchema.parse({ limit: '1', cursor: 'cursor-1' })).toEqual({ limit: 1, cursor: 'cursor-1' });
    expect(
      entriesResponseSchema.parse({ success: true, data: { entries: [entry], nextCursor: 'cursor-2' } }).data,
    ).toEqual({ entries: [entry], nextCursor: 'cursor-2' });
    expect(
      entriesActionResultSchema.parse({
        success: false,
        error: { code: 'INVALID_REQUEST', message: 'Invalid entry page', requestId: 'request-entries' },
      }).success,
    ).toBe(false);
    expect(() => entriesQuerySchema.parse({ limit: 101 })).toThrow();
  });

  test('rejects invalid feed URLs, formats, timestamps, entries, and refresh results', () => {
    expect(() => createFeedRequestSchema.parse({ url: 'file:///tmp/feed.xml' })).toThrow();
    expect(() =>
      feedListResponseSchema.parse({
        success: true,
        data: {
          feeds: [
            {
              id: 'feed-1',
              url: 'https://example.com/feed.xml',
              siteUrl: null,
              title: 'Example Feed',
              description: null,
              format: 'rdf',
              lastCheckedAtMs: -1,
              lastSuccessfulAtMs: null,
              lastError: null,
              entryCount: -1,
              createdAtMs: 1,
            },
          ],
        },
      }),
    ).toThrow();
    expect(() =>
      entrySchema.parse({
        id: 'entry-1',
        feedId: 'feed-1',
        sourceKey: 'guid:entry-1',
        url: null,
        title: '',
        author: null,
        summary: null,
        contentHtml: null,
        contentText: null,
        publishedAtMs: null,
        updatedAtMs: null,
        createdAtMs: 1,
      }),
    ).toThrow();
    expect(() =>
      refreshFeedResponseSchema.parse({
        success: true,
        data: { feed: {}, status: 'failed', checkedAtMs: 1, insertedEntryCount: 0 },
      }),
    ).toThrow();
  });

  test('validates media cache status and its action result', () => {
    const response = mediaCacheResponseSchema.parse({
      success: true,
      data: { byteCount: 1024, entryCount: 2, maxByteCount: 1_073_741_824 },
    });
    expect(response.data.maxByteCount).toBe(1_073_741_824);
    expect(() =>
      mediaCacheResponseSchema.parse({
        success: true,
        data: { byteCount: -1, entryCount: 2, maxByteCount: 1_073_741_824 },
      }),
    ).toThrow();
    expect(
      mediaCacheActionResultSchema.parse({
        success: false,
        error: { code: 'MEDIA_CACHE_FAILED', message: 'Cannot clear cache', requestId: 'media-request' },
      }).success,
    ).toBe(false);
  });
});
