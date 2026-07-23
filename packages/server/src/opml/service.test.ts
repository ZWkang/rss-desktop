import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { CreateFeedResponse } from '@agent-collab/contracts';

import { createDatabase, type AgentCollabDatabase } from '../db/client';
import { createFeedRepository, type FeedRepository } from '../db/feed-repository';
import { createFolderRepository, type FolderRepository } from '../db/folder-repository';
import type { FeedAddressPolicy } from '../feed/fetcher';
import { createFeedService, FeedServiceError, type FeedService } from '../feed/service';
import { createOpmlService, type OpmlService } from './service';
import { parseOpmlDocument } from './document';

const allowFixtureAddress: FeedAddressPolicy = { assertAllowed: async () => {} };

let database: AgentCollabDatabase;
let server: Bun.Server<undefined> | undefined;
let feedRepository: FeedRepository;
let folderRepository: FolderRepository;
let opmlService: OpmlService;
let baseUrl: string;
let requestCount: number;
let databaseInitialized = false;

function feedResponse(title: string): Response {
  return new Response(`
    <rss version="2.0"><channel><title>${title}</title><link>https://example.com</link><description>x</description>
      <item><guid>${title}-1</guid><title>Item</title><link>https://example.com/1</link><description>Body</description></item>
    </channel></rss>
  `);
}

beforeEach(() => {
  requestCount = 0;
  database = createDatabase({ path: ':memory:' });
  database.initialize();
  databaseInitialized = true;
  baseUrl = 'https://feeds.example.test';
  feedRepository = createFeedRepository(database.connection);
  folderRepository = createFolderRepository(database.connection);
  const repositoryFeedService = createFeedService({ repository: feedRepository, addressPolicy: allowFixtureAddress });
  const previewFeedService: FeedService = {
    ...repositoryFeedService,
    createFeed: async () => {
      throw new Error('OPML preview must not invoke FeedService.createFeed');
    },
  };
  opmlService = createOpmlService({ feedRepository, folderRepository, feedService: previewFeedService });
});

function startFixtureServer(): void {
  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: (request) => {
      requestCount += 1;
      const url = new URL(request.url);
      if (url.pathname === '/feed-a') {
        return feedResponse('Feed A');
      }
      if (url.pathname === '/feed-b') {
        return feedResponse('Feed B');
      }
      if (url.pathname === '/broken') {
        return new Response('unavailable', { status: 503 });
      }
      return new Response('not found', { status: 404 });
    },
  });
  baseUrl = `http://${server.hostname}:${server.port}`;
  const feedService = createFeedService({ repository: feedRepository, addressPolicy: allowFixtureAddress });
  opmlService = createOpmlService({ feedRepository, folderRepository, feedService });
}

afterEach(async () => {
  await server?.stop(true);
  server = undefined;
  if (databaseInitialized) {
    database.close();
    databaseInitialized = false;
  }
});

