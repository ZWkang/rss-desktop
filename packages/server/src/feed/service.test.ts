import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createDatabase, type AgentCollabDatabase } from '../db/client';
import { createFeedRepository } from '../db/feed-repository';
import { createRevisionRepository } from '../db/revision-repository';
import type { FeedAddressPolicy } from './fetcher';
import { createFeedService, FeedServiceError, type FeedService } from './service';

const allowFixtureAddress: FeedAddressPolicy = { assertAllowed: async () => {} };

let database: AgentCollabDatabase;
let server: Bun.Server<undefined>;
let service: FeedService;
let includeSecondEntry: boolean;
let feedStatus: number;
let baseUrl: string;
let respondNotModified: boolean;
let invalidFeedBody: boolean;
let feedRequestCount: number;
let responseGate: Promise<void> | null;
let releaseResponseGate: (() => void) | null;
let receivedConditionalHeaders: Array<{ etag: string | null; lastModified: string | null }>;
let revisionFeedBody: string;
let revisionFeedModifiedAt: string;
let revisionFeedStatus: number;

beforeEach(() => {
  includeSecondEntry = false;
  feedStatus = 200;
  respondNotModified = false;
  invalidFeedBody = false;
  feedRequestCount = 0;
  responseGate = null;
  releaseResponseGate = null;
  receivedConditionalHeaders = [];
  revisionFeedBody = '<p>Alpha</p>';
  revisionFeedModifiedAt = '2025-07-16T00:00:00.000Z';
  revisionFeedStatus = 200;
  database = createDatabase({ path: ':memory:' });
  database.initialize();
  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: async (request) => {
      const url = new URL(request.url);
      if (url.pathname === '/invalid') {
        return new Response('<html>not a feed</html>');
      }
      if (url.pathname === '/revision-feed') {
        feedRequestCount += 1;
        if (responseGate !== null) await responseGate;
        if (revisionFeedStatus !== 200) {
          return new Response('unavailable', { status: revisionFeedStatus });
        }
        return Response.json({
          version: 'https://jsonfeed.org/version/1.1',
          title: 'Revision Feed',
          home_page_url: url.origin,
          items: [
            {
              id: 'revision-entry',
              url: `${url.origin}/posts/revision-entry`,
              title: 'Tracked Entry',
              content_html: revisionFeedBody,
              date_modified: revisionFeedModifiedAt,
            },
          ],
        });
      }
      if (url.pathname !== '/feed') {
        return new Response('not found', { status: 404 });
      }
      feedRequestCount += 1;
      receivedConditionalHeaders.push({
        etag: request.headers.get('if-none-match'),
        lastModified: request.headers.get('if-modified-since'),
      });
      if (responseGate !== null) await responseGate;
      if (feedStatus !== 200) {
        return new Response('unavailable', { status: feedStatus });
      }
      if (respondNotModified && (request.headers.has('if-none-match') || request.headers.has('if-modified-since'))) {
        return new Response(null, { status: 304, headers: { etag: '"fixture-v2"' } });
      }
      if (invalidFeedBody) {
        return new Response('<rss><channel><title>broken', {
          headers: { etag: '"broken-v1"', 'last-modified': 'Thu, 17 Jul 2025 00:00:00 GMT' },
        });
      }
      const secondEntry = includeSecondEntry
        ? '<item><guid>entry-2</guid><title>Second</title><link>/posts/2</link><description>Second body</description></item>'
        : '';
      return new Response(
        `
        <rss version="2.0"><channel><title>Fixture Feed</title><link>${url.origin}</link><description>Fixture</description>
          <item><guid>entry-1</guid><title>First</title><link>/posts/1</link><description>First body</description></item>
          ${secondEntry}
        </channel></rss>
      `,
        {
          headers: { etag: '"fixture-v1"', 'last-modified': 'Wed, 16 Jul 2025 00:00:00 GMT' },
        },
      );
    },
  });
  baseUrl = `http://${server.hostname}:${server.port}`;
  service = createFeedService({
    repository: createFeedRepository(database.connection),
    addressPolicy: allowFixtureAddress,
  });
});

afterEach(async () => {
  await server.stop(true);
  database.close();
});

