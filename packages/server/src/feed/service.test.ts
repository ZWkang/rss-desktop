import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { createDatabase, type AgentCollabDatabase } from '../db/client';
import { createFeedRepository } from '../db/feed-repository';
import type { FeedAddressPolicy } from './fetcher';
import { createFeedService, FeedServiceError, type FeedService } from './service';

const allowFixtureAddress: FeedAddressPolicy = { assertAllowed: async () => {} };

let database: AgentCollabDatabase;
let server: Bun.Server<undefined>;
let service: FeedService;
let includeSecondEntry: boolean;
let feedStatus: number;
let baseUrl: string;

beforeEach(() => {
  includeSecondEntry = false;
  feedStatus = 200;
  database = createDatabase({ path: ':memory:' });
  database.initialize();
  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: (request) => {
      const url = new URL(request.url);
      if (url.pathname === '/invalid') {
        return new Response('<html>not a feed</html>');
      }
      if (url.pathname !== '/feed') {
        return new Response('not found', { status: 404 });
      }
      if (feedStatus !== 200) {
        return new Response('unavailable', { status: feedStatus });
      }
      const secondEntry = includeSecondEntry
        ? '<item><guid>entry-2</guid><title>Second</title><link>/posts/2</link><description>Second body</description></item>'
        : '';
      return new Response(`
        <rss version="2.0"><channel><title>Fixture Feed</title><link>${url.origin}</link><description>Fixture</description>
          <item><guid>entry-1</guid><title>First</title><link>/posts/1</link><description>First body</description></item>
          ${secondEntry}
        </channel></rss>
      `);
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
    expect(created.feed).toMatchObject({ title: 'Fixture Feed', format: 'rss', entryCount: 1, lastError: null });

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
      lastError: { code: 'FEED_HTTP_ERROR' },
    });
  });

  test('reports a missing feed with a stable service error', async () => {
    await expect(service.refreshFeed('missing')).rejects.toEqual(expect.objectContaining({ code: 'FEED_NOT_FOUND' }));
    expect(() => service.getFeed('missing')).toThrow(FeedServiceError);
  });
});
