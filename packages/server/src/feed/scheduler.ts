import { DEFAULT_FEED_REFRESH_INTERVAL_MS, type Feed } from '@agent-collab/contracts';

import type { FeedRepository } from '../db/feed-repository';
import type { Logger } from '../lib/logger';
import { FeedServiceError, type FeedService } from './service';

export const DEFAULT_FEED_REFRESH_CONCURRENCY = 4;

export type SchedulerTimerHandle = unknown;

export type SchedulerTimer = {
  setTimeout: (callback: () => void, delayMs: number) => SchedulerTimerHandle;
  clearTimeout: (handle: SchedulerTimerHandle) => void;
};

export type FeedRefreshRoundSummary = {
  startedAtMs: number;
  completedAtMs: number;
  dueFeedCount: number;
  succeededFeedCount: number;
  failedFeedCount: number;
};

export type FeedRefreshScheduler = {
  start: () => void;
  runDueFeeds: () => Promise<FeedRefreshRoundSummary>;
  stop: () => Promise<void>;
};

export type FeedRefreshSchedulerOptions = {
  repository: FeedRepository;
  feedService: FeedService;
  logger: Logger;
  refreshIntervalMs?: number;
  maxConcurrency?: number;
  now?: () => number;
  timer?: SchedulerTimer;
};

type SchedulerState = 'idle' | 'started' | 'stopping' | 'stopped';

