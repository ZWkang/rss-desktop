import {
  apiErrorResponseSchema,
  feedListResponseSchema,
  folderListResponseSchema,
  opmlExportResponseSchema,
  opmlImportResponseSchema,
  opmlPreviewResponseSchema,
  type CreateFeedResponse,
} from '@agent-collab/contracts';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createApp } from '../app';
import { createContentService } from '../content/service';
import { createDatabase, type AgentCollabDatabase } from '../db/client';
import { createContentRepository } from '../db/content-repository';
import { createFeedRepository, type FeedRepository } from '../db/feed-repository';
import { createFolderRepository, type FolderRepository } from '../db/folder-repository';
import { createReadingRepository } from '../db/reading-repository';
import { createReadingDataRepository } from '../db/reading-data-repository';
import { createRevisionRepository } from '../db/revision-repository';
import { createSearchRepository } from '../db/search-repository';
import { createFeedDiscoveryService } from '../feed/discovery-service';
import { createFeedService, type FeedService } from '../feed/service';
import { normalizeFeedUrl } from '../feed/fetcher';
import type { Logger } from '../lib/logger';
import type { MediaService } from '../media/service';
import { OPML_MAX_DOCUMENT_BYTES, parseOpmlDocument } from '../opml/document';
import { createOpmlService, type OpmlService } from '../opml/service';
import { createReadingService } from '../reading/service';
import { createReadingDataService, type ReadingDataService } from '../reading-data/service';
import { createRevisionService } from '../revision/service';
import { createSearchService } from '../search/service';
import type { App, ServerConfig } from '../types';

const TOKEN = 'opml-route-token';
const noop = (): void => {};
const noopLogger: Logger = { debug: noop, info: noop, warn: noop, error: noop, child: () => noopLogger };
const feedDiscoveryService = createFeedDiscoveryService();
const config: ServerConfig = {
  host: '127.0.0.1',
  port: 0,
  environment: 'test',
  serviceName: '@agent-collab/server',
  serviceVersion: '0.1.0',
  databasePath: ':memory:',
  mediaCachePath: '/tmp/agent-collab-opml-route-media-cache',
  localApiToken: TOKEN,
};
const mediaService: MediaService = {
  get: async () => {
    throw new Error('Media is not requested by OPML route tests');
  },
  getCacheStatus: async () => ({ byteCount: 0, entryCount: 0, maxByteCount: 1_073_741_824 }),
  clearCache: async () => ({ byteCount: 0, entryCount: 0, maxByteCount: 1_073_741_824 }),
};

let app: App;
let database: AgentCollabDatabase | undefined;
let feedRepository: FeedRepository;
let folderRepository: FolderRepository;
let opmlService: OpmlService;
let createCallCount: number;

function readingDataServiceFor(target: AgentCollabDatabase): ReadingDataService {
  return createReadingDataService({
    repository: createReadingDataRepository(target.connection, { normalizeFeedUrl }),
    normalizeFeedUrl,
  });
}

function revisionServiceFor(target: AgentCollabDatabase) {
  return createRevisionService({ repository: createRevisionRepository(target.connection) });
}

function contentServiceFor(target: AgentCollabDatabase) {
  return createContentService({ repository: createContentRepository(target.connection) });
}

beforeEach(() => {
  createCallCount = 0;
  database = createDatabase({ path: ':memory:' });
  database.initialize();
  feedRepository = createFeedRepository(database.connection);
  folderRepository = createFolderRepository(database.connection);
  const baseFeedService = createFeedService({ repository: feedRepository });
  const feedService: FeedService = {
    ...baseFeedService,
    createFeed: async (request, options) => {
      createCallCount += 1;
      return persistFeed(request.url, options?.folderPath, `imported-${createCallCount}`);
    },
  };
  opmlService = createOpmlService({ feedRepository, folderRepository, feedService });
  app = createApp({
    config,
    logger: noopLogger,
    contentService: contentServiceFor(database),
    feedDiscoveryService,
    feedService,
    folderRepository,
    opmlService,
    readingDataService: readingDataServiceFor(database),
    mediaService,
    readingService: createReadingService({ repository: createReadingRepository(database.connection) }),
    revisionService: revisionServiceFor(database),
    searchService: createSearchService({ repository: createSearchRepository(database.connection) }),
  });
});

