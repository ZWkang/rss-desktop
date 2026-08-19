import { describe, expect, test } from 'bun:test';

import type { Entry, Feed } from '@agent-collab/contracts';

import { createDatabase } from '../db/client';
import { createContentRepository } from '../db/content-repository';
import { createFeedRepository } from '../db/feed-repository';
import { createReadingRepository } from '../db/reading-repository';
import { createReadingService } from '../reading/service';
import {
  createDuplicateEffectiveContentChangedConsumer,
  createDuplicateGroupFeedTransactionConsumer,
} from './change-consumers';
import { createDuplicateGroupService, DuplicateGroupServiceError, type DuplicateGroupService } from './service';

function body(prefix: string): string {
  return Array.from({ length: 90 }, (_, index) => `${prefix} 第${index}段稳定正文事实${index * 13}`).join(' ');
}

function feed(id: string, title: string, checkedAtMs = 10): Feed {
  return {
    id,
    url: `https://${id}.example.com/feed.xml`,
    siteUrl: `https://${id}.example.com`,
    title,
    description: null,
    format: 'rss',
    folderId: null,
    lastCheckedAtMs: checkedAtMs,
    lastSuccessfulAtMs: checkedAtMs,
    lastHttpStatus: 200,
    consecutiveFailureCount: 0,
    lastError: null,
    entryCount: 1,
    createdAtMs: checkedAtMs,
  };
}

function entry(id: string, feedId: string, text: string, createdAtMs: number): Entry {
  return {
    id,
    feedId,
    sourceKey: `source-${id}`,
    url: `https://${feedId}.example.com/${id}`,
    title: '同一篇稳定标题',
    author: '作者',
    summary: '摘要不参与',
    contentHtml: null,
    contentText: text,
    publishedAtMs: createdAtMs,
    updatedAtMs: createdAtMs,
    createdAtMs,
  };
}

function seedExactPair(
  serviceNow: { value: number },
  options: { secondBody?: string } = {},
): {
  database: ReturnType<typeof createDatabase>;
  service: DuplicateGroupService;
  feeds: ReturnType<typeof createFeedRepository>;
} {
  const database = createDatabase({ path: ':memory:' });
  database.initialize();
  const feeds = createFeedRepository(database.connection, {
    transactionConsumers: [createDuplicateGroupFeedTransactionConsumer({ now: () => serviceNow.value++ })],
  });
  const sharedBody = body('共享');
  feeds.createFeed(feed('feed-a', '来源 A'), [entry('entry-a', 'feed-a', sharedBody, 10)], {
    validators: { etag: null, lastModified: null },
  });
  feeds.createFeed(feed('feed-b', '来源 B', 11), [entry('entry-b', 'feed-b', options.secondBody ?? sharedBody, 11)], {
    validators: { etag: null, lastModified: null },
  });
  return {
    database,
    feeds,
    service: createDuplicateGroupService({
      connection: database.connection,
      now: () => serviceNow.value++,
    }),
  };
}

function expectCode(operation: () => unknown, code: string): void {
  expect(operation).toThrow(expect.objectContaining({ code }));
}

