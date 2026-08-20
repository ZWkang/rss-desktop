import {
  apiErrorResponseSchema,
  healthResponseSchema,
  serviceIndexResponseSchema,
  tagListResponseSchema,
} from '@agent-collab/contracts';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { createApp } from './app';
import { createContentService } from './content/service';
import { createDatabase, type AgentCollabDatabase } from './db/client';
import { createContentRepository } from './db/content-repository';
import { createFeedRepository } from './db/feed-repository';
import { createFolderRepository, type FolderRepository } from './db/folder-repository';
import { createReadingRepository } from './db/reading-repository';
import { createReadingDataRepository } from './db/reading-data-repository';
import { createRevisionRepository } from './db/revision-repository';
import { createSearchRepository } from './db/search-repository';
import { createTagRepository } from './db/tag-repository';
import { createFeedDiscoveryService } from './feed/discovery-service';
import { createFeedService, type FeedService } from './feed/service';
import { normalizeFeedUrl } from './feed/fetcher';
import type { Logger } from './lib/logger';
import type { MediaService } from './media/service';
import { createOpmlService, type OpmlService } from './opml/service';
import { createReadingService, type ReadingService } from './reading/service';
import { createReadingDataService } from './reading-data/service';
import { createRevisionService } from './revision/service';
import { createSearchService } from './search/service';
import { createTagService } from './tag/service';
import type { AdvancedSearchService } from './advanced-search/service';
import { createDuplicateGroupService, type DuplicateGroupService } from './duplicate/service';
import type { ServerConfig } from './types';

const testConfig: ServerConfig = {
  host: '127.0.0.1',
  port: 0,
  environment: 'test',
  serviceName: '@agent-collab/server',
  serviceVersion: '0.1.0',
  databasePath: ':memory:',
  mediaCachePath: '/tmp/agent-collab-test-media-cache',
};

const noop = (): void => {};
const noopLogger: Logger = {
  debug: noop,
  info: noop,
  warn: noop,
  error: noop,
  child: () => noopLogger,
};

let database: AgentCollabDatabase;
let feedService: FeedService;
let folderRepository: FolderRepository;
let opmlService: OpmlService;
let readingService: ReadingService;
const mediaService: MediaService = {
  get: async () => {
    throw new Error('Media is not requested by app index tests');
  },
  getCacheStatus: async () => ({ byteCount: 0, entryCount: 0, maxByteCount: 1_073_741_824 }),
  clearCache: async () => ({ byteCount: 0, entryCount: 0, maxByteCount: 1_073_741_824 }),
};

beforeAll(() => {
  database = createDatabase({ path: ':memory:' });
  database.initialize();
  const feedRepository = createFeedRepository(database.connection);
  folderRepository = createFolderRepository(database.connection);
  feedService = createFeedService({ repository: feedRepository });
  opmlService = createOpmlService({ feedRepository, folderRepository, feedService });
  readingService = createReadingService({ repository: createReadingRepository(database.connection) });
});

afterAll(() => database.close());

function createTestApp(
  config: ServerConfig = testConfig,
  advancedSearchService?: AdvancedSearchService,
  duplicateGroupService?: DuplicateGroupService,
) {
  return createApp({
    config,
    logger: noopLogger,
    contentService: createContentService({ repository: createContentRepository(database.connection) }),
    feedDiscoveryService: createFeedDiscoveryService(),
    feedService,
    folderRepository,
    mediaService,
    opmlService,
    readingDataService: createReadingDataService({
      repository: createReadingDataRepository(database.connection, { normalizeFeedUrl }),
      normalizeFeedUrl,
    }),
    readingService,
    revisionService: createRevisionService({
      repository: createRevisionRepository(database.connection),
    }),
    searchService: createSearchService({ repository: createSearchRepository(database.connection) }),
    advancedSearchService,
    tagService: createTagService({ repository: createTagRepository(database.connection) }),
    duplicateGroupService,
  });
}