afterEach(() => {
  database?.close();
  database = undefined;
});

function authorizedHeaders(requestId?: string): Record<string, string> {
  return {
    authorization: `Bearer ${TOKEN}`,
    ...(requestId === undefined ? {} : { 'x-request-id': requestId }),
  };
}

function persistFeed(
  url: string,
  folderPath: readonly string[] | undefined,
  id: string,
  title = `Feed ${id}`,
): CreateFeedResponse['data'] {
  const now = Date.now();
  const feed = feedRepository.createFeed(
    {
      id,
      url,
      siteUrl: `https://site.example/${id}`,
      title,
      description: null,
      format: 'rss',
      folderId: null,
      lastCheckedAtMs: now,
      lastSuccessfulAtMs: now,
      lastHttpStatus: 200,
      consecutiveFailureCount: 0,
      lastError: null,
      entryCount: 0,
      createdAtMs: now,
    },
    [],
    { folderPath, validators: { etag: null, lastModified: null } },
  ).feed;
  return {
    feed,
    status: 'unchanged',
    checkedAtMs: now,
    insertedEntryCount: 0,
    revisedEntryCount: 0,
    unchangedEntryCount: 0,
    ruleEvaluationStatus: 'not-needed',
  };
}

function databaseCounts(): { feeds: number; folders: number; entries: number } {
  if (database === undefined) throw new Error('OPML route test database is not initialized');
  const connection = database.connection;
  const count = (table: 'feeds' | 'folders' | 'entries'): number =>
    connection.query<{ count: number }, []>(`SELECT COUNT(*) AS count FROM ${table}`).get()?.count ?? -1;
  return { feeds: count('feeds'), folders: count('folders'), entries: count('entries') };
}

function currentDatabase(): AgentCollabDatabase {
  if (database === undefined) throw new Error('OPML route test database is not initialized');
  return database;
}

