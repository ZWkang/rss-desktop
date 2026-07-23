import { describe, expect, test } from 'bun:test';

import type { Entry, Feed } from '@agent-collab/contracts';

import { createDatabase } from '../db/client';
import { createContentRepository } from '../db/content-repository';
import { createFeedRepository } from '../db/feed-repository';
import { ContentOperationError } from './errors';
import { createContentService } from './service';

const feed: Feed = {
  id: 'feed-1',
  url: 'https://example.com/feed.xml',
  siteUrl: null,
  title: 'Feed',
  description: null,
  format: 'rss',
  folderId: null,
  lastCheckedAtMs: 1_000,
  lastSuccessfulAtMs: 1_000,
  lastHttpStatus: 200,
  consecutiveFailureCount: 0,
  lastError: null,
  entryCount: 0,
  createdAtMs: 1_000,
};

const entry: Entry = {
  id: 'entry-1',
  feedId: feed.id,
  sourceKey: 'post-1',
  url: 'https://example.com/posts/1',
  title: '标题',
  author: null,
  summary: '摘要',
  contentHtml: '<p>Feed 正文</p>',
  contentText: 'Feed 正文',
  publishedAtMs: null,
  updatedAtMs: null,
  createdAtMs: 1_000,
};

const fetched = {
  body: new TextEncoder().encode('<article>网页正文</article>'),
  contentType: 'text/html',
  finalUrl: entry.url!,
  httpStatus: 200,
};

const extracted = {
  title: '网页标题',
  byline: null,
  excerpt: '网页摘要',
  contentHtml: '<article><p>网页正文</p></article>',
  contentText: '网页正文',
  contentHash: 'd'.repeat(64),
};

describe('content service', () => {
  test('keeps GET network/write free and only extracts on explicit POST', async () => {
    const database = createDatabase({ path: ':memory:' });
    try {
      database.initialize();
      createFeedRepository(database.connection).createFeed(feed, [entry], {
        validators: { etag: null, lastModified: null },
      });
      let fetchCount = 0;
      const service = createContentService({
        repository: createContentRepository(database.connection),
        fetchDocument: async () => {
          fetchCount += 1;
          return fetched;
        },
        extractContent: () => extracted,
        clock: () => 2_000,
        createId: () => 'snapshot-1',
      });

      const before = service.getEntryContent(entry.id);
      expect(before.effectiveContent.source).toBe('feed-html');
      expect(fetchCount).toBe(0);
      expect(
        database.connection
          .query<{ count: number }, []>('SELECT COUNT(*) AS count FROM entry_content_extraction_states')
          .get()?.count,
      ).toBe(0);

      const created = await service.extractEntryContent(entry.id);
      expect(created.status).toBe('created');
      expect(created.detail.effectiveContent.source).toBe('web-snapshot');
      expect(fetchCount).toBe(1);
      expect((await service.extractEntryContent(entry.id)).status).toBe('unchanged');
      expect(fetchCount).toBe(2);
      expect(
        database.connection.query<{ count: number }, []>('SELECT COUNT(*) AS count FROM entry_content_snapshots').get()
          ?.count,
      ).toBe(1);
    } finally {
      database.close();
    }
  });

  test('single-flights the same Entry/base/version but allows a new extractor provenance snapshot', async () => {
    const database = createDatabase({ path: ':memory:' });
    try {
      database.initialize();
      createFeedRepository(database.connection).createFeed(feed, [entry], {
        validators: { etag: null, lastModified: null },
      });
      let releaseFetch: ((value: typeof fetched) => void) | undefined;
      const deferred = new Promise<typeof fetched>((resolve) => {
        releaseFetch = resolve;
      });
      let fetchCount = 0;
      const repository = createContentRepository(database.connection);
      const firstService = createContentService({
        repository,
        fetchDocument: async () => {
          fetchCount += 1;
          return deferred;
        },
        extractContent: () => extracted,
        createId: () => 'snapshot-v1',
      });
      const first = firstService.extractEntryContent(entry.id);
      const second = firstService.extractEntryContent(entry.id);
      await Promise.resolve();
      expect(fetchCount).toBe(1);
      releaseFetch!(fetched);
      expect(await first).toEqual(await second);

      const secondService = createContentService({
        repository,
        extractorVersion: 'readability-v2',
        fetchDocument: async () => fetched,
        extractContent: () => extracted,
        createId: () => 'snapshot-v2',
      });
      expect((await secondService.extractEntryContent(entry.id)).status).toBe('created');
      expect(
        database.connection.query<{ count: number }, []>('SELECT COUNT(*) AS count FROM entry_content_snapshots').get()
          ?.count,
      ).toBe(2);
    } finally {
      database.close();
    }
  });

  test('persists known failures, preserves success, rejects revision races, and rethrows unknown errors', async () => {
    const database = createDatabase({ path: ':memory:' });
    try {
      database.initialize();
      const feedRepository = createFeedRepository(database.connection);
      feedRepository.createFeed(feed, [entry], { validators: { etag: null, lastModified: null } });
      const repository = createContentRepository(database.connection);
      const successService = createContentService({
        repository,
        fetchDocument: async () => fetched,
        extractContent: () => extracted,
        createId: () => 'snapshot-1',
      });
      await successService.extractEntryContent(entry.id);

      const failureService = createContentService({
        repository,
        fetchDocument: async () => {
          throw new ContentOperationError('CONTENT_FETCH_FAILED', '受控获取失败');
        },
      });
      await expect(failureService.extractEntryContent(entry.id)).rejects.toMatchObject({
        code: 'CONTENT_FETCH_FAILED',
      });
      expect(failureService.getEntryContent(entry.id)).toMatchObject({
        extractionState: { status: 'failed', latestSnapshot: { id: 'snapshot-1' } },
        effectiveContent: { source: 'web-snapshot' },
      });

      let releaseRace: ((value: typeof fetched) => void) | undefined;
      const raceFetch = new Promise<typeof fetched>((resolve) => {
        releaseRace = resolve;
      });
      const raceService = createContentService({
        repository,
        fetchDocument: () => raceFetch,
        extractContent: () => ({ ...extracted, contentHash: 'e'.repeat(64) }),
        createId: () => 'stale-snapshot',
      });
      const racing = raceService.extractEntryContent(entry.id);
      await Promise.resolve();
      feedRepository.recordSuccessfulFetch(
        { ...feed, lastCheckedAtMs: 3_000, lastSuccessfulAtMs: 3_000, entryCount: 1 },
        [{ ...entry, id: 'temporary', title: '修订标题' }],
        { etag: null, lastModified: null },
      );
      releaseRace!(fetched);
      await expect(racing).rejects.toMatchObject({ code: 'CONTENT_BASE_REVISION_CHANGED' });
      expect(
        database.connection
          .query<{ count: number }, []>(
            "SELECT COUNT(*) AS count FROM entry_content_snapshots WHERE id = 'stale-snapshot'",
          )
          .get()?.count,
      ).toBe(0);

      const unknownService = createContentService({
        repository,
        fetchDocument: async () => {
          throw new Error('programming failure');
        },
      });
      await expect(unknownService.extractEntryContent(entry.id)).rejects.toThrow('programming failure');
    } finally {
      database.close();
    }
  });
});