function mixedDocument(): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
  <opml version="2.0"><head><title>Import</title></head><body>
    <outline text="Tech">
      <outline text="News">
        <outline text="A" title="A" type="rss" xmlUrl="${baseUrl}/feed-a" htmlUrl="https://example.com/a" />
        <outline text="Again" xmlUrl="${baseUrl}/feed-a" />
      </outline>
    </outline>
    <outline text="Broken" xmlUrl="${baseUrl}/broken" />
    <outline text="Invalid" xmlUrl="not a url" />
    <outline text="Root" xmlUrl="${baseUrl}/feed-b" />
  </body></opml>`;
}

function serviceWithCreateFeed(createFeed: FeedService['createFeed']): OpmlService {
  const baseService = createFeedService({ repository: feedRepository, addressPolicy: allowFixtureAddress });
  return createOpmlService({
    feedRepository,
    folderRepository,
    feedService: { ...baseService, createFeed },
  });
}

function persistStubFeed(
  url: string,
  folderPath: readonly string[] | undefined,
  id: string,
): CreateFeedResponse['data'] {
  const now = Date.now();
  const feed = feedRepository.createFeed(
    {
      id,
      url,
      siteUrl: null,
      title: id,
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

describe('opml service preview', () => {
  test('reports every empty folder path without network or database writes', () => {
    const preview = opmlService.preview(`<opml version="2.0"><body>
      <outline text="Empty" />
      <outline text="Parent"><outline text="Child" /></outline>
    </body></opml>`);

    expect(preview.folderPaths).toEqual([['Empty'], ['Parent'], ['Parent', 'Child']]);
    expect(preview.summary).toEqual({
      folderCount: 3,
      subscriptionCount: 0,
      candidateCount: 0,
      duplicateCount: 0,
      invalidCount: 0,
    });
    expect(requestCount).toBe(0);
    expect(feedRepository.listFeeds()).toEqual([]);
    expect(folderRepository.listFolders()).toEqual([]);
  });

  test('marks later same-document normalized URL occurrences as duplicates without an existing feed id', () => {
    const preview = opmlService.preview(`<opml version="2.0"><body>
      <outline text="First" xmlUrl="${baseUrl}/feed-a#first" />
      <outline text="Later" xmlUrl="${baseUrl}/feed-a#later" />
    </body></opml>`);

    expect(preview.summary).toEqual({
      folderCount: 0,
      subscriptionCount: 2,
      candidateCount: 1,
      duplicateCount: 1,
      invalidCount: 0,
    });
    expect(preview.items).toMatchObject([
      { title: 'First', status: 'candidate', existingFeedId: null },
      { title: 'Later', status: 'duplicate', existingFeedId: null },
    ]);
    expect(requestCount).toBe(0);
    expect(feedRepository.listFeeds()).toEqual([]);
    expect(folderRepository.listFolders()).toEqual([]);
  });

  test('classifies candidate/duplicate/invalid without network or writes', () => {
    const document = mixedDocument();
    const preview = opmlService.preview(document);

    expect(requestCount).toBe(0);
    expect(feedRepository.listFeeds()).toEqual([]);
    expect(folderRepository.listFolders()).toEqual([]);
    expect(preview.summary).toEqual({
      folderCount: 2,
      subscriptionCount: 5,
      candidateCount: 3,
      duplicateCount: 1,
      invalidCount: 1,
    });
    expect(preview.items[0]?.status).toBe('candidate');
    expect(preview.items.find((item) => item.title === 'Again')).toMatchObject({
      status: 'duplicate',
      existingFeedId: null,
    });
    expect(preview.items.find((item) => item.title === 'Invalid')?.status).toBe('invalid');
  });

  test('keeps an empty xmlUrl as an invalid preview item without network or writes', () => {
    const preview = opmlService.preview('<opml version="2.0"><body><outline text="Empty" xmlUrl="" /></body></opml>');
    expect(preview.summary).toEqual({
      folderCount: 0,
      subscriptionCount: 1,
      candidateCount: 0,
      duplicateCount: 0,
      invalidCount: 1,
    });
    expect(preview.items[0]).toMatchObject({ status: 'invalid', xmlUrl: null, existingFeedId: null });
    expect(requestCount).toBe(0);
    expect(feedRepository.listFeeds()).toEqual([]);
    expect(folderRepository.listFolders()).toEqual([]);
  });

  test('marks a url already in the database as duplicate with its existing feed id', () => {
    const now = Date.now();
    const created = feedRepository.createFeed(
      {
        id: 'existing-feed',
        url: `${baseUrl}/feed-a`,
        siteUrl: null,
        title: 'Existing',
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
      { validators: { etag: null, lastModified: null } },
    );

    const preview = opmlService.preview(`<opml version="2.0"><body>
      <outline text="A" xmlUrl="${baseUrl}/feed-a" /></body></opml>`);
    expect(preview.items[0]?.status).toBe('duplicate');
    expect(preview.items[0]?.existingFeedId).toBe(created.feed.id);
  });
});

describe('opml service import', () => {
  test('creates a confirmed folder-only hierarchy without invoking FeedService', async () => {
    const result = await opmlService.import(`<opml version="2.0"><body>
      <outline text="Empty" />
      <outline text="Parent"><outline text="Child" /></outline>
    </body></opml>`);

    expect(result).toEqual({
      summary: { createdCount: 0, duplicateCount: 0, failedCount: 0 },
      folderPaths: [['Empty'], ['Parent'], ['Parent', 'Child']],
      items: [],
    });
    expect(
      folderRepository
        .listFolders()
        .map((folder) => folder.name)
        .sort(),
    ).toEqual(['Child', 'Empty', 'Parent']);
    expect(feedRepository.listFeeds()).toEqual([]);
  });

  test('keeps every confirmed folder when its Feed creation fails', async () => {
    const failingService = serviceWithCreateFeed(async () => {
      throw new FeedServiceError('FEED_FETCH_FAILED', 'temporary upstream failure');
    });

    const result = await failingService.import(`<opml version="2.0"><body>
      <outline text="Empty" />
      <outline text="Failed"><outline text="A" xmlUrl="https://failure.example/feed" /></outline>
    </body></opml>`);

    expect(result.folderPaths).toEqual([['Empty'], ['Failed']]);
    expect(result.summary).toEqual({ createdCount: 0, duplicateCount: 0, failedCount: 1 });
    expect(
      folderRepository
        .listFolders()
        .map((folder) => folder.name)
        .sort(),
    ).toEqual(['Empty', 'Failed']);
  });

  test('persists entries from a newly imported subscription as unread', async () => {
    const importingService = serviceWithCreateFeed(async (request, options) => {
      const now = Date.now();
      const feedId = 'imported-feed';
      const feed = feedRepository.createFeed(
        {
          id: feedId,
          url: request.url,
          siteUrl: null,
          title: 'Imported feed',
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
        [
          {
            id: 'imported-entry',
            feedId,
            sourceKey: 'imported-entry',
            url: 'https://example.com/imported-entry',
            title: 'Imported entry',
            author: null,
            summary: null,
            contentHtml: null,
            contentText: null,
            publishedAtMs: now,
            updatedAtMs: null,
            createdAtMs: now,
          },
        ],
        { folderPath: options?.folderPath, validators: { etag: null, lastModified: null } },
      ).feed;
      return {
        feed,
        status: 'updated',
        checkedAtMs: now,
        insertedEntryCount: 1,
        revisedEntryCount: 0,
        unchangedEntryCount: 0,
        ruleEvaluationStatus: 'pending',
      };
    });

    const result = await importingService.import(`<opml version="2.0"><body>
      <outline text="Imported" xmlUrl="https://import.example/feed" />
    </body></opml>`);

    expect(result.summary).toEqual({ createdCount: 1, duplicateCount: 0, failedCount: 0 });
    expect(
      database.connection
        .query<{ entry_id: string; read_at_ms: number | null }, []>(
          "SELECT entry_id, read_at_ms FROM entry_reading_states WHERE entry_id = 'imported-entry'",
        )
        .get(),
    ).toEqual({ entry_id: 'imported-entry', read_at_ms: null });
  });

  test('imports mixed results sequentially and persists created feeds and folders', async () => {
    startFixtureServer();
    const result = await opmlService.import(mixedDocument());

    expect(result.summary).toEqual({ createdCount: 2, duplicateCount: 1, failedCount: 2 });
    const created = result.items.filter((item) => item.status === 'created');
    expect(created.map((item) => item.folderPath)).toEqual([['Tech', 'News'], []]);

    const feeds = feedRepository.listFeeds();
    expect(feeds).toHaveLength(2);
    const folderNames = folderRepository
      .listFolders()
      .map((folder) => folder.name)
      .sort();
    expect(folderNames).toEqual(['News', 'Tech']);

    const feedA = feeds.find((feed) => feed.title === 'Feed A');
    expect(feedA?.folderId).not.toBeNull();
    expect(result.items[1]).toMatchObject({ status: 'duplicate', feedId: result.items[0]?.feedId });
  });

  test('rejects a valid but empty document', async () => {
    await expect(opmlService.import('<opml version="2.0"><head/><body></body></opml>')).rejects.toMatchObject({
      code: 'OPML_NO_SUBSCRIPTIONS',
    });
    expect(feedRepository.listFeeds()).toEqual([]);
    expect(folderRepository.listFolders()).toEqual([]);
  });

  test('re-importing an existing URL keeps the feed placement while persisting confirmed folders', async () => {
    let createCallCount = 0;
    const importingService = serviceWithCreateFeed(async (request, options) => {
      createCallCount += 1;
      return persistStubFeed(request.url, options?.folderPath, 'existing-feed');
    });
    const first = await importingService.import(`<opml version="2.0"><body>
      <outline text="Original"><outline text="A" xmlUrl="${baseUrl}/feed-a" /></outline>
    </body></opml>`);
    expect(first.summary.createdCount).toBe(1);
    const feedId = first.items[0]?.feedId;
    const originalFolderId = feedRepository.getFeed(feedId ?? '')?.folderId;

    const second = await importingService.import(`<opml version="2.0"><body>
      <outline text="Imported Elsewhere"><outline text="A" xmlUrl="${baseUrl}/feed-a" /></outline>
    </body></opml>`);
    expect(second.summary).toEqual({ createdCount: 0, duplicateCount: 1, failedCount: 0 });
    expect(second.items[0]?.feedId).toBe(feedId ?? '');
    expect(feedRepository.getFeed(feedId ?? '')?.folderId).toBe(originalFolderId ?? null);
    expect(
      folderRepository
        .listFolders()
        .map((folder) => folder.name)
        .sort(),
    ).toEqual(['Imported Elsewhere', 'Original']);
    expect(createCallCount).toBe(1);
  });

  test('maps a canonical redirect duplicate to the existing feed after persisting its confirmed folder', async () => {
    let createCallCount = 0;
    const duplicateService = serviceWithCreateFeed(async () => {
      createCallCount += 1;
      throw new FeedServiceError('FEED_ALREADY_EXISTS', 'canonical URL is already subscribed', 'canonical-feed');
    });

    const result = await duplicateService.import(`<opml version="2.0"><body>
      <outline text="Imported"><outline text="A" xmlUrl="https://redirect.example/feed" /></outline>
      <outline text="Again" xmlUrl="https://redirect.example/feed#again" />
    </body></opml>`);

    expect(result.summary).toEqual({ createdCount: 0, duplicateCount: 2, failedCount: 0 });
    expect(result.items).toMatchObject([
      { status: 'duplicate', feedId: 'canonical-feed' },
      { status: 'duplicate', feedId: 'canonical-feed' },
    ]);
    expect(createCallCount).toBe(1);
    expect(folderRepository.listFolders().map((folder) => folder.name)).toEqual(['Imported']);
  });

  test('keeps the first same-URL folder position after failure and retries only on a new import request', async () => {
    let attempts = 0;
    const retryingService = serviceWithCreateFeed(async (request, options) => {
      attempts += 1;
      if (attempts === 1) {
        throw new FeedServiceError('FEED_FETCH_FAILED', 'temporary upstream failure');
      }
      return persistStubFeed(request.url, options?.folderPath, 'retried-feed');
    });

    const result = await retryingService.import(`<opml version="2.0"><body>
      <outline text="First"><outline text="A" xmlUrl="https://retry.example/feed#first" /></outline>
      <outline text="Second"><outline text="A again" xmlUrl="https://retry.example/feed#later" /></outline>
    </body></opml>`);

    expect(attempts).toBe(1);
    expect(result.summary).toEqual({ createdCount: 0, duplicateCount: 1, failedCount: 1 });
    expect(result.items).toMatchObject([
      { status: 'failed', feedId: null, error: { code: 'FEED_FETCH_FAILED' } },
      { status: 'duplicate', feedId: null, error: null },
    ]);
    expect(
      folderRepository
        .listFolders()
        .map((folder) => folder.name)
        .sort(),
    ).toEqual(['First', 'Second']);

    const recovered = await retryingService.import(`<opml version="2.0"><body>
      <outline text="First"><outline text="A" xmlUrl="https://retry.example/feed#first" /></outline>
      <outline text="Second"><outline text="A again" xmlUrl="https://retry.example/feed#later" /></outline>
    </body></opml>`);
    expect(attempts).toBe(2);
    expect(recovered.summary).toEqual({ createdCount: 1, duplicateCount: 1, failedCount: 0 });
    expect(recovered.items).toMatchObject([
      { status: 'created', feedId: 'retried-feed', error: null },
      { status: 'duplicate', feedId: 'retried-feed', error: null },
    ]);
    expect(
      folderRepository
        .listFolders()
        .map((folder) => folder.name)
        .sort(),
    ).toEqual(['First', 'Second']);
  });

  test('awaits each create before starting the next item', async () => {
    const events: string[] = [];
    let nextId = 0;
    const sequentialService = serviceWithCreateFeed(async (request, options) => {
      events.push(`start:${request.url}`);
      await Promise.resolve();
      events.push(`end:${request.url}`);
      nextId += 1;
      return persistStubFeed(request.url, options?.folderPath, `sequential-${nextId}`);
    });

    await sequentialService.import(`<opml version="2.0"><body>
      <outline text="A" xmlUrl="https://sequential.example/a" />
      <outline text="B" xmlUrl="https://sequential.example/b" />
    </body></opml>`);

    expect(events).toEqual([
      'start:https://sequential.example/a',
      'end:https://sequential.example/a',
      'start:https://sequential.example/b',
      'end:https://sequential.example/b',
    ]);
  });

  test('rethrows unknown create errors instead of converting them to item failures', async () => {
    const unknownError = new Error('database connection lost');
    const failingService = serviceWithCreateFeed(async () => {
      throw unknownError;
    });

    await expect(
      failingService.import(
        '<opml version="2.0"><body><outline text="A" xmlUrl="https://unknown.example/feed" /></body></opml>',
      ),
    ).rejects.toBe(unknownError);
  });

  test('rethrows impossible create-service errors instead of converting them to item failures', async () => {
    const malformedDuplicate = new FeedServiceError('FEED_ALREADY_EXISTS', 'missing existing feed id');
    const failingService = serviceWithCreateFeed(async () => {
      throw malformedDuplicate;
    });

    await expect(
      failingService.import(
        '<opml version="2.0"><body><outline text="A" xmlUrl="https://unknown.example/feed" /></body></opml>',
      ),
    ).rejects.toBe(malformedDuplicate);
  });
});

describe('opml service export', () => {
  test('exports every stored empty folder and round-trips the complete hierarchy', () => {
    folderRepository.getOrCreateFolderPath(['Z Empty']);
    folderRepository.getOrCreateFolderPath(['Parent', 'Child']);
    folderRepository.getOrCreateFolderPath(['A & B']);

    const first = opmlService.export().document;
    const second = opmlService.export().document;
    expect(first).toBe(second);
    expect(parseOpmlDocument(first).folderPaths).toEqual([['A & B'], ['Parent'], ['Parent', 'Child'], ['Z Empty']]);
  });

  test('produces a deterministic document that round-trips to an equivalent tree', () => {
    persistStubFeed(`${baseUrl}/feed-a`, ['Tech', 'News'], 'feed-a');
    persistStubFeed(`${baseUrl}/feed-b`, undefined, 'feed-b');
    const exported = opmlService.export();

    expect(exported.suggestedFileName).toMatch(/\.opml$/);
    expect(opmlService.export().document).toBe(exported.document);

    const reparsed = parseOpmlDocument(exported.document);
    const byUrl = reparsed.subscriptions
      .map((sub) => ({ xmlUrl: sub.xmlUrl, folderPath: sub.folderPath }))
      .sort((a, b) => a.xmlUrl.localeCompare(b.xmlUrl));
    expect(byUrl).toEqual(
      [
        { xmlUrl: `${baseUrl}/feed-a`, folderPath: ['Tech', 'News'] },
        { xmlUrl: `${baseUrl}/feed-b`, folderPath: [] },
      ].sort((a, b) => a.xmlUrl.localeCompare(b.xmlUrl)),
    );
  });

  test('exports valid empty OPML when there are no subscriptions', () => {
    const exported = opmlService.export();
    expect(parseOpmlDocument(exported.document).subscriptions).toEqual([]);
  });

  test('rejects a missing export folder instead of silently moving its feed to the root', () => {
    persistStubFeed(`${baseUrl}/feed-a`, undefined, 'feed-a');
    database.connection.run('PRAGMA foreign_keys = OFF');
    database.connection.query('UPDATE feeds SET folder_id = ? WHERE id = ?').run('missing-folder', 'feed-a');
    database.connection.run('PRAGMA foreign_keys = ON');

    expect(() => opmlService.export()).toThrow('feed references a missing folder');
  });

  test('rejects a cyclic export hierarchy instead of returning a partial folder path', () => {
    persistStubFeed(`${baseUrl}/feed-a`, ['Parent', 'Child'], 'feed-a');
    const folders = folderRepository.listFolders();
    const parent = folders.find((folder) => folder.name === 'Parent');
    const child = folders.find((folder) => folder.name === 'Child');
    expect(parent).toBeDefined();
    expect(child).toBeDefined();
    database.connection.query('UPDATE folders SET parent_id = ? WHERE id = ?').run(child?.id ?? '', parent?.id ?? '');

    expect(() => opmlService.export()).toThrow('folder hierarchy contains a cycle');
  });
});
