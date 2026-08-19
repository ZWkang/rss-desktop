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
  feedDiscoveryActionResultSchema,
  feedDiscoveryCandidateSchema,
  feedDiscoveryErrorCodeSchema,
  feedDiscoveryRequestSchema,
  feedDiscoveryResponseSchema,
  feedEntriesResponseSchema,
  feedListResponseSchema,
  feedResponseSchema,
  feedSchema,
  folderSchema,
  folderListActionResultSchema,
  healthResponseSchema,
  OPML_MAX_DOCUMENT_BYTES,
  opmlDocumentRequestSchema,
  opmlExportFileResultSchema,
  opmlExportResponseSchema,
  opmlImportItemSchema,
  opmlImportResultSchema,
  opmlPreviewItemSchema,
  opmlPreviewSchema,
  opmlSelectImportResultSchema,
  localServiceStatusSchema,
  mediaCacheActionResultSchema,
  mediaCacheResponseSchema,
  refreshFeedResponseSchema,
  serviceIndexResponseSchema,
  sidecarFailureEventSchema,
  sidecarReadyEventSchema,
  DEFAULT_FEED_REFRESH_INTERVAL_MS,
} from './index';

describe('shared contracts', () => {
  test('owns the single public thirty-minute feed refresh interval', () => {
    expect(DEFAULT_FEED_REFRESH_INTERVAL_MS).toBe(1_800_000);
  });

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
    expect(
      sidecarFailureEventSchema.parse({
        type: 'sidecar-failure',
        protocolVersion: 1,
        stage: 'scheduler',
        message: 'Failed to start background refresh scheduling',
      }).stage,
    ).toBe('scheduler');
    expect(
      localServiceStatusSchema.parse({
        status: 'failed',
        error: { stage: 'scheduler', message: 'Scheduler startup failed', exitCode: 1 },
      }),
    ).toMatchObject({ status: 'failed', error: { stage: 'scheduler' } });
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
    expect(
      localServiceStatusSchema.parse({
        status: 'interrupted',
        error: { stage: 'event-stream', message: 'The required event stream ended', exitCode: null },
      }),
    ).toMatchObject({ status: 'interrupted', error: { stage: 'event-stream' } });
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
      folderId: null,
      lastCheckedAtMs: 1_750_000_000_000,
      lastSuccessfulAtMs: 1_750_000_000_000,
      lastHttpStatus: 200,
      consecutiveFailureCount: 0,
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
        data: {
          feed,
          status: 'updated',
          checkedAtMs: feed.lastCheckedAtMs,
          insertedEntryCount: 1,
          revisedEntryCount: 0,
          unchangedEntryCount: 0,
          ruleEvaluationStatus: 'pending',
        },
      }).data.feed,
    ).toEqual(feed);
    expect(feedListResponseSchema.parse({ success: true, data: { feeds: [feed] } }).data.feeds).toHaveLength(1);
    expect(feedResponseSchema.parse({ success: true, data: { feed } }).data.feed.id).toBe('feed-1');
    expect(
      refreshFeedResponseSchema.parse({
        success: true,
        data: {
          feed,
          status: 'unchanged',
          checkedAtMs: feed.lastCheckedAtMs,
          insertedEntryCount: 0,
          revisedEntryCount: 0,
          unchangedEntryCount: 1,
          ruleEvaluationStatus: 'not-needed',
        },
      }).data.status,
    ).toBe('unchanged');
    expect(
      refreshFeedResponseSchema.parse({
        success: true,
        data: {
          feed: { ...feed, lastHttpStatus: 304 },
          status: 'not-modified',
          checkedAtMs: 1,
          insertedEntryCount: 0,
          revisedEntryCount: 0,
          unchangedEntryCount: 0,
          ruleEvaluationStatus: 'not-needed',
        },
      }).data.status,
    ).toBe('not-modified');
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

  test('parses typed feed discovery requests, candidates, responses, actions, and error codes', () => {
    const candidates = [
      {
        url: 'https://example.com/feed.xml',
        title: 'Example RSS',
        format: 'rss' as const,
      },
      {
        url: 'https://example.com/atom.xml',
        title: null,
        format: 'atom' as const,
      },
      {
        url: 'https://example.com/feed.json',
        title: 'Example JSON Feed',
        format: 'json-feed' as const,
      },
    ];

    expect(feedDiscoveryRequestSchema.parse({ url: 'https://example.com/' })).toEqual({
      url: 'https://example.com/',
    });
    expect(feedDiscoveryCandidateSchema.parse(candidates[0])).toEqual(candidates[0]);
    expect(feedDiscoveryResponseSchema.parse({ success: true, data: { candidates } }).data.candidates).toEqual(
      candidates,
    );
    expect(
      feedDiscoveryActionResultSchema.parse({
        success: false,
        error: {
          code: 'FEED_DISCOVERY_NO_CANDIDATES',
          message: 'No supported feeds were declared',
          requestId: 'request-discovery',
        },
      }).success,
    ).toBe(false);
    expect(
      ['FEED_DISCOVERY_NO_CANDIDATES', 'FEED_DISCOVERY_UNSUPPORTED_DOCUMENT', 'FEED_DISCOVERY_INVALID_CANDIDATE'].map(
        (code) => feedDiscoveryErrorCodeSchema.parse(code),
      ),
    ).toEqual([
      'FEED_DISCOVERY_NO_CANDIDATES',
      'FEED_DISCOVERY_UNSUPPORTED_DOCUMENT',
      'FEED_DISCOVERY_INVALID_CANDIDATE',
    ]);
  });

  test('rejects malformed feed discovery data', () => {
    expect(() => feedDiscoveryRequestSchema.parse({ url: 'file:///tmp/feed.xml' })).toThrow();
    expect(() =>
      feedDiscoveryCandidateSchema.parse({
        url: 'https://example.com/feed.xml',
        title: '',
        format: 'rdf',
      }),
    ).toThrow();
    expect(() => feedDiscoveryResponseSchema.parse({ success: true, data: { candidates: [] } })).toThrow();
    expect(() => feedDiscoveryErrorCodeSchema.parse('FEED_DISCOVERY_GUESSED_PATH')).toThrow();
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
    expect(() =>
      feedSchema.parse({
        ...feedSchema.parse({
          id: 'feed-diagnostic',
          url: 'https://example.com/feed.xml',
          siteUrl: null,
          title: 'Diagnostic feed',
          description: null,
          format: 'rss',
          folderId: null,
          lastCheckedAtMs: 1,
          lastSuccessfulAtMs: null,
          lastHttpStatus: 200,
          consecutiveFailureCount: 0,
          lastError: null,
          entryCount: 0,
          createdAtMs: 1,
        }),
        lastHttpStatus: 99,
      }),
    ).toThrow();
    expect(() =>
      feedSchema.parse({
        id: 'feed-diagnostic',
        url: 'https://example.com/feed.xml',
        siteUrl: null,
        title: 'Diagnostic feed',
        description: null,
        format: 'rss',
        folderId: null,
        lastCheckedAtMs: 1,
        lastSuccessfulAtMs: null,
        lastHttpStatus: 600,
        consecutiveFailureCount: 0,
        lastError: null,
        entryCount: 0,
        createdAtMs: 1,
      }),
    ).toThrow();
    expect(() =>
      feedSchema.parse({
        id: 'feed-diagnostic',
        url: 'https://example.com/feed.xml',
        siteUrl: null,
        title: 'Diagnostic feed',
        description: null,
        format: 'rss',
        folderId: null,
        lastCheckedAtMs: 1,
        lastSuccessfulAtMs: null,
        lastHttpStatus: null,
        consecutiveFailureCount: -1,
        lastError: null,
        entryCount: 0,
        createdAtMs: 1,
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

describe('folder and OPML contracts', () => {
  const opmlItemError = { code: 'INVALID_ITEM', message: 'Invalid subscription' };

  const previewItemBase = {
    index: 0,
    title: 'Example',
    xmlUrl: 'https://example.com/feed.xml',
    siteUrl: 'https://example.com/',
    folderPath: ['Tech'],
  };

  const importItemBase = {
    index: 0,
    normalizedUrl: 'https://example.com/feed.xml',
    folderPath: ['Tech'],
  };

  const validFeed = {
    id: 'feed-1',
    url: 'https://example.com/feed.xml',
    siteUrl: 'https://example.com/',
    title: 'Example',
    description: null,
    format: 'rss' as const,
    folderId: null,
    lastCheckedAtMs: 1,
    lastSuccessfulAtMs: 1,
    lastHttpStatus: 200,
    consecutiveFailureCount: 0,
    lastError: null,
    entryCount: 0,
    createdAtMs: 1,
  };

  test('feed requires folderId as an explicit null or non-empty folder id', () => {
    expect(feedSchema.parse(validFeed).folderId).toBeNull();
    expect(feedSchema.parse({ ...validFeed, folderId: 'folder-1' }).folderId).toBe('folder-1');
    const { folderId: _folderId, ...withoutFolderId } = validFeed;
    expect(() => feedSchema.parse(withoutFolderId)).toThrow();
    expect(() => feedSchema.parse({ ...validFeed, folderId: '' })).toThrow();
  });

  test('parses a folder and rejects empty names', () => {
    const parsed = folderSchema.parse({ id: 'folder-1', parentId: null, name: 'Tech', createdAtMs: 5 });
    expect(parsed.parentId).toBeNull();
    expect(() => folderSchema.parse({ id: 'folder-1', parentId: null, name: '', createdAtMs: 5 })).toThrow();
    expect(() => folderSchema.parse({ id: 'folder-1', parentId: null, name: ' Tech ', createdAtMs: 5 })).toThrow();
    expect(() => folderSchema.parse({ id: 'folder-1', parentId: null, name: '   ', createdAtMs: 5 })).toThrow();
    expect(() => folderSchema.parse({ id: 'folder-1', parentId: '', name: 'Tech', createdAtMs: 5 })).toThrow();
  });

  test('rejects an empty, oversized, or unknown-field OPML document request by UTF-8 bytes', () => {
    expect(opmlDocumentRequestSchema.parse({ document: '<opml/>' }).document).toBe('<opml/>');
    expect(() => opmlDocumentRequestSchema.parse({ document: '' })).toThrow();
    expect(() => opmlDocumentRequestSchema.parse({ document: 'x'.repeat(OPML_MAX_DOCUMENT_BYTES + 1) })).toThrow();
    expect(() =>
      opmlDocumentRequestSchema.parse({ document: `é${'x'.repeat(OPML_MAX_DOCUMENT_BYTES - 1)}` }),
    ).toThrow();
    expect(() => opmlDocumentRequestSchema.parse({ document: '<opml/>', path: '/private/input.opml' })).toThrow();
  });

  test.each([
    ['candidate', { ...previewItemBase, status: 'candidate', existingFeedId: null, error: null }],
    ['duplicate', { ...previewItemBase, status: 'duplicate', existingFeedId: 'feed-1', error: null }],
    ['invalid', { ...previewItemBase, status: 'invalid', existingFeedId: null, error: opmlItemError }],
  ] as const)('parses a status-consistent %s preview item', (_status, item) => {
    expect(opmlPreviewItemSchema.safeParse(item).success).toBe(true);
  });

  test('parses a same-document duplicate preview item without an existing feed', () => {
    const item = { ...previewItemBase, status: 'duplicate', existingFeedId: null, error: null };
    expect(opmlPreviewItemSchema.safeParse(item).success).toBe(true);
  });

  test.each([
    [
      'candidate with an existing feed',
      { ...previewItemBase, status: 'candidate', existingFeedId: 'feed-1', error: null },
    ],
    [
      'candidate with an error',
      { ...previewItemBase, status: 'candidate', existingFeedId: null, error: opmlItemError },
    ],
    [
      'candidate without a normalized URL',
      { ...previewItemBase, xmlUrl: null, status: 'candidate', existingFeedId: null, error: null },
    ],
    [
      'duplicate with an invalid URL',
      { ...previewItemBase, xmlUrl: 'not a url', status: 'duplicate', existingFeedId: null, error: null },
    ],
    [
      'duplicate with an error',
      { ...previewItemBase, status: 'duplicate', existingFeedId: 'feed-1', error: opmlItemError },
    ],
    [
      'invalid with an existing feed',
      { ...previewItemBase, status: 'invalid', existingFeedId: 'feed-1', error: opmlItemError },
    ],
    ['invalid without an error', { ...previewItemBase, status: 'invalid', existingFeedId: null, error: null }],
  ] as const)('rejects a preview item that is %s', (_case, item) => {
    expect(opmlPreviewItemSchema.safeParse(item).success).toBe(false);
  });

  test.each([
    ['created', { ...importItemBase, status: 'created', feedId: 'feed-1', error: null }],
    ['duplicate', { ...importItemBase, status: 'duplicate', feedId: 'feed-1', error: null }],
    ['same-document duplicate', { ...importItemBase, status: 'duplicate', feedId: null, error: null }],
    ['failed', { ...importItemBase, status: 'failed', feedId: null, error: opmlItemError }],
  ] as const)('parses a status-consistent %s import item', (_status, item) => {
    expect(opmlImportItemSchema.safeParse(item).success).toBe(true);
  });

  test.each([
    ['created without a feed', { ...importItemBase, status: 'created', feedId: null, error: null }],
    [
      'created without a normalized URL',
      { ...importItemBase, normalizedUrl: null, status: 'created', feedId: 'feed-1', error: null },
    ],
    [
      'duplicate with an invalid normalized URL',
      { ...importItemBase, normalizedUrl: 'not a url', status: 'duplicate', feedId: 'feed-1', error: null },
    ],
    ['created with an error', { ...importItemBase, status: 'created', feedId: 'feed-1', error: opmlItemError }],
    ['duplicate with an error', { ...importItemBase, status: 'duplicate', feedId: 'feed-1', error: opmlItemError }],
    ['failed with a feed', { ...importItemBase, status: 'failed', feedId: 'feed-1', error: opmlItemError }],
    ['failed without an error', { ...importItemBase, status: 'failed', feedId: null, error: null }],
  ] as const)('rejects an import item that is %s', (_case, item) => {
    expect(opmlImportItemSchema.safeParse(item).success).toBe(false);
  });

  test('parses a consistent preview and enforces count consistency', () => {
    const preview = {
      summary: {
        folderCount: 1,
        subscriptionCount: 2,
        candidateCount: 1,
        duplicateCount: 1,
        invalidCount: 0,
      },
      folderPaths: [['Tech']],
      items: [
        {
          index: 0,
          title: 'A',
          xmlUrl: 'https://a.example.com/feed.xml',
          siteUrl: 'https://a.example.com/',
          folderPath: ['Tech'],
          status: 'candidate' as const,
          existingFeedId: null,
          error: null,
        },
        {
          index: 1,
          title: 'B',
          xmlUrl: 'https://b.example.com/feed.xml',
          siteUrl: null,
          folderPath: [],
          status: 'duplicate' as const,
          existingFeedId: 'feed-9',
          error: null,
        },
      ],
    };
    expect(opmlPreviewSchema.parse(preview).items).toHaveLength(2);
    expect(() => opmlPreviewSchema.parse({ ...preview, summary: { ...preview.summary, candidateCount: 2 } })).toThrow();
    expect(() =>
      opmlPreviewSchema.parse({ ...preview, summary: { ...preview.summary, subscriptionCount: 3 } }),
    ).toThrow();
  });

  test('parses an empty preview as zero items', () => {
    const parsed = opmlPreviewSchema.parse({
      summary: { folderCount: 0, subscriptionCount: 0, candidateCount: 0, duplicateCount: 0, invalidCount: 0 },
      folderPaths: [],
      items: [],
    });
    expect(parsed.items).toHaveLength(0);
  });

  test('requires unique explicit folder paths and keeps their count consistent across preview and import', () => {
    const preview = {
      summary: { folderCount: 2, subscriptionCount: 0, candidateCount: 0, duplicateCount: 0, invalidCount: 0 },
      folderPaths: [['Empty'], ['Parent', 'Child']],
      items: [],
    };
    expect(opmlPreviewSchema.parse(preview).folderPaths).toEqual(preview.folderPaths);
    expect(() => opmlPreviewSchema.parse({ ...preview, folderPaths: undefined })).toThrow();
    expect(() => opmlPreviewSchema.parse({ ...preview, folderPaths: [['Empty'], ['Empty']] })).toThrow();
    expect(() => opmlPreviewSchema.parse({ ...preview, summary: { ...preview.summary, folderCount: 1 } })).toThrow();

    const imported = {
      summary: { createdCount: 0, duplicateCount: 0, failedCount: 0 },
      folderPaths: preview.folderPaths,
      items: [],
    };
    expect(opmlImportResultSchema.parse(imported).folderPaths).toEqual(preview.folderPaths);
    expect(() => opmlImportResultSchema.parse({ ...imported, folderPaths: undefined })).toThrow();
  });

  test('parses an import result and enforces summary consistency', () => {
    const result = {
      summary: { createdCount: 1, duplicateCount: 0, failedCount: 1 },
      folderPaths: [['Bad']],
      items: [
        {
          index: 0,
          normalizedUrl: 'https://a.example.com/feed.xml',
          folderPath: [],
          status: 'created' as const,
          feedId: 'feed-1',
          error: null,
        },
        {
          index: 1,
          normalizedUrl: null,
          folderPath: ['Bad'],
          status: 'failed' as const,
          feedId: null,
          error: { code: 'FEED_FETCH_FAILED', message: 'timeout' },
        },
      ],
    };
    expect(opmlImportResultSchema.parse(result).items).toHaveLength(2);
    expect(() => opmlImportResultSchema.parse({ ...result, summary: { ...result.summary, failedCount: 0 } })).toThrow();
  });

  test('parses export payload and desktop IPC results', () => {
    expect(
      opmlExportResponseSchema.parse({
        success: true,
        data: { document: '<opml version="2.0"/>', suggestedFileName: 'agent-collab.opml' },
      }).data.suggestedFileName,
    ).toBe('agent-collab.opml');
    expect(() =>
      opmlExportResponseSchema.parse({
        success: true,
        data: { document: 'x'.repeat(OPML_MAX_DOCUMENT_BYTES + 1), suggestedFileName: 'agent-collab.opml' },
      }),
    ).toThrow();

    expect(opmlSelectImportResultSchema.parse({ status: 'canceled' }).status).toBe('canceled');
    const selected = opmlSelectImportResultSchema.parse({
      status: 'selected',
      session: {
        sessionId: 'session-1',
        fileName: 'import.opml',
        preview: {
          summary: { folderCount: 0, subscriptionCount: 0, candidateCount: 0, duplicateCount: 0, invalidCount: 0 },
          folderPaths: [],
          items: [],
        },
      },
    });
    expect(selected.status).toBe('selected');
    if (selected.status !== 'selected') throw new Error('Expected selected OPML import result');
    expect(selected.session.sessionId).toBe('session-1');
    expect(() =>
      opmlSelectImportResultSchema.parse({
        ...selected,
        path: '/private/input.opml',
      }),
    ).toThrow();
    expect(() =>
      opmlSelectImportResultSchema.parse({
        ...selected,
        session: { ...selected.session, document: '<opml />' },
      }),
    ).toThrow();
    expect(opmlExportFileResultSchema.parse({ status: 'saved', fileName: 'x.opml' }).status).toBe('saved');
    expect(() => opmlExportFileResultSchema.parse({ status: 'saved' })).toThrow();
    expect(() =>
      opmlExportFileResultSchema.parse({ status: 'saved', fileName: 'x.opml', path: '/private/x.opml' }),
    ).toThrow();
  });

  test('folder list action result carries errors', () => {
    expect(
      folderListActionResultSchema.parse({
        success: true,
        data: { folders: [{ id: 'f1', parentId: null, name: 'Tech', createdAtMs: 1 }] },
      }).success,
    ).toBe(true);
    expect(
      folderListActionResultSchema.parse({
        success: false,
        error: { code: 'INTERNAL_ERROR', message: 'boom', requestId: 'r1' },
      }).success,
    ).toBe(false);
    expect(() =>
      folderListActionResultSchema.parse({
        success: true,
        data: { folders: [{ id: 'child', parentId: 'missing', name: 'Child', createdAtMs: 1 }] },
      }),
    ).toThrow();
    expect(() =>
      folderListActionResultSchema.parse({
        success: true,
        data: {
          folders: [
            { id: 'a', parentId: 'b', name: 'A', createdAtMs: 1 },
            { id: 'b', parentId: 'a', name: 'B', createdAtMs: 2 },
          ],
        },
      }),
    ).toThrow();
    expect(() =>
      folderListActionResultSchema.parse({
        success: true,
        data: {
          folders: [
            { id: 'duplicate', parentId: null, name: 'First', createdAtMs: 1 },
            { id: 'duplicate', parentId: null, name: 'Second', createdAtMs: 2 },
          ],
        },
      }),
    ).toThrow();
  });
});
