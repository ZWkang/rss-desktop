import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { DEFAULT_FEED_REFRESH_INTERVAL_MS, type Feed, type RefreshFeedResponse } from '@agent-collab/contracts';
import { describe, expect, test } from 'bun:test';

import { createDatabase } from '../db/client';
import { createFeedRepository, type FeedRepository } from '../db/feed-repository';
import type { Logger, LogFields } from '../lib/logger';
import { createFeedService, FeedServiceError, type FeedService } from './service';
import {
  createFeedRefreshScheduler,
  DEFAULT_FEED_REFRESH_CONCURRENCY,
  type SchedulerTimer,
  type SchedulerTimerHandle,
} from './scheduler';

type LogEntry = { level: 'info' | 'error'; message: string; fields?: LogFields };

describe('createFeedRefreshScheduler', () => {
  test('refreshes only persisted-due feeds in a stable order and reports the round summary', async () => {
    const nowMs = 10_000;
    const intervalMs = 1_000;
    const refreshOrder: string[] = [];
    const logs: LogEntry[] = [];
    const scheduler = createFeedRefreshScheduler({
      repository: listOnlyRepository([
        feed('not-due', nowMs - intervalMs + 1),
        feed('same-time-b', nowMs - intervalMs),
        feed('oldest', nowMs - intervalMs - 1),
        feed('same-time-a', nowMs - intervalMs),
      ]),
      feedService: serviceWithRefresh(async (feedId) => {
        refreshOrder.push(feedId);
        return refreshResult(feedId, nowMs);
      }),
      logger: capturingLogger(logs),
      refreshIntervalMs: intervalMs,
      maxConcurrency: 1,
      now: sequenceClock(nowMs, nowMs + 25),
    });

    await expect(scheduler.runDueFeeds()).resolves.toEqual({
      startedAtMs: nowMs,
      completedAtMs: nowMs + 25,
      dueFeedCount: 3,
      succeededFeedCount: 3,
      failedFeedCount: 0,
    });
    expect(refreshOrder).toEqual(['oldest', 'same-time-a', 'same-time-b']);
    expect(logs).toContainEqual({
      level: 'info',
      message: 'feed_refresh_round_started',
      fields: { startedAtMs: nowMs, dueFeedCount: 3 },
    });
    expect(logs).toContainEqual({
      level: 'info',
      message: 'feed_refresh_round_completed',
      fields: {
        startedAtMs: nowMs,
        completedAtMs: nowMs + 25,
        dueFeedCount: 3,
        succeededFeedCount: 3,
        failedFeedCount: 0,
      },
    });
  });

  test('uses a bounded worker pool', async () => {
    let activeCount = 0;
    let maximumActiveCount = 0;
    let startedCount = 0;
    const releases: Array<() => void> = [];
    const scheduler = createFeedRefreshScheduler({
      repository: listOnlyRepository(Array.from({ length: 7 }, (_, index) => feed(`feed-${index}`, 0))),
      feedService: serviceWithRefresh(async (feedId) => {
        startedCount += 1;
        activeCount += 1;
        maximumActiveCount = Math.max(maximumActiveCount, activeCount);
        await new Promise<void>((resolve) => releases.push(resolve));
        activeCount -= 1;
        return refreshResult(feedId, 2_000);
      }),
      logger: capturingLogger([]),
      refreshIntervalMs: 1_000,
      maxConcurrency: 2,
      now: () => 2_000,
    });

    const round = scheduler.runDueFeeds();
    await waitFor(() => releases.length === 2);
    while (startedCount < 7) {
      for (const release of releases.splice(0)) release();
      await waitFor(() => releases.length > 0 || startedCount === 7);
    }
    for (const release of releases.splice(0)) release();

    const summary = await round;
    expect(summary.succeededFeedCount).toBe(7);
    expect(maximumActiveCount).toBe(2);
  });

  test('isolates feed failures and logs only the feed id, code, and message', async () => {
    const attemptedFeedIds: string[] = [];
    const logs: LogEntry[] = [];
    const scheduler = createFeedRefreshScheduler({
      repository: listOnlyRepository([feed('feed-a', 0), feed('feed-b', 0), feed('feed-c', 0)]),
      feedService: serviceWithRefresh(async (feedId) => {
        attemptedFeedIds.push(feedId);
        if (feedId === 'feed-b') {
          throw new FeedServiceError('FEED_FETCH_FAILED', 'upstream unavailable');
        }
        return refreshResult(feedId, 2_000);
      }),
      logger: capturingLogger(logs),
      refreshIntervalMs: 1_000,
      maxConcurrency: 1,
      now: () => 2_000,
    });

    await expect(scheduler.runDueFeeds()).resolves.toMatchObject({
      dueFeedCount: 3,
      succeededFeedCount: 2,
      failedFeedCount: 1,
    });
    expect(attemptedFeedIds).toEqual(['feed-a', 'feed-b', 'feed-c']);
    const failureEntry = logs.find((entry) => entry.message === 'feed_refresh_feed_failed');
    expect(failureEntry).toEqual({
      level: 'error',
      message: 'feed_refresh_feed_failed',
      fields: { feedId: 'feed-b', code: 'FEED_FETCH_FAILED', message: 'Feed fetch failed' },
    });
    expect(failureEntry?.fields).not.toHaveProperty('url');
    expect(failureEntry?.fields).not.toHaveProperty('body');
  });

  test('defers retry after an unexpected failure that leaves persisted due state unchanged', async () => {
    const timer = new ControlledTimer();
    const logs: LogEntry[] = [];
    let refreshCount = 0;
    const scheduler = createFeedRefreshScheduler({
      repository: listOnlyRepository([feed('feed-a', 0)]),
      feedService: serviceWithRefresh(async () => {
        refreshCount += 1;
        throw new Error('failed for https://user:password@example.com/feed.xml?token=secret');
      }),
      logger: capturingLogger(logs),
      refreshIntervalMs: 1_000,
      now: () => 2_000,
      timer,
    });

    scheduler.start();
    timer.runNext();
    await waitFor(() => timer.pendingDelays().length === 1);

    expect(refreshCount).toBe(1);
    expect(timer.pendingDelays()).toEqual([1_000]);
    expect(logs.find((entry) => entry.message === 'feed_refresh_feed_failed')).toEqual({
      level: 'error',
      message: 'feed_refresh_feed_failed',
      fields: { feedId: 'feed-a', code: 'UNKNOWN', message: 'Unexpected feed refresh failure' },
    });
    expect(JSON.stringify(logs)).not.toContain('token=secret');
    expect(JSON.stringify(logs)).not.toContain('password');
    await scheduler.stop();
  });

  test('validates the public interval and private concurrency defaults', () => {
    const baseOptions = {
      repository: listOnlyRepository([]),
      feedService: serviceWithRefresh(async (feedId) => refreshResult(feedId, 0)),
      logger: capturingLogger([]),
    };

    expect(DEFAULT_FEED_REFRESH_INTERVAL_MS).toBe(1_800_000);
    expect(DEFAULT_FEED_REFRESH_CONCURRENCY).toBe(4);
    expect(() => createFeedRefreshScheduler({ ...baseOptions, refreshIntervalMs: 0 })).toThrow(
      'refreshIntervalMs must be a positive integer',
    );
    expect(() => createFeedRefreshScheduler({ ...baseOptions, maxConcurrency: 1.5 })).toThrow(
      'maxConcurrency must be a positive integer',
    );
  });

  test('starts once with a zero-delay round and recomputes the next wake from persisted state', async () => {
    const timer = new ControlledTimer();
    let feeds = [feed('feed-a', 9_400), feed('feed-b', 9_800)];
    const scheduler = createFeedRefreshScheduler({
      repository: listOnlyRepository(() => feeds),
      feedService: serviceWithRefresh(async (feedId) => {
        feeds = feeds.map((item) => (item.id === feedId ? { ...item, lastCheckedAtMs: 10_000 } : item));
        return refreshResult(feedId, 10_000);
      }),
      logger: capturingLogger([]),
      refreshIntervalMs: 500,
      now: () => 10_000,
      timer,
    });

    scheduler.start();
    expect(timer.pendingDelays()).toEqual([0]);
    expect(() => scheduler.start()).toThrow('Feed refresh scheduler has already been started');

    timer.runNext();
    await waitFor(() => timer.pendingDelays().length === 1);
    expect(timer.pendingDelays()).toEqual([300]);
  });

  test('logs scheduled orchestration failures and keeps the future timer alive', async () => {
    const timer = new ControlledTimer();
    const logs: LogEntry[] = [];
    let listCallCount = 0;
    const repository = listOnlyRepository(() => {
      listCallCount += 1;
      if (listCallCount === 1) throw new Error('database unavailable');
      return [];
    });
    const scheduler = createFeedRefreshScheduler({
      repository,
      feedService: serviceWithRefresh(async (feedId) => refreshResult(feedId, 0)),
      logger: capturingLogger(logs),
      refreshIntervalMs: 1_000,
      now: () => 2_000,
      timer,
    });

    scheduler.start();
    timer.runNext();
    await waitFor(() => timer.pendingDelays().length === 1);

    expect(logs).toContainEqual({
      level: 'error',
      message: 'feed_refresh_round_failed',
      fields: {
        startedAtMs: 2_000,
        completedAtMs: 2_000,
        error: expect.objectContaining({ message: 'database unavailable' }),
      },
    });
    expect(timer.pendingDelays()).toEqual([1_000]);
    await scheduler.stop();
  });

  test('surfaces a runtime timer scheduling failure again when stopped', async () => {
    let scheduledCallback: (() => void) | undefined;
    let scheduleCount = 0;
    const scheduler = createFeedRefreshScheduler({
      repository: listOnlyRepository([]),
      feedService: serviceWithRefresh(async (feedId) => refreshResult(feedId, 0)),
      logger: capturingLogger([]),
      refreshIntervalMs: 1_000,
      now: () => 2_000,
      timer: {
        setTimeout: (callback) => {
          scheduleCount += 1;
          if (scheduleCount === 2) throw new Error('timer unavailable');
          scheduledCallback = callback;
          return scheduleCount;
        },
        clearTimeout: () => {},
      },
    });

    scheduler.start();
    scheduledCallback?.();
    await waitFor(() => scheduleCount === 2);

    await expect(scheduler.stop()).rejects.toEqual(
      expect.objectContaining({ message: 'Failed to stop feed refresh scheduler cleanly' }),
    );
  });

  test('stop clears the pending timer and waits for the active round', async () => {
    const timer = new ControlledTimer();
    let releaseRefresh: (() => void) | undefined;
    const scheduler = createFeedRefreshScheduler({
      repository: listOnlyRepository([feed('feed-a', 0)]),
      feedService: serviceWithRefresh(
        (feedId) =>
          new Promise((resolve) => {
            releaseRefresh = () => resolve(refreshResult(feedId, 2_000));
          }),
      ),
      logger: capturingLogger([]),
      refreshIntervalMs: 1_000,
      now: () => 2_000,
      timer,
    });

    scheduler.start();
    timer.runNext();
    await waitFor(() => releaseRefresh !== undefined);
    let stopped = false;
    const stopping = scheduler.stop().then(() => {
      stopped = true;
    });

    await Promise.resolve();
    expect(stopped).toBe(false);
    expect(timer.pendingDelays()).toEqual([]);
    releaseRefresh?.();
    await stopping;
    expect(stopped).toBe(true);
    expect(timer.pendingDelays()).toEqual([]);
    await expect(scheduler.stop()).resolves.toBeUndefined();
  });

  test('shares FeedService single-flight with a simultaneous manual refresh', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-scheduler-single-flight-'));
    const database = createDatabase({ path: join(directory, 'feeds.sqlite') });
    database.initialize();
    let requestCount = 0;
    let releaseRefresh: (() => void) | undefined;
    const upstream = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: async () => {
        requestCount += 1;
        if (requestCount === 2) {
          await new Promise<void>((resolve) => {
            releaseRefresh = resolve;
          });
        }
        return new Response(RSS_FIXTURE, { headers: { 'content-type': 'application/rss+xml' } });
      },
    });

    try {
      const repository = createFeedRepository(database.connection);
      const service = createFeedService({
        repository,
        addressPolicy: { assertAllowed: async (): Promise<void> => {} },
      });
      const created = await service.createFeed({ url: new URL('/feed.xml', upstream.url).toString() });
      const scheduler = createFeedRefreshScheduler({
        repository,
        feedService: service,
        logger: capturingLogger([]),
        refreshIntervalMs: 1_000,
        now: () => created.checkedAtMs + 1_000,
      });

      const manualRefresh = service.refreshFeed(created.feed.id);
      await waitFor(() => requestCount === 2 && releaseRefresh !== undefined);
      const scheduledRound = scheduler.runDueFeeds();
      await Bun.sleep(10);
      expect(requestCount).toBe(2);

      releaseRefresh?.();
      await expect(manualRefresh).resolves.toMatchObject({ feed: { id: created.feed.id } });
      await expect(scheduledRound).resolves.toMatchObject({
        dueFeedCount: 1,
        succeededFeedCount: 1,
        failedFeedCount: 0,
      });
      expect(requestCount).toBe(2);
    } finally {
      await upstream.stop();
      database.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

class ControlledTimer implements SchedulerTimer {
  readonly #tasks = new Map<number, { callback: () => void; delayMs: number }>();
  #nextId = 1;

  setTimeout = (callback: () => void, delayMs: number): SchedulerTimerHandle => {
    const id = this.#nextId;
    this.#nextId += 1;
    this.#tasks.set(id, { callback, delayMs });
    return id;
  };

  clearTimeout = (handle: SchedulerTimerHandle): void => {
    this.#tasks.delete(Number(handle));
  };

  pendingDelays(): number[] {
    return [...this.#tasks.values()].map((task) => task.delayMs);
  }

  runNext(): void {
    const next = this.#tasks.entries().next().value as [number, { callback: () => void; delayMs: number }] | undefined;
    if (next === undefined) throw new Error('Expected a pending timer');
    this.#tasks.delete(next[0]);
    next[1].callback();
  }
}

function feed(id: string, lastCheckedAtMs: number): Feed {
  return {
    id,
    url: `https://example.com/${id}.xml`,
    siteUrl: null,
    title: id,
    description: null,
    format: 'rss',
    folderId: null,
    lastCheckedAtMs,
    lastSuccessfulAtMs: lastCheckedAtMs,
    lastHttpStatus: 200,
    consecutiveFailureCount: 0,
    lastError: null,
    entryCount: 0,
    createdAtMs: lastCheckedAtMs,
  };
}

function listOnlyRepository(feeds: Feed[] | (() => Feed[])): FeedRepository {
  return {
    listFeeds: () => (typeof feeds === 'function' ? feeds() : feeds),
  } as FeedRepository;
}

function serviceWithRefresh(refreshFeed: FeedService['refreshFeed']): FeedService {
  return { refreshFeed } as FeedService;
}

function refreshResult(feedId: string, checkedAtMs: number): RefreshFeedResponse['data'] {
  return {
    feed: feed(feedId, checkedAtMs),
    status: 'unchanged',
    checkedAtMs,
    insertedEntryCount: 0,
    revisedEntryCount: 0,
    unchangedEntryCount: 0,
    ruleEvaluationStatus: 'not-needed',
  };
}

function capturingLogger(entries: LogEntry[]): Logger {
  const noop = (): void => {};
  const logger: Logger = {
    debug: noop,
    info: (message, fields) => entries.push({ level: 'info', message, fields }),
    warn: noop,
    error: (message, fields) => entries.push({ level: 'error', message, fields }),
    child: () => logger,
  };
  return logger;
}

function sequenceClock(...values: number[]): () => number {
  let index = 0;
  return () => values[Math.min(index++, values.length - 1)] ?? 0;
}

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (predicate()) return;
    await Bun.sleep(1);
  }
  throw new Error('Timed out waiting for scheduler test state');
}

const RSS_FIXTURE = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Scheduler fixture</title>
    <link>https://example.com/</link>
    <description>Scheduler fixture</description>
    <item>
      <guid>entry-1</guid>
      <title>Entry one</title>
      <link>https://example.com/entry-1</link>
    </item>
  </channel>
</rss>`;