describe('feed service', () => {
  test('creates, deduplicates, refreshes, lists, and paginates a real subscription', async () => {
    const created = await service.createFeed({ url: `${baseUrl}/feed#ignored` });
    expect(created.status).toBe('updated');
    expect(created.insertedEntryCount).toBe(1);
    expect(created.feed).toMatchObject({
      title: 'Fixture Feed',
      format: 'rss',
      entryCount: 1,
      lastHttpStatus: 200,
      consecutiveFailureCount: 0,
      lastError: null,
    });

    await expect(service.createFeed({ url: `${baseUrl}/feed` })).rejects.toMatchObject({
      code: 'FEED_ALREADY_EXISTS',
      existingFeedId: created.feed.id,
    });

    const unchanged = await service.refreshFeed(created.feed.id);
    expect(unchanged).toMatchObject({ status: 'unchanged', insertedEntryCount: 0 });

    includeSecondEntry = true;
    const updated = await service.refreshFeed(created.feed.id);
    expect(updated).toMatchObject({ status: 'updated', insertedEntryCount: 1 });
    expect(updated.feed.entryCount).toBe(2);
    expect(service.listFeeds()).toEqual([updated.feed]);
    expect(service.getFeed(created.feed.id)).toEqual(updated.feed);
    expect(service.listEntries(created.feed.id, { limit: 1 }).entries).toHaveLength(1);
    expect(service.listAllEntries({ limit: 1 })).toEqual({
      entries: [expect.objectContaining({ feedId: created.feed.id, title: 'Second' })],
      nextCursor: expect.any(String),
    });
  });

  test('preserves committed Feed and Entry changes when Rule evaluation enqueue fails', async () => {
    const repository = createFeedRepository(database.connection);
    const enqueueAttempts: Array<{ insertedEntryIds: string[]; revisedEntryIds: string[] }> = [];
    const localService = createFeedService({
      repository,
      addressPolicy: allowFixtureAddress,
      enqueueRuleEvaluation: (changeSet) => {
        enqueueAttempts.push({
          insertedEntryIds: [...changeSet.insertedEntryIds],
          revisedEntryIds: [...changeSet.revisedEntryIds],
        });
        throw new Error('rule queue unavailable');
      },
    });

    const created = await localService.createFeed({ url: `${baseUrl}/feed` });
    expect(created).toMatchObject({
      status: 'updated',
      insertedEntryCount: 1,
      ruleEvaluationStatus: 'failed-to-enqueue',
      feed: {
        entryCount: 1,
        consecutiveFailureCount: 0,
        lastError: null,
      },
    });
    expect(repository.listEntries(created.feed.id, { limit: 10 }).entries).toHaveLength(1);

    includeSecondEntry = true;
    const refreshed = await localService.refreshFeed(created.feed.id);
    expect(refreshed).toMatchObject({
      status: 'updated',
      insertedEntryCount: 1,
      ruleEvaluationStatus: 'failed-to-enqueue',
      feed: {
        entryCount: 2,
        consecutiveFailureCount: 0,
        lastError: null,
      },
    });
    expect(repository.listEntries(created.feed.id, { limit: 10 }).entries).toHaveLength(2);
    expect(enqueueAttempts).toHaveLength(2);
  });

  test('returns not-modified only for a real conditional 304 and preserves missing response validators', async () => {
    const created = await service.createFeed({ url: `${baseUrl}/feed` });
    respondNotModified = true;

    const result = await service.refreshFeed(created.feed.id);

    expect(result).toMatchObject({
      status: 'not-modified',
      insertedEntryCount: 0,
      feed: { lastHttpStatus: 304, consecutiveFailureCount: 0, lastError: null, entryCount: 1 },
    });
    expect(receivedConditionalHeaders.at(-1)).toEqual({
      etag: '"fixture-v1"',
      lastModified: 'Wed, 16 Jul 2025 00:00:00 GMT',
    });
    expect(createFeedRepository(database.connection).getFeedFetchState(created.feed.id)?.validators).toEqual({
      etag: '"fixture-v2"',
      lastModified: 'Wed, 16 Jul 2025 00:00:00 GMT',
    });
  });

  test('does not create a subscription when parsing fails', async () => {
    await expect(service.createFeed({ url: `${baseUrl}/invalid` })).rejects.toMatchObject({
      code: 'FEED_FORMAT_UNSUPPORTED',
    });
    expect(service.listFeeds()).toEqual([]);
  });

  test('records a failed refresh without rewriting it as unchanged', async () => {
    const created = await service.createFeed({ url: `${baseUrl}/feed` });
    feedStatus = 503;

    await expect(service.refreshFeed(created.feed.id)).rejects.toMatchObject({ code: 'FEED_HTTP_ERROR' });
    expect(service.getFeed(created.feed.id)).toMatchObject({
      entryCount: 1,
      lastSuccessfulAtMs: created.checkedAtMs,
      lastHttpStatus: 503,
      consecutiveFailureCount: 1,
      lastError: { code: 'FEED_HTTP_ERROR' },
    });
  });

  test('records the received 2xx status when parsing fails and preserves successful validators', async () => {
    const repository = createFeedRepository(database.connection);
    const localService = createFeedService({ repository, addressPolicy: allowFixtureAddress });
    const created = await localService.createFeed({ url: `${baseUrl}/feed` });
    invalidFeedBody = true;

    await expect(localService.refreshFeed(created.feed.id)).rejects.toMatchObject({ code: 'FEED_PARSE_FAILED' });
    expect(repository.getFeedFetchState(created.feed.id)).toMatchObject({
      feed: {
        lastSuccessfulAtMs: created.checkedAtMs,
        lastHttpStatus: 200,
        consecutiveFailureCount: 1,
        lastError: { code: 'FEED_PARSE_FAILED' },
      },
      validators: { etag: '"fixture-v1"', lastModified: 'Wed, 16 Jul 2025 00:00:00 GMT' },
    });
  });

  test('coalesces concurrent refreshes per feed while allowing different feeds to run in parallel', async () => {
    const first = await service.createFeed({ url: `${baseUrl}/feed?source=first` });
    const second = await service.createFeed({ url: `${baseUrl}/feed?source=second` });
    responseGate = new Promise<void>((resolve) => {
      releaseResponseGate = resolve;
    });
    const baselineRequestCount = feedRequestCount;

    const firstRefresh = service.refreshFeed(first.feed.id);
    const duplicateFirstRefresh = service.refreshFeed(first.feed.id);
    const secondRefresh = service.refreshFeed(second.feed.id);
    expect(duplicateFirstRefresh).toBe(firstRefresh);
    await waitForRequestCount(baselineRequestCount + 2);

    expect(feedRequestCount).toBe(baselineRequestCount + 2);
    releaseResponseGate?.();
    responseGate = null;
    const [firstResult, duplicateResult, secondResult] = await Promise.all([
      firstRefresh,
      duplicateFirstRefresh,
      secondRefresh,
    ]);
    expect(duplicateResult).toEqual(firstResult);
    expect(secondResult.feed.id).toBe(second.feed.id);

    const retryBaseline = feedRequestCount;
    await service.refreshFeed(first.feed.id);
    expect(feedRequestCount).toBe(retryBaseline + 1);
  });

  test('clears a rejected single-flight promise before retrying the same feed', async () => {
    const created = await service.createFeed({ url: `${baseUrl}/feed` });
    feedStatus = 503;
    const baselineRequestCount = feedRequestCount;

    const firstRefresh = service.refreshFeed(created.feed.id);
    const duplicateRefresh = service.refreshFeed(created.feed.id);
    expect(duplicateRefresh).toBe(firstRefresh);
    const [firstResult, duplicateResult] = await Promise.allSettled([firstRefresh, duplicateRefresh]);

    expect(firstResult).toMatchObject({ status: 'rejected', reason: { code: 'FEED_HTTP_ERROR' } });
    expect(duplicateResult).toMatchObject({ status: 'rejected', reason: { code: 'FEED_HTTP_ERROR' } });
    expect(feedRequestCount).toBe(baselineRequestCount + 1);
    expect(service.getFeed(created.feed.id)).toMatchObject({
      consecutiveFailureCount: 1,
      lastHttpStatus: 503,
      lastError: { code: 'FEED_HTTP_ERROR' },
    });

    feedStatus = 200;
    const retried = await service.refreshFeed(created.feed.id);
    expect(feedRequestCount).toBe(baselineRequestCount + 2);
    expect(retried.feed).toMatchObject({ consecutiveFailureCount: 0, lastHttpStatus: 200, lastError: null });
  });

  test('records null HTTP status when a refresh fails before receiving a response', async () => {
    const repository = createFeedRepository(database.connection);
    const created = await service.createFeed({ url: `${baseUrl}/feed` });
    const blockedService = createFeedService({
      repository,
      addressPolicy: {
        assertAllowed: async () => {
          throw new Error('fixture policy rejected before request');
        },
      },
    });

    await expect(blockedService.refreshFeed(created.feed.id)).rejects.toMatchObject({ code: 'FEED_URL_BLOCKED' });
    expect(repository.getFeed(created.feed.id)).toMatchObject({
      lastSuccessfulAtMs: created.checkedAtMs,
      lastHttpStatus: null,
      consecutiveFailureCount: 1,
      lastError: { code: 'FEED_URL_BLOCKED' },
    });
  });

  test('reuses persisted validators after reopening SQLite', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-feed-service-reopen-'));
    const databasePath = join(directory, 'feeds.sqlite');

    try {
      const firstDatabase = createDatabase({ path: databasePath });
      firstDatabase.initialize();
      const firstService = createFeedService({
        repository: createFeedRepository(firstDatabase.connection),
        addressPolicy: allowFixtureAddress,
      });
      const created = await firstService.createFeed({ url: `${baseUrl}/feed?source=persisted` });
      firstDatabase.close();

      respondNotModified = true;
      const reopenedDatabase = createDatabase({ path: databasePath });
      reopenedDatabase.initialize();
      const reopenedService = createFeedService({
        repository: createFeedRepository(reopenedDatabase.connection),
        addressPolicy: allowFixtureAddress,
      });
      const refreshed = await reopenedService.refreshFeed(created.feed.id);

      expect(refreshed.status).toBe('not-modified');
      expect(receivedConditionalHeaders.at(-1)).toEqual({
        etag: '"fixture-v1"',
        lastModified: 'Wed, 16 Jul 2025 00:00:00 GMT',
      });
      reopenedDatabase.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('tracks a real HTTP entry through A, timestamp-only A, B, failure, and A after reopening', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-feed-revision-service-'));
    const databasePath = join(directory, 'revision.sqlite');
    let firstDatabase: AgentCollabDatabase | null = null;
    let reopenedDatabase: AgentCollabDatabase | null = null;

    try {
      firstDatabase = createDatabase({ path: databasePath });
      firstDatabase.initialize();
      const firstFeedRepository = createFeedRepository(firstDatabase.connection);
      const firstService = createFeedService({
        repository: firstFeedRepository,
        addressPolicy: allowFixtureAddress,
      });

      const created = await firstService.createFeed({ url: `${baseUrl}/revision-feed` });
      const stableEntry = firstFeedRepository.listEntries(created.feed.id, { limit: 10 }).entries[0];
      expect(stableEntry).toBeDefined();
      expect(created).toMatchObject({
        status: 'updated',
        insertedEntryCount: 1,
        revisedEntryCount: 0,
        unchangedEntryCount: 0,
      });

      revisionFeedModifiedAt = '2025-07-17T00:00:00.000Z';
      const timestampOnly = await firstService.refreshFeed(created.feed.id);
      expect(timestampOnly).toMatchObject({
        status: 'unchanged',
        insertedEntryCount: 0,
        revisedEntryCount: 0,
        unchangedEntryCount: 1,
      });
      expect(firstFeedRepository.listEntries(created.feed.id, { limit: 10 }).entries[0]?.updatedAtMs).toBe(
        Date.parse('2025-07-16T00:00:00.000Z'),
      );

      revisionFeedBody = '<p>Beta</p>';
      responseGate = new Promise<void>((resolve) => {
        releaseResponseGate = resolve;
      });
      const firstRefresh = firstService.refreshFeed(created.feed.id);
      const duplicateRefresh = firstService.refreshFeed(created.feed.id);
      expect(duplicateRefresh).toBe(firstRefresh);
      releaseResponseGate?.();
      responseGate = null;
      const revised = await firstRefresh;
      expect(revised).toMatchObject({
        status: 'updated',
        insertedEntryCount: 0,
        revisedEntryCount: 1,
        unchangedEntryCount: 0,
      });

      revisionFeedStatus = 503;
      await expect(firstService.refreshFeed(created.feed.id)).rejects.toMatchObject({
        code: 'FEED_HTTP_ERROR',
      });
      expect(
        createRevisionRepository(firstDatabase.connection).listRevisions(stableEntry!.id, { limit: 20 })?.revisions,
      ).toHaveLength(2);

      revisionFeedStatus = 200;
      revisionFeedBody = '<article data-layout="changed"> Alpha </article>';
      const reverted = await firstService.refreshFeed(created.feed.id);
      expect(reverted).toMatchObject({
        status: 'updated',
        insertedEntryCount: 0,
        revisedEntryCount: 1,
        unchangedEntryCount: 0,
      });
      const beforeReopen = createRevisionRepository(firstDatabase.connection).listRevisions(stableEntry!.id, {
        limit: 20,
      });
      expect(beforeReopen?.revisions.map((item) => [item.sequenceNo, item.isCurrent])).toEqual([
        [3, true],
        [2, false],
        [1, false],
      ]);
      const revisionIds = beforeReopen?.revisions.map((item) => item.id);

      firstDatabase.close();
      firstDatabase = null;
      reopenedDatabase = createDatabase({ path: databasePath });
      reopenedDatabase.initialize();
      const reopenedFeedRepository = createFeedRepository(reopenedDatabase.connection);
      const reopenedEntry = reopenedFeedRepository.listEntries(created.feed.id, { limit: 10 }).entries[0];
      expect(reopenedEntry?.id).toBe(stableEntry!.id);
      expect(
        createRevisionRepository(reopenedDatabase.connection)
          .listRevisions(stableEntry!.id, { limit: 20 })
          ?.revisions.map((item) => item.id),
      ).toEqual(revisionIds);
    } finally {
      firstDatabase?.close();
      reopenedDatabase?.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('reports a missing feed with a stable service error', async () => {
    await expect(service.refreshFeed('missing')).rejects.toEqual(expect.objectContaining({ code: 'FEED_NOT_FOUND' }));
    expect(() => service.getFeed('missing')).toThrow(FeedServiceError);
  });
});

async function waitForRequestCount(expected: number): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (feedRequestCount < expected) {
    if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${expected} feed requests`);
    await Bun.sleep(1);
  }
}