describe('duplicate group service', () => {
  test('builds the first exact generation with all sources and live independent reading facts', async () => {
    const clock = { value: 100 };
    const { database, service } = seedExactPair(clock);
    try {
      expectCode(() => service.listGroups({ limit: 20 }), 'DUPLICATE_GROUPS_UNAVAILABLE');

      const rebuilt = await service.rebuild();
      expect(rebuilt).toMatchObject({
        availability: 'available',
        freshness: 'fresh',
        groupCount: 1,
      });
      const page = service.listGroups({ limit: 20 });
      expect(page.groups).toHaveLength(1);
      expect(page.groups[0]).toMatchObject({
        kind: 'exact',
        score: 1,
        freshness: 'fresh',
      });
      expect(page.groups[0]?.members.map((member) => member.readingEntry.entry.id).sort()).toEqual([
        'entry-a',
        'entry-b',
      ]);
      expect(page.groups[0]?.sources.map((source) => source.entryId)).toEqual(['entry-a', 'entry-b']);

      const reading = createReadingService({
        repository: createReadingRepository(database.connection),
        now: () => 200,
      });
      expect(reading.command('entry-b', { command: 'star' }, { requestId: 'duplicate-test-star' }).state).toMatchObject(
        {
          entryId: 'entry-b',
          isStarred: true,
        },
      );
      const refreshed = service.listGroups({ limit: 20 });
      expect(
        refreshed.groups[0]?.members
          .map((member) => ({
            entryId: member.readingEntry.entry.id,
            isStarred: member.readingEntry.state.isStarred,
          }))
          .sort((left, right) => (left.entryId < right.entryId ? -1 : left.entryId > right.entryId ? 1 : 0)),
      ).toEqual([
        { entryId: 'entry-a', isStarred: false },
        { entryId: 'entry-b', isStarred: true },
      ]);
      expect(
        database.connection
          .query<{ feature_count: number; band_count: number; active_count: number }, []>(
            `SELECT
               (SELECT COUNT(*) FROM entry_duplicate_features) AS feature_count,
               (SELECT COUNT(*) FROM entry_duplicate_feature_bands) AS band_count,
               (SELECT COUNT(*) FROM duplicate_group_generations WHERE is_active = 1) AS active_count`,
          )
          .get(),
      ).toEqual({ feature_count: 2, band_count: 64, active_count: 1 });
    } finally {
      database.close();
    }
  });

  test('marks revision changes stale, atomically switches generation, and rejects an old group cursor', async () => {
    const clock = { value: 300 };
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const feeds = createFeedRepository(database.connection, {
      transactionConsumers: [createDuplicateGroupFeedTransactionConsumer({ now: () => clock.value++ })],
    });
    const bodies = [body('第一组'), body('第二组')];
    for (const [index, currentBody] of bodies.entries()) {
      for (const suffix of ['a', 'b']) {
        const feedId = `feed-${index}-${suffix}`;
        const entryId = `entry-${index}-${suffix}`;
        feeds.createFeed(
          feed(feedId, `来源 ${index}-${suffix}`, 10 + index),
          [entry(entryId, feedId, currentBody, 10 + index)],
          {
            validators: { etag: null, lastModified: null },
          },
        );
      }
    }
    const service = createDuplicateGroupService({ connection: database.connection, now: () => clock.value++ });
    try {
      await service.rebuild();
      const firstPage = service.listGroups({ limit: 1 });
      expect(firstPage.groups).toHaveLength(1);
      expect(firstPage.nextCursor).not.toBeNull();
      const oldGenerationId = firstPage.generationId;

      feeds.recordSuccessfulFetch(
        feed('feed-0-b', '来源 0-b', 50),
        [
          {
            ...entry('incoming-id', 'feed-0-b', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.repeat(20), 50),
            sourceKey: 'source-entry-0-b',
          },
        ],
        { etag: 'changed', lastModified: null },
      );
      expect(service.listGroups({ limit: 1 }).freshness).toBe('stale');

      const rebuilt = await service.rebuild();
      expect(rebuilt.availability).toBe('available');
      if (rebuilt.availability !== 'available') throw new Error('Expected an available duplicate generation');
      expect(rebuilt.generationId).not.toBe(oldGenerationId);
      expectCode(
        () => service.listGroups({ limit: 1, cursor: firstPage.nextCursor ?? undefined }),
        'DUPLICATE_GROUP_GENERATION_CHANGED',
      );
      expect(service.listGroups({ limit: 20 }).groups).toHaveLength(1);
    } finally {
      database.close();
    }
  });

  test('marks only real effective-content changes stale and rebuilds from the confirmed web snapshot', async () => {
    const clock = { value: 450 };
    const { database, service } = seedExactPair(clock);
    const content = createContentRepository(database.connection, {
      effectiveContentChangedConsumers: [createDuplicateEffectiveContentChangedConsumer()],
    });
    try {
      await service.rebuild();
      expect(service.listGroups({ limit: 20 })).toMatchObject({ freshness: 'fresh', groups: [{ kind: 'exact' }] });

      const target = content.getExtractionTarget('entry-a');
      if (target === null) throw new Error('Expected an extraction target');
      const webBody = body('网页独立');
      const successInput = {
        entryId: 'entry-a',
        baseRevisionId: target.baseRevisionId,
        extractorVersion: 'readability-v1',
        snapshotId: 'snapshot-web-a',
        sourceUrl: 'https://feed-a.example.com/entry-a',
        finalUrl: 'https://feed-a.example.com/entry-a',
        title: '网页正文标题',
        byline: null,
        excerpt: null,
        contentHtml: `<article><p>${webBody}</p></article>`,
        contentText: webBody,
        contentHash: 'e'.repeat(64),
        attemptedAtMs: 2_000,
        httpStatus: 200,
      };
      expect(content.recordSuccess(successInput).status).toBe('created');
      expect(service.listGroups({ limit: 20 }).freshness).toBe('stale');

      await service.rebuild();
      expect(service.listGroups({ limit: 20 })).toMatchObject({ freshness: 'fresh', groups: [] });

      expect(
        content.recordSuccess({
          ...successInput,
          snapshotId: 'snapshot-web-a-ignored',
          attemptedAtMs: 2_100,
        }).status,
      ).toBe('unchanged');
      expect(service.listGroups({ limit: 20 }).freshness).toBe('fresh');
    } finally {
      database.close();
    }
  });

  test('keeps the previous active generation after a real staging write failure and exposes stale diagnostics', async () => {
    const clock = { value: 500 };
    const { database, service } = seedExactPair(clock);
    try {
      const active = await service.rebuild();
      if (active.availability !== 'available') throw new Error('Expected an available duplicate generation');
      database.connection.run(`
        CREATE TRIGGER reject_duplicate_member_insert
        BEFORE INSERT ON duplicate_group_members
        BEGIN
          SELECT RAISE(ABORT, 'injected duplicate member failure');
        END
      `);
      await expect(service.rebuild()).rejects.toMatchObject({
        code: 'DUPLICATE_REBUILD_FAILED',
      });
      const page = service.listGroups({ limit: 20 });
      expect(page.generationId).toBe(active.generationId);
      expect(page.freshness).toBe('stale');
      expect(page.recentFailure).toMatchObject({
        code: 'DUPLICATE_REBUILD_FAILED',
      });
      expect(page.groups).toHaveLength(1);
    } finally {
      database.close();
    }
  });

  test('treats explicitly enabled vector recall failure as a failed generation, never deterministic success', async () => {
    const clock = { value: 700 };
    const { database } = seedExactPair(clock);
    const service = createDuplicateGroupService({
      connection: database.connection,
      now: () => clock.value++,
      vectorAdapter: {
        recallCandidates: async () => {
          throw new Error('vector runtime unavailable');
        },
      },
    });
    try {
      await expect(service.rebuild()).rejects.toBeInstanceOf(DuplicateGroupServiceError);
      expectCode(() => service.listGroups({ limit: 20 }), 'DUPLICATE_GROUPS_UNAVAILABLE');
      expect(
        database.connection
          .query<{ status: string; failure_code: string }, []>(
            `SELECT status, failure_code
             FROM duplicate_group_generations
             ORDER BY build_number DESC
             LIMIT 1`,
          )
          .get(),
      ).toEqual({ status: 'failed', failure_code: 'DUPLICATE_REBUILD_FAILED' });
    } finally {
      database.close();
    }
  });

  test('treats the configured candidate sources as generation identity', async () => {
    const clock = { value: 800 };
    const { database, service } = seedExactPair(clock);
    try {
      const deterministic = await service.rebuild();
      if (deterministic.availability !== 'available') {
        throw new Error('Expected an available deterministic generation');
      }
      const vectorService = createDuplicateGroupService({
        connection: database.connection,
        now: () => clock.value++,
        vectorAdapter: { recallCandidates: () => [] },
      });
      expect(vectorService.getStatus()).toMatchObject({
        availability: 'available',
        generationId: deterministic.generationId,
        freshness: 'stale',
      });

      const vector = await vectorService.rebuild();
      expect(vector).toMatchObject({ availability: 'available', freshness: 'fresh' });
      if (vector.availability !== 'available') throw new Error('Expected an available vector generation');
      expect(vector.generationId).not.toBe(deterministic.generationId);

      expect(
        createDuplicateGroupService({ connection: database.connection, now: () => clock.value++ }).getStatus(),
      ).toMatchObject({
        availability: 'available',
        generationId: vector.generationId,
        freshness: 'stale',
      });
    } finally {
      database.close();
    }
  });

  test('refuses to publish a feature snapshot that changed while vector recall was pending', async () => {
    const clock = { value: 850 };
    const { database, feeds, service } = seedExactPair(clock);
    let releaseVector!: () => void;
    let markVectorStarted!: () => void;
    const vectorStarted = new Promise<void>((resolve) => {
      markVectorStarted = resolve;
    });
    const vectorGate = new Promise<void>((resolve) => {
      releaseVector = resolve;
    });
    try {
      const active = await service.rebuild();
      if (active.availability !== 'available') throw new Error('Expected an available duplicate generation');
      const vectorService = createDuplicateGroupService({
        connection: database.connection,
        now: () => clock.value++,
        vectorAdapter: {
          recallCandidates: async () => {
            markVectorStarted();
            await vectorGate;
            return [];
          },
        },
      });
      const rebuilding = vectorService.rebuild();
      await vectorStarted;

      feeds.recordSuccessfulFetch(
        feed('feed-b', '来源 B', 50),
        [
          {
            ...entry('incoming-entry-b', 'feed-b', body('构建期间修订'), 50),
            sourceKey: 'source-entry-b',
          },
        ],
        { etag: 'changed-during-rebuild', lastModified: null },
      );
      releaseVector();

      await expect(rebuilding).rejects.toMatchObject({ code: 'DUPLICATE_REBUILD_FAILED' });
      expect(vectorService.listGroups({ limit: 20 })).toMatchObject({
        generationId: active.generationId,
        freshness: 'stale',
        recentFailure: { code: 'DUPLICATE_REBUILD_FAILED' },
        groups: [{ kind: 'exact' }],
      });
    } finally {
      releaseVector?.();
      database.close();
    }
  });

  test('keeps duplicate dirty writes inside frozen Feed and effective-content transactions', async () => {
    const clock = { value: 875 };
    const { database, feeds, service } = seedExactPair(clock);
    try {
      await service.rebuild();
      const currentFeed = feeds.getFeed('feed-a');
      const currentEntry = feeds.listEntries('feed-a', { limit: 10 }).entries[0];
      if (currentFeed === null || currentEntry === undefined) throw new Error('Expected seeded Feed facts');

      const unchanged = feeds.recordSuccessfulFetch(
        { ...currentFeed, lastCheckedAtMs: 1_000, lastSuccessfulAtMs: 1_000 },
        [{ ...currentEntry, id: 'incoming-unchanged', updatedAtMs: 99_999, createdAtMs: 99_999 }],
        { etag: 'unchanged', lastModified: null },
      );
      expect(unchanged.changeSet).toEqual({
        insertedEntryIds: [],
        revisedEntryIds: [],
        unchangedEntryIds: ['entry-a'],
      });
      expect(service.getStatus()).toMatchObject({ availability: 'available', freshness: 'fresh' });

      const rejectingFeeds = createFeedRepository(database.connection, {
        transactionConsumers: [
          createDuplicateGroupFeedTransactionConsumer({ now: () => clock.value++ }),
          () => {
            throw new Error('reject Feed consumer transaction');
          },
        ],
      });
      expect(() =>
        rejectingFeeds.recordSuccessfulFetch(
          { ...currentFeed, lastCheckedAtMs: 2_000, lastSuccessfulAtMs: 2_000 },
          [{ ...currentEntry, id: 'incoming-revised', title: '事务内修订' }],
          { etag: 'revised', lastModified: null },
        ),
      ).toThrow('reject Feed consumer transaction');
      expect(service.getStatus()).toMatchObject({ availability: 'available', freshness: 'fresh' });
      expect(feeds.listEntries('feed-a', { limit: 10 }).entries[0]?.title).toBe(currentEntry.title);

      const content = createContentRepository(database.connection, {
        effectiveContentChangedConsumers: [
          createDuplicateEffectiveContentChangedConsumer(),
          () => {
            throw new Error('reject content consumer transaction');
          },
        ],
      });
      const target = content.getExtractionTarget('entry-a');
      if (target === null) throw new Error('Expected an extraction target');
      expect(() =>
        content.recordSuccess({
          entryId: 'entry-a',
          baseRevisionId: target.baseRevisionId,
          extractorVersion: 'readability-v1',
          snapshotId: 'snapshot-rollback',
          sourceUrl: 'https://feed-a.example.com/entry-a',
          finalUrl: 'https://feed-a.example.com/entry-a',
          title: null,
          byline: null,
          excerpt: null,
          contentHtml: '<article><p>事务回滚正文</p></article>',
          contentText: body('事务回滚正文'),
          contentHash: 'd'.repeat(64),
          attemptedAtMs: 3_000,
          httpStatus: 200,
        }),
      ).toThrow('reject content consumer transaction');
      expect(service.getStatus()).toMatchObject({ availability: 'available', freshness: 'fresh' });
      expect(
        database.connection
          .query<{ snapshot_count: number; state_count: number }, []>(
            `SELECT
               (SELECT COUNT(*) FROM entry_content_snapshots) AS snapshot_count,
               (SELECT COUNT(*) FROM entry_content_extraction_states) AS state_count`,
          )
          .get(),
      ).toEqual({ snapshot_count: 0, state_count: 0 });
    } finally {
      database.close();
    }
  });

  test('rebuilds complete stale generation output from its fixed manifest after whole-group deletion', async () => {
    const clock = { value: 890 };
    const { database, feeds, service } = seedExactPair(clock);
    try {
      const active = await service.rebuild();
      if (active.availability !== 'available') throw new Error('Expected an available duplicate generation');
      feeds.recordSuccessfulFetch(
        feed('feed-b', '来源 B', 50),
        [
          {
            ...entry('incoming-entry-b', 'feed-b', body('已不重复'), 50),
            sourceKey: 'source-entry-b',
          },
        ],
        { etag: 'stale-active', lastModified: null },
      );
      expect(service.listGroups({ limit: 20 })).toMatchObject({
        generationId: active.generationId,
        freshness: 'stale',
        groups: [{ kind: 'exact' }],
      });

      database.connection.query('DELETE FROM duplicate_groups WHERE generation_id = ?').run(active.generationId);
      database.connection
        .query('UPDATE duplicate_group_generations SET group_count = 0 WHERE id = ?')
        .run(active.generationId);

      expectCode(() => service.listGroups({ limit: 20 }), 'DUPLICATE_GROUP_INTEGRITY_FAILED');
    } finally {
      database.close();
    }
  });

  test('refuses tampered member reasons instead of returning a partial group', async () => {
    const clock = { value: 900 };
    const { database, service } = seedExactPair(clock);
    try {
      await service.rebuild();
      database.connection
        .query(
          'UPDATE duplicate_group_members SET reasons_json = \'[{"kind":"exact-content","digest":"' +
            'f'.repeat(64) +
            "\"}]' WHERE entry_id = 'entry-b'",
        )
        .run();
      expectCode(() => service.listGroups({ limit: 20 }), 'DUPLICATE_GROUP_INTEGRITY_FAILED');
    } finally {
      database.close();
    }
  });
});