const systemTimer: SchedulerTimer = {
  setTimeout: (callback, delayMs) => setTimeout(callback, delayMs),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export function createFeedRefreshScheduler(options: FeedRefreshSchedulerOptions): FeedRefreshScheduler {
  const refreshIntervalMs = options.refreshIntervalMs ?? DEFAULT_FEED_REFRESH_INTERVAL_MS;
  const maxConcurrency = options.maxConcurrency ?? DEFAULT_FEED_REFRESH_CONCURRENCY;
  assertPositiveInteger(refreshIntervalMs, 'refreshIntervalMs');
  assertPositiveInteger(maxConcurrency, 'maxConcurrency');

  const { repository, feedService, logger } = options;
  const now = options.now ?? Date.now;
  const timer = options.timer ?? systemTimer;
  let state: SchedulerState = 'idle';
  let timerHandle: SchedulerTimerHandle | undefined;
  let activeRound: Promise<FeedRefreshRoundSummary> | undefined;
  let stopping: Promise<void> | undefined;
  let terminalScheduleError: unknown;
  const retryNotBeforeByFeedId = new Map<string, number>();

  const runRound = async (): Promise<FeedRefreshRoundSummary> => {
    const startedAtMs = now();
    try {
      const dueFeeds = selectDueFeeds(repository.listFeeds(), startedAtMs, refreshIntervalMs, retryNotBeforeByFeedId);
      logger.info('feed_refresh_round_started', { startedAtMs, dueFeedCount: dueFeeds.length });

      let succeededFeedCount = 0;
      let failedFeedCount = 0;
      const failedFeedIds = new Set<string>();
      let nextFeedIndex = 0;
      const workerCount = Math.min(maxConcurrency, dueFeeds.length);
      const workers = Array.from({ length: workerCount }, async () => {
        while (nextFeedIndex < dueFeeds.length) {
          const currentIndex = nextFeedIndex;
          nextFeedIndex += 1;
          const currentFeed = dueFeeds[currentIndex];
          if (currentFeed === undefined) continue;

          try {
            await feedService.refreshFeed(currentFeed.id);
            succeededFeedCount += 1;
          } catch (error) {
            failedFeedCount += 1;
            failedFeedIds.add(currentFeed.id);
            logger.error('feed_refresh_feed_failed', {
              feedId: currentFeed.id,
              ...feedRefreshFailureDetails(error),
            });
          }
        }
      });
      await Promise.all(workers);

      const completedAtMs = now();
      for (const feedId of failedFeedIds) {
        retryNotBeforeByFeedId.set(feedId, completedAtMs + refreshIntervalMs);
      }
      const summary: FeedRefreshRoundSummary = {
        startedAtMs,
        completedAtMs,
        dueFeedCount: dueFeeds.length,
        succeededFeedCount,
        failedFeedCount,
      };
      logger.info('feed_refresh_round_completed', summary);
      return summary;
    } catch (error) {
      logger.error('feed_refresh_round_failed', {
        startedAtMs,
        completedAtMs: now(),
        error,
      });
      throw error;
    }
  };

  const beginRound = (): Promise<FeedRefreshRoundSummary> => {
    if (state === 'stopping' || state === 'stopped') {
      return Promise.reject(new Error('Feed refresh scheduler has been stopped'));
    }
    if (activeRound !== undefined) return activeRound;

    const round = runRound();
    activeRound = round;
    void round.then(
      () => {
        if (activeRound === round) activeRound = undefined;
      },
      () => {
        if (activeRound === round) activeRound = undefined;
      },
    );
    return round;
  };

  const schedule = (delayMs: number): void => {
    timerHandle = timer.setTimeout(() => {
      timerHandle = undefined;
      void executeScheduledRound();
    }, delayMs);
  };

  const scheduleNextRound = (): void => {
    if (state !== 'started') return;

    let delayMs: number;
    try {
      const currentTimeMs = now();
      const feeds = repository.listFeeds();
      synchronizeRetryDeferrals(feeds, currentTimeMs, refreshIntervalMs, retryNotBeforeByFeedId);
      delayMs = nextWakeDelay(feeds, currentTimeMs, refreshIntervalMs, retryNotBeforeByFeedId);
    } catch (error) {
      logger.error('feed_refresh_schedule_recompute_failed', { error });
      delayMs = refreshIntervalMs;
    }

    try {
      schedule(delayMs);
    } catch (error) {
      state = 'stopped';
      terminalScheduleError = error;
      logger.error('feed_refresh_schedule_failed', { delayMs, error });
    }
  };

  const executeScheduledRound = async (): Promise<void> => {
    try {
      await beginRound();
    } catch {
      // runRound emits the structured orchestration failure before rejecting.
    } finally {
      scheduleNextRound();
    }
  };

  return {
    start: () => {
      if (state !== 'idle') {
        throw new Error('Feed refresh scheduler has already been started');
      }
      state = 'started';
      try {
        schedule(0);
      } catch (error) {
        state = 'stopped';
        throw error;
      }
    },
    runDueFeeds: beginRound,
    stop: () => {
      if (stopping !== undefined) return stopping;
      if (state === 'stopped') {
        return terminalScheduleError === undefined
          ? Promise.resolve()
          : Promise.reject(
              new AggregateError([terminalScheduleError], 'Failed to stop feed refresh scheduler cleanly'),
            );
      }

      state = 'stopping';
      stopping = (async () => {
        const errors: unknown[] = [];
        if (timerHandle !== undefined) {
          try {
            timer.clearTimeout(timerHandle);
          } catch (error) {
            errors.push(error);
          } finally {
            timerHandle = undefined;
          }
        }
        if (activeRound !== undefined) {
          try {
            await activeRound;
          } catch (error) {
            errors.push(error);
          }
        }
        state = 'stopped';
        if (errors.length > 0) {
          throw new AggregateError(errors, 'Failed to stop feed refresh scheduler cleanly');
        }
      })();
      return stopping;
    },
  };
}

function selectDueFeeds(
  feeds: Feed[],
  nowMs: number,
  refreshIntervalMs: number,
  retryNotBeforeByFeedId: ReadonlyMap<string, number>,
): Feed[] {
  return feeds
    .filter(
      (feed) =>
        feed.lastCheckedAtMs + refreshIntervalMs <= nowMs &&
        (retryNotBeforeByFeedId.get(feed.id) ?? Number.NEGATIVE_INFINITY) <= nowMs,
    )
    .sort((left, right) => {
      const dueAtDifference = left.lastCheckedAtMs - right.lastCheckedAtMs;
      if (dueAtDifference !== 0) return dueAtDifference;
      if (left.id === right.id) return 0;
      return left.id < right.id ? -1 : 1;
    });
}

function nextWakeDelay(
  feeds: Feed[],
  nowMs: number,
  refreshIntervalMs: number,
  retryNotBeforeByFeedId: ReadonlyMap<string, number>,
): number {
  if (feeds.length === 0) return refreshIntervalMs;

  const nextCheckAtMs = Math.min(
    ...feeds.map((feed) =>
      Math.max(
        feed.lastCheckedAtMs + refreshIntervalMs,
        retryNotBeforeByFeedId.get(feed.id) ?? Number.NEGATIVE_INFINITY,
      ),
    ),
  );
  return Math.max(0, nextCheckAtMs - nowMs);
}

function synchronizeRetryDeferrals(
  feeds: Feed[],
  nowMs: number,
  refreshIntervalMs: number,
  retryNotBeforeByFeedId: Map<string, number>,
): void {
  const persistedFeedIds = new Set(feeds.map((feed) => feed.id));
  for (const feed of feeds) {
    if (feed.lastCheckedAtMs + refreshIntervalMs > nowMs) {
      retryNotBeforeByFeedId.delete(feed.id);
    }
  }
  for (const feedId of retryNotBeforeByFeedId.keys()) {
    if (!persistedFeedIds.has(feedId)) retryNotBeforeByFeedId.delete(feedId);
  }
}

function assertPositiveInteger(value: number, name: string): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new TypeError(`${name} must be a positive integer`);
  }
}

function feedRefreshFailureDetails(error: unknown): { code: string; message: string } {
  if (!(error instanceof FeedServiceError)) {
    return { code: 'UNKNOWN', message: 'Unexpected feed refresh failure' };
  }

  const messages: Record<FeedServiceError['code'], string> = {
    FEED_ALREADY_EXISTS: 'Feed is already subscribed',
    FEED_NOT_FOUND: 'Feed no longer exists',
    FEED_DELETE_CONFIRMATION_MISMATCH: 'Feed deletion confirmation does not match',
    FEED_DELETE_IDEMPOTENCY_CONFLICT: 'Feed deletion request identity conflicts',
    FEED_DELETE_PREVIEW_STALE: 'Feed deletion preview is stale',
    FEED_URL_BLOCKED: 'Feed URL is blocked',
    FEED_REDIRECT_BLOCKED: 'Feed redirect URL is blocked',
    FEED_FETCH_FAILED: 'Feed fetch failed',
    FEED_HTTP_ERROR: 'Feed upstream returned an HTTP error',
    FEED_FORMAT_UNSUPPORTED: 'Feed format is unsupported',
    FEED_PARSE_FAILED: 'Feed parsing failed',
  };
  return { code: error.code, message: messages[error.code] };
}
