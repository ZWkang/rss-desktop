import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { apiErrorResponseSchema, mediaCacheResponseSchema } from '@agent-collab/contracts';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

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
import { createMediaCache } from '../media/cache';
import { createMediaService } from '../media/service';
import { createOpmlService } from '../opml/service';
import { createReadingService } from '../reading/service';
import { createReadingDataService } from '../reading-data/service';
import { createRevisionService } from '../revision/service';
import { createSearchService } from '../search/service';
import type { App, ServerConfig } from '../types';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const noop = (): void => {};
const noopLogger: Logger = { debug: noop, info: noop, warn: noop, error: noop, child: () => noopLogger };

let database: AgentCollabDatabase;
let fixture: Bun.Server<undefined>;
let directory: string;
let app: App;
let imageUrl: string;
let requestCount: number;

beforeEach(() => {
  requestCount = 0;
  directory = mkdtempSync(join(tmpdir(), 'agent-collab-media-route-'));
  database = createDatabase({ path: ':memory:' });
  database.initialize();
  fixture = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: () => {
      requestCount += 1;
      return new Response(PNG, { headers: { 'content-type': 'image/png' } });
    },
  });
  imageUrl = `http://${fixture.hostname}:${fixture.port}/image`;
  const config: ServerConfig = {
    host: '127.0.0.1',
    port: 0,
    environment: 'test',
    serviceName: '@agent-collab/server',
    serviceVersion: '0.1.0',
    databasePath: ':memory:',
    mediaCachePath: directory,
  };
  const feedRepository = createFeedRepository(database.connection);
  const folderRepository = createFolderRepository(database.connection);
  const feedService = createFeedService({ repository: feedRepository });
  app = createApp({
    config,
    logger: noopLogger,
    contentService: createContentService({ repository: createContentRepository(database.connection) }),
    feedDiscoveryService: createFeedDiscoveryService(),
    feedService,
    folderRepository,
    mediaService: createMediaService({
      cache: createMediaCache({ directory }),
      addressPolicy: { assertAllowed: async () => {} },
    }),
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
  await fixture.stop(true);
  database.close();
  rmSync(directory, { recursive: true, force: true });
});

describe('/api/media', () => {
  test('serves validated binary media from cache and exposes cache controls', async () => {
    const first = await app.request(`/api/media?url=${encodeURIComponent(imageUrl)}`);
    expect(first.status).toBe(200);
    expect(first.headers.get('content-type')).toBe('image/png');
    expect(new Uint8Array(await first.arrayBuffer())).toEqual(PNG);

    const second = await app.request(`/api/media?url=${encodeURIComponent(imageUrl)}`);
    expect(second.status).toBe(200);
    expect(requestCount).toBe(1);

    const status = mediaCacheResponseSchema.parse(await (await app.request('/api/media/cache')).json());
    expect(status.data).toMatchObject({ byteCount: PNG.byteLength, entryCount: 1, maxByteCount: 1_073_741_824 });

    const cleared = mediaCacheResponseSchema.parse(
      await (await app.request('/api/media/cache', { method: 'DELETE' })).json(),
    );
    expect(cleared.data).toEqual({ byteCount: 0, entryCount: 0, maxByteCount: 1_073_741_824 });
  });

  test('returns explicit request-scoped errors for missing and blocked URLs', async () => {
    const missing = await app.request('/api/media', { headers: { 'x-request-id': 'missing-media-url' } });
    expect(missing.status).toBe(400);
    expect(apiErrorResponseSchema.parse(await missing.json()).error).toMatchObject({
      code: 'INVALID_REQUEST',
      requestId: 'missing-media-url',
    });

    const blocked = await app.request(`/api/media?url=${encodeURIComponent('file:///tmp/image.png')}`, {
      headers: { 'x-request-id': 'blocked-media-url' },
    });
    expect(blocked.status).toBe(403);
    expect(apiErrorResponseSchema.parse(await blocked.json()).error).toMatchObject({
      code: 'MEDIA_URL_BLOCKED',
      requestId: 'blocked-media-url',
    });
  });
});