describe('OPML and folder routes', () => {
  test('serves authenticated folder data and rejects missing credentials', async () => {
    folderRepository.getOrCreateFolderPath(['Tech', 'News']);

    const unauthorized = await app.request('/api/folders');
    expect(unauthorized.status).toBe(401);
    expect(apiErrorResponseSchema.parse(await unauthorized.json()).error.code).toBe('UNAUTHORIZED');

    const response = await app.request('/api/folders', {
      headers: authorizedHeaders('folders-request'),
    });
    const parsed = folderListResponseSchema.parse(await response.json());
    expect(response.status).toBe(200);
    expect(response.headers.get('x-request-id')).toBe('folders-request');
    expect(parsed.data.folders.map((folder) => folder.name).sort()).toEqual(['News', 'Tech']);
    const tech = parsed.data.folders.find((folder) => folder.name === 'Tech');
    const news = parsed.data.folders.find((folder) => folder.name === 'News');
    expect(tech?.parentId).toBeNull();
    expect(news?.parentId).toBe(tech?.id ?? null);
  });

  test('previews same-document duplicates without network calls or database writes', async () => {
    const before = databaseCounts();
    const response = await app.request('/api/opml/preview', {
      method: 'POST',
      headers: { ...authorizedHeaders('preview-request'), 'content-type': 'application/json' },
      body: JSON.stringify({
        document: `<opml version="2.0"><body>
          <outline text="Tech"><outline text="First" xmlUrl="https://preview.example/feed#first" /></outline>
          <outline text="Again" xmlUrl="https://preview.example/feed#again" />
          <outline text="Invalid" xmlUrl="not a url" />
        </body></opml>`,
      }),
    });
    const parsed = opmlPreviewResponseSchema.parse(await response.json());

    expect(response.status).toBe(200);
    expect(parsed.data.summary).toEqual({
      folderCount: 1,
      subscriptionCount: 3,
      candidateCount: 1,
      duplicateCount: 1,
      invalidCount: 1,
    });
    expect(createCallCount).toBe(0);
    expect(databaseCounts()).toEqual(before);
  });

  test('previews, imports, and exports a folder-only document through public routes', async () => {
    const document = `<opml version="2.0"><body>
      <outline text="Empty" />
      <outline text="Parent"><outline text="Child" /></outline>
    </body></opml>`;
    const before = databaseCounts();

    const previewResponse = await app.request('/api/opml/preview', {
      method: 'POST',
      headers: { ...authorizedHeaders('folder-only-preview'), 'content-type': 'application/json' },
      body: JSON.stringify({ document }),
    });
    const preview = opmlPreviewResponseSchema.parse(await previewResponse.json());
    expect(previewResponse.status).toBe(200);
    expect(preview.data.folderPaths).toEqual([['Empty'], ['Parent'], ['Parent', 'Child']]);
    expect(databaseCounts()).toEqual(before);

    const importResponse = await app.request('/api/opml/import', {
      method: 'POST',
      headers: { ...authorizedHeaders('folder-only-import'), 'content-type': 'application/json' },
      body: JSON.stringify({ document }),
    });
    const imported = opmlImportResponseSchema.parse(await importResponse.json());
    expect(importResponse.status).toBe(200);
    expect(imported.data).toEqual({
      summary: { createdCount: 0, duplicateCount: 0, failedCount: 0 },
      folderPaths: [['Empty'], ['Parent'], ['Parent', 'Child']],
      items: [],
    });

    const exportResponse = await app.request('/api/opml/export', { headers: authorizedHeaders('folder-only-export') });
    const exported = opmlExportResponseSchema.parse(await exportResponse.json());
    expect(exportResponse.status).toBe(200);
    expect(parseOpmlDocument(exported.data.document).folderPaths).toEqual([['Empty'], ['Parent'], ['Parent', 'Child']]);
  });

  test('keeps HTTP preview network-free, then performs the real Feed request only after import confirmation', async () => {
    let upstreamRequestCount = 0;
    const upstream = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: (request) => {
        if (new URL(request.url).pathname !== '/feed.xml') return new Response('not found', { status: 404 });
        upstreamRequestCount += 1;
        return new Response(
          '<rss version="2.0"><channel><title>Route Fixture</title><link>https://example.com</link><description>fixture</description></channel></rss>',
          { headers: { 'content-type': 'application/rss+xml; charset=utf-8' } },
        );
      },
    });

    try {
      const realFeedService = createFeedService({
        repository: feedRepository,
        addressPolicy: { assertAllowed: async () => {} },
      });
      const realApp = createApp({
        config,
        logger: noopLogger,
        contentService: contentServiceFor(currentDatabase()),
        feedDiscoveryService,
        feedService: realFeedService,
        folderRepository,
        opmlService: createOpmlService({ feedRepository, folderRepository, feedService: realFeedService }),
        readingDataService: readingDataServiceFor(currentDatabase()),
        mediaService,
        readingService: createReadingService({ repository: createReadingRepository(currentDatabase().connection) }),
        revisionService: revisionServiceFor(currentDatabase()),
        searchService: createSearchService({ repository: createSearchRepository(currentDatabase().connection) }),
      });
      const document = `<opml version="2.0"><body><outline text="Tech"><outline text="Route Fixture" xmlUrl="http://${upstream.hostname}:${upstream.port}/feed.xml" /></outline></body></opml>`;
      const before = databaseCounts();

      const previewResponse = await realApp.request('/api/opml/preview', {
        method: 'POST',
        headers: { ...authorizedHeaders('real-preview-request'), 'content-type': 'application/json' },
        body: JSON.stringify({ document }),
      });
      const preview = opmlPreviewResponseSchema.parse(await previewResponse.json());
      expect(previewResponse.status).toBe(200);
      expect(preview.data.summary).toMatchObject({ folderCount: 1, candidateCount: 1 });
      expect(upstreamRequestCount).toBe(0);
      expect(databaseCounts()).toEqual(before);

      const importResponse = await realApp.request('/api/opml/import', {
        method: 'POST',
        headers: { ...authorizedHeaders('real-import-request'), 'content-type': 'application/json' },
        body: JSON.stringify({ document }),
      });
      const imported = opmlImportResponseSchema.parse(await importResponse.json());
      expect(importResponse.status).toBe(200);
      expect(imported.data.summary).toEqual({ createdCount: 1, duplicateCount: 0, failedCount: 0 });
      expect(upstreamRequestCount).toBe(1);
      expect(feedRepository.listFeeds()).toHaveLength(1);
      expect(folderRepository.listFolders().map((folder) => folder.name)).toEqual(['Tech']);
    } finally {
      await upstream.stop(true);
    }
  });

  test('preserves an imported nested folder through database reopen and public OPML export', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-opml-route-reopen-'));
    const databasePath = join(directory, 'feeds.sqlite');
    let upstreamRequestCount = 0;
    let upstream: ReturnType<typeof Bun.serve> | null = null;
    let firstDatabase: AgentCollabDatabase | null = null;
    let reopenedDatabase: AgentCollabDatabase | null = null;
    const failures: unknown[] = [];

    try {
      upstream = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        fetch: (request) => {
          if (new URL(request.url).pathname !== '/feed.xml') return new Response('not found', { status: 404 });
          upstreamRequestCount += 1;
          return new Response(
            '<rss version="2.0"><channel><title>Durable Feed</title><link>https://durable.example/articles</link><description>fixture</description></channel></rss>',
            { headers: { 'content-type': 'application/rss+xml; charset=utf-8' } },
          );
        },
      });
      firstDatabase = createDatabase({ path: databasePath });
      firstDatabase.initialize();
      const firstFeedRepository = createFeedRepository(firstDatabase.connection);
      const firstFolderRepository = createFolderRepository(firstDatabase.connection);
      const firstFeedService = createFeedService({
        repository: firstFeedRepository,
        addressPolicy: { assertAllowed: async () => {} },
      });
      const firstApp = createApp({
        config: { ...config, databasePath },
        logger: noopLogger,
        contentService: contentServiceFor(firstDatabase),
        feedDiscoveryService,
        feedService: firstFeedService,
        folderRepository: firstFolderRepository,
        opmlService: createOpmlService({
          feedRepository: firstFeedRepository,
          folderRepository: firstFolderRepository,
          feedService: firstFeedService,
        }),
        readingDataService: readingDataServiceFor(firstDatabase),
        mediaService,
        readingService: createReadingService({ repository: createReadingRepository(firstDatabase.connection) }),
        revisionService: revisionServiceFor(firstDatabase),
        searchService: createSearchService({ repository: createSearchRepository(firstDatabase.connection) }),
      });
      const fixtureUrl = `http://${upstream.hostname}:${upstream.port}/feed.xml`;
      const document = `<opml version="2.0"><body><outline text="Research"><outline text="AI"><outline text="Durable Feed" title="Durable Feed" type="rss" xmlUrl="${fixtureUrl}" htmlUrl="https://durable.example/articles" /></outline></outline></body></opml>`;

      const importResponse = await firstApp.request('/api/opml/import', {
        method: 'POST',
        headers: { ...authorizedHeaders('durable-import-request'), 'content-type': 'application/json' },
        body: JSON.stringify({ document }),
      });
      expect(importResponse.status).toBe(200);
      expect(opmlImportResponseSchema.parse(await importResponse.json()).data.summary).toEqual({
        createdCount: 1,
        duplicateCount: 0,
        failedCount: 0,
      });
      expect(upstreamRequestCount).toBe(1);

      firstDatabase.close();
      firstDatabase = null;

      reopenedDatabase = createDatabase({ path: databasePath });
      reopenedDatabase.initialize();
      const reopenedFeedRepository = createFeedRepository(reopenedDatabase.connection);
      const reopenedFolderRepository = createFolderRepository(reopenedDatabase.connection);
      const reopenedFeedService = createFeedService({ repository: reopenedFeedRepository });
      const reopenedApp = createApp({
        config: { ...config, databasePath },
        logger: noopLogger,
        contentService: contentServiceFor(reopenedDatabase),
        feedDiscoveryService,
        feedService: reopenedFeedService,
        folderRepository: reopenedFolderRepository,
        opmlService: createOpmlService({
          feedRepository: reopenedFeedRepository,
          folderRepository: reopenedFolderRepository,
          feedService: reopenedFeedService,
        }),
        readingDataService: readingDataServiceFor(reopenedDatabase),
        mediaService,
        readingService: createReadingService({ repository: createReadingRepository(reopenedDatabase.connection) }),
        revisionService: revisionServiceFor(reopenedDatabase),
        searchService: createSearchService({ repository: createSearchRepository(reopenedDatabase.connection) }),
      });

      const feedsResponse = await reopenedApp.request('/api/feeds', { headers: authorizedHeaders() });
      const feeds = feedListResponseSchema.parse(await feedsResponse.json()).data.feeds;
      const foldersResponse = await reopenedApp.request('/api/folders', { headers: authorizedHeaders() });
      const folders = folderListResponseSchema.parse(await foldersResponse.json()).data.folders;
      const research = folders.find((folder) => folder.name === 'Research');
      const ai = folders.find((folder) => folder.name === 'AI');

      expect(feedsResponse.status).toBe(200);
      expect(foldersResponse.status).toBe(200);
      expect(feeds).toHaveLength(1);
      expect(research?.parentId).toBeNull();
      expect(ai?.parentId).toBe(research?.id ?? null);
      expect(feeds[0]?.folderId).toBe(ai?.id ?? null);

      const exportResponse = await reopenedApp.request('/api/opml/export', { headers: authorizedHeaders() });
      const exported = opmlExportResponseSchema.parse(await exportResponse.json());
      expect(exportResponse.status).toBe(200);
      expect(parseOpmlDocument(exported.data.document).subscriptions).toMatchObject([
        {
          title: 'Durable Feed',
          xmlUrl: fixtureUrl,
          htmlUrl: 'https://durable.example/articles',
          folderPath: ['Research', 'AI'],
        },
      ]);
    } catch (error) {
      failures.push(error);
    }
    if (upstream !== null) {
      try {
        await upstream.stop(true);
      } catch (error) {
        failures.push(error);
      }
    }
    for (const openDatabase of [firstDatabase, reopenedDatabase]) {
      try {
        openDatabase?.close();
      } catch (error) {
        failures.push(error);
      }
    }
    try {
      rmSync(directory, { recursive: true, force: true });
    } catch (error) {
      failures.push(error);
    }
    if (failures.length === 1) throw failures[0];
    if (failures.length > 1) {
      throw new AggregateError(failures, 'Durable OPML route test and resource cleanup reported multiple failures');
    }
  });

  test('imports item results, rejects empty documents, and keeps request-scoped errors', async () => {
    const document = `<opml version="2.0"><body>
      <outline text="Kept"><outline text="First" xmlUrl="https://import.example/feed#first" /></outline>
      <outline text="Ignored"><outline text="Again" xmlUrl="https://import.example/feed#again" /></outline>
      <outline text="Invalid" xmlUrl="not a url" />
    </body></opml>`;
    const response = await app.request('/api/opml/import', {
      method: 'POST',
      headers: { ...authorizedHeaders('import-request'), 'content-type': 'application/json' },
      body: JSON.stringify({ document }),
    });
    const parsed = opmlImportResponseSchema.parse(await response.json());

    expect(response.status).toBe(200);
    expect(parsed.data.summary).toEqual({ createdCount: 1, duplicateCount: 1, failedCount: 1 });
    expect(parsed.data.items[1]?.feedId).toBe(parsed.data.items[0]?.feedId ?? '');
    expect(createCallCount).toBe(1);
    expect(
      folderRepository
        .listFolders()
        .map((folder) => folder.name)
        .sort(),
    ).toEqual(['Ignored', 'Kept']);

    const empty = await app.request('/api/opml/import', {
      method: 'POST',
      headers: { ...authorizedHeaders('empty-import-request'), 'content-type': 'application/json' },
      body: JSON.stringify({ document: '<opml version="2.0"><body></body></opml>' }),
    });
    expect(empty.status).toBe(422);
    expect(apiErrorResponseSchema.parse(await empty.json()).error).toMatchObject({
      code: 'OPML_NO_SUBSCRIPTIONS',
      requestId: 'empty-import-request',
    });
  });

  test('maps malformed JSON and invalid OPML to explicit errors', async () => {
    const malformed = await app.request('/api/opml/preview', {
      method: 'POST',
      headers: { ...authorizedHeaders('malformed-json-request'), 'content-type': 'application/json' },
      body: '{',
    });
    expect(malformed.status).toBe(400);
    expect(apiErrorResponseSchema.parse(await malformed.json()).error).toMatchObject({
      code: 'INVALID_REQUEST',
      requestId: 'malformed-json-request',
    });

    const invalidDocument = await app.request('/api/opml/preview', {
      method: 'POST',
      headers: { ...authorizedHeaders('invalid-opml-request'), 'content-type': 'application/json' },
      body: JSON.stringify({ document: '<opml><body>' }),
    });
    expect(invalidDocument.status).toBe(422);
    expect(apiErrorResponseSchema.parse(await invalidDocument.json()).error).toMatchObject({
      code: 'OPML_INVALID_DOCUMENT',
      requestId: 'invalid-opml-request',
    });

    const tooLarge = await app.request('/api/opml/preview', {
      method: 'POST',
      headers: { ...authorizedHeaders('large-opml-request'), 'content-type': 'application/json' },
      body: JSON.stringify({ document: 'x'.repeat(OPML_MAX_DOCUMENT_BYTES + 1) }),
    });
    expect(tooLarge.status).toBe(413);
    expect(apiErrorResponseSchema.parse(await tooLarge.json()).error).toMatchObject({
      code: 'OPML_DOCUMENT_TOO_LARGE',
      requestId: 'large-opml-request',
    });
  });

  test('exports deterministic OPML that round-trips through the server parser', async () => {
    persistFeed('https://export.example/root', undefined, 'root-feed');
    persistFeed('https://export.example/nested', ['Tech', 'News'], 'nested-feed');

    const firstResponse = await app.request('/api/opml/export', { headers: authorizedHeaders() });
    const first = opmlExportResponseSchema.parse(await firstResponse.json());
    const second = opmlExportResponseSchema.parse(
      await (await app.request('/api/opml/export', { headers: authorizedHeaders() })).json(),
    );

    expect(firstResponse.status).toBe(200);
    expect(second.data.document).toBe(first.data.document);
    expect(first.data.suggestedFileName).toMatch(/\.opml$/);
    expect(parseOpmlDocument(first.data.document).subscriptions).toMatchObject([
      { xmlUrl: 'https://export.example/root', folderPath: [] },
      { xmlUrl: 'https://export.example/nested', folderPath: ['Tech', 'News'] },
    ]);
  });

  test('refuses to export a document that would exceed the shared import limit', async () => {
    persistFeed('https://export.example/too-large', undefined, 'too-large-feed', 'x'.repeat(OPML_MAX_DOCUMENT_BYTES));

    const response = await app.request('/api/opml/export', {
      headers: authorizedHeaders('large-export-request'),
    });
    expect(response.status).toBe(422);
    expect(apiErrorResponseSchema.parse(await response.json()).error).toMatchObject({
      code: 'OPML_EXPORT_TOO_LARGE',
      requestId: 'large-export-request',
    });
  });

  test('lets unknown service errors reach the global error boundary', async () => {
    const unknownErrorService: OpmlService = {
      ...opmlService,
      preview: () => {
        throw new Error('unexpected preview failure');
      },
    };
    const failingApp = createApp({
      config,
      logger: noopLogger,
      contentService: contentServiceFor(currentDatabase()),
      feedDiscoveryService,
      feedService: createFeedService({ repository: feedRepository }),
      folderRepository,
      opmlService: unknownErrorService,
      readingDataService: readingDataServiceFor(currentDatabase()),
      mediaService,
      readingService: createReadingService({ repository: createReadingRepository(currentDatabase().connection) }),
      revisionService: revisionServiceFor(currentDatabase()),
      searchService: createSearchService({ repository: createSearchRepository(currentDatabase().connection) }),
    });

    const response = await failingApp.request('/api/opml/preview', {
      method: 'POST',
      headers: { ...authorizedHeaders('unknown-error-request'), 'content-type': 'application/json' },
      body: JSON.stringify({ document: '<opml version="2.0"><body></body></opml>' }),
    });
    expect(response.status).toBe(500);
    expect(apiErrorResponseSchema.parse(await response.json()).error).toMatchObject({
      code: 'INTERNAL_SERVER_ERROR',
      requestId: 'unknown-error-request',
    });
  });
});