describe('createApp', () => {
  test('lists only real endpoints in the service index', async () => {
    const response = await createTestApp().request('/', {
      headers: { 'x-request-id': 'root-request' },
    });
    const parsed = serviceIndexResponseSchema.parse(await response.json());

    expect(response.status).toBe(200);
    expect(parsed.data.endpoints).toEqual([
      '/api',
      '/api/health',
      '/api/events',
      '/api/feed-discovery',
      '/api/feeds',
      '/api/feeds/:feedId/delete-preview',
      '/api/feeds/:feedId',
      '/api/entries',
      '/api/entries/:entryId/content',
      '/api/entries/:entryId/content/extraction',
      '/api/entries/:entryId/revisions',
      '/api/entries/:entryId/revisions/:revisionId',
      '/api/tags',
      '/api/tags/:tagId',
      '/api/entries/:entryId/tags',
      '/api/entries/:entryId/tags/commands',
      '/api/entries/tags/batch-commands',
      '/api/feeds/:feedId/default-tags',
      '/api/feeds/:feedId/default-tags/commands',
      '/api/feeds/:feedId/default-tags/backfill/preview',
      '/api/feeds/:feedId/default-tags/backfill',
      '/api/folders',
      '/api/folders/:folderId',
      '/api/feeds/:feedId/folder',
      '/api/media',
      '/api/opml/preview',
      '/api/opml/import',
      '/api/opml/export',
      '/api/reading-data/preview',
      '/api/reading-data/restore',
      '/api/reading-data/export',
      '/api/reading/entries',
      '/api/reading/counts',
      '/api/reading/scope-unread-count',
      '/api/reading/scope-commands/preview',
      '/api/reading/scope-commands',
      '/api/reading/entries/batch-commands',
      '/api/reading/entries/:entryId/commands',
      '/api/reading/entries/:entryId/position',
      '/api/reading/scope-position',
      '/api/reading/anchor-window',
      '/api/reading/search',
    ]);
    expect(parsed.data.requestId).toBe('root-request');
  });

  test('lists only real API endpoint groups', async () => {
    const response = await createTestApp().request('/api');
    const parsed = serviceIndexResponseSchema.parse(await response.json());

    expect(response.status).toBe(200);
    expect(parsed.data.endpoints).toEqual([
      '/api/health',
      '/api/events',
      '/api/feed-discovery',
      '/api/feeds',
      '/api/feeds/:feedId/delete-preview',
      '/api/feeds/:feedId',
      '/api/entries',
      '/api/entries/:entryId/content',
      '/api/entries/:entryId/content/extraction',
      '/api/entries/:entryId/revisions',
      '/api/entries/:entryId/revisions/:revisionId',
      '/api/tags',
      '/api/tags/:tagId',
      '/api/entries/:entryId/tags',
      '/api/entries/:entryId/tags/commands',
      '/api/entries/tags/batch-commands',
      '/api/feeds/:feedId/default-tags',
      '/api/feeds/:feedId/default-tags/commands',
      '/api/feeds/:feedId/default-tags/backfill/preview',
      '/api/feeds/:feedId/default-tags/backfill',
      '/api/folders',
      '/api/folders/:folderId',
      '/api/feeds/:feedId/folder',
      '/api/media',
      '/api/opml/preview',
      '/api/opml/import',
      '/api/opml/export',
      '/api/reading-data/preview',
      '/api/reading-data/restore',
      '/api/reading-data/export',
      '/api/reading/entries',
      '/api/reading/counts',
      '/api/reading/scope-unread-count',
      '/api/reading/scope-commands/preview',
      '/api/reading/scope-commands',
      '/api/reading/entries/batch-commands',
      '/api/reading/entries/:entryId/commands',
      '/api/reading/entries/:entryId/position',
      '/api/reading/scope-position',
      '/api/reading/anchor-window',
      '/api/reading/search',
    ]);
  });

  test('mounts the Tag service on the production API route tree', async () => {
    const response = await createTestApp().request('/api/tags');
    const parsed = tagListResponseSchema.parse(await response.json());

    expect(response.status).toBe(200);
    expect(parsed.data.tags).toEqual([]);
  });

  test('registers advanced search status and rebuild only when the advanced service is mounted', async () => {
    const advancedSearchService: AdvancedSearchService = {
      queryEntries: async () => {
        throw new Error('Advanced query is not requested by the service index test');
      },
      getStatus: () => {
        throw new Error('Advanced status is not requested by the service index test');
      },
      rebuild: async () => {
        throw new Error('Advanced rebuild is not requested by the service index test');
      },
    };
    const root = serviceIndexResponseSchema.parse(
      await (await createTestApp(testConfig, advancedSearchService).request('/')).json(),
    );
    const api = serviceIndexResponseSchema.parse(
      await (await createTestApp(testConfig, advancedSearchService).request('/api')).json(),
    );

    expect(root.data.endpoints).toContain('/api/reading/search/status');
    expect(root.data.endpoints).toContain('/api/reading/search/rebuild');
    expect(api.data.endpoints).toContain('/api/reading/search/status');
    expect(api.data.endpoints).toContain('/api/reading/search/rebuild');
  });

  test('registers duplicate group list, status, and rebuild only when the service is mounted', async () => {
    const duplicateGroupService = createDuplicateGroupService({ connection: database.connection });
    const root = serviceIndexResponseSchema.parse(
      await (await createTestApp(testConfig, undefined, duplicateGroupService).request('/')).json(),
    );
    const api = serviceIndexResponseSchema.parse(
      await (await createTestApp(testConfig, undefined, duplicateGroupService).request('/api')).json(),
    );

    for (const endpoint of ['/api/duplicate-groups', '/api/duplicate-groups/status', '/api/duplicate-groups/rebuild']) {
      expect(root.data.endpoints).toContain(endpoint);
      expect(api.data.endpoints).toContain(endpoint);
    }
  });

  test('responds to health checks with real configuration and request context', async () => {
    const response = await createTestApp().request('/api/health', {
      headers: { 'x-request-id': 'health-request' },
    });
    const parsed = healthResponseSchema.parse(await response.json());

    expect(response.status).toBe(200);
    expect(response.headers.get('x-request-id')).toBe('health-request');
    expect(parsed.data.environment).toBe('test');
    expect(parsed.data.serviceName).toBe('@agent-collab/server');
    expect(parsed.data.requestId).toBe('health-request');
    expect(parsed.data.uptimeMs).toBeGreaterThanOrEqual(0);
  });

  test('requires the per-launch bearer token when local API authentication is configured', async () => {
    const protectedApp = createTestApp({ ...testConfig, localApiToken: 'desktop-launch-token' });

    const missingTokenResponse = await protectedApp.request('/api/health');
    const missingTokenError = apiErrorResponseSchema.parse(await missingTokenResponse.json());
    expect(missingTokenResponse.status).toBe(401);
    expect(missingTokenError.error.code).toBe('UNAUTHORIZED');

    const authenticatedResponse = await protectedApp.request('/api/health', {
      headers: { authorization: 'Bearer desktop-launch-token' },
    });
    expect(authenticatedResponse.status).toBe(200);
  });

  test('returns an explicit structured not found response', async () => {
    const response = await createTestApp().request('/missing');
    const parsed = apiErrorResponseSchema.parse(await response.json());

    expect(response.status).toBe(404);
    expect(parsed.error.code).toBe('NOT_FOUND');
    expect(parsed.error.message).toBe('Route not found: GET /missing');
  });
});
