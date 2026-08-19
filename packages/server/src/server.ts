import type { SidecarReadyEvent, SidecarStartupStage } from '@agent-collab/contracts';
import { resolve } from 'node:path';

import { createAdvancedSearchIndexBuilder } from './advanced-search/index-builder';
import { createAdvancedSearchFeedTransactionConsumer } from './advanced-search/feed-consumer';
import { createAdvancedSearchIndexWorker } from './advanced-search/index-worker';
import { createAdvancedSearchRepository } from './advanced-search/query-repository';
import { createAdvancedSearchEntryEvaluator } from './advanced-search/query-repository';
import { createAdvancedSearchService } from './advanced-search/service';
import { createApp } from './app';
import { loadServerConfig } from './config/env';
import { createDatabase } from './db/client';
import { createContentRepository } from './db/content-repository';
import { createFeedRepository } from './db/feed-repository';
import { createFolderRepository } from './db/folder-repository';
import { createReadingRepository } from './db/reading-repository';
import { createReadingDataRepository } from './db/reading-data-repository';
import { createRevisionRepository } from './db/revision-repository';
import { createSearchRepository } from './db/search-repository';
import { createTagFeedTransactionConsumer, createTagRepository } from './db/tag-repository';
import { createSavedSearchRuleRepository } from './db/saved-search-rule-repository';
import { createRuleEvaluationRepository } from './db/rule-evaluation-repository';
import { createFeedDiscoveryService } from './feed/discovery-service';
import { fetchContentDocument, type ContentAddressPolicy } from './content/fetcher';
import { createContentService } from './content/service';
import { normalizeFeedUrl, type FeedAddressPolicy } from './feed/fetcher';
import {
  createFeedRefreshScheduler,
  type FeedRefreshScheduler,
  type FeedRefreshSchedulerOptions,
} from './feed/scheduler';
import { createFeedService } from './feed/service';
import { createLogger } from './lib/logger';
import { createMediaCache } from './media/cache';
import { createMediaService } from './media/service';
import { createOpmlService } from './opml/service';
import { createReadingService } from './reading/service';
import { createReadingDataService } from './reading-data/service';
import { createRevisionService } from './revision/service';
import { createSearchService } from './search/service';
import { createTagService } from './tag/service';
import { createSavedSearchService } from './saved-search/service';
import { createRuleService } from './rule/service';
import { createRuleEvaluationService } from './rule/evaluation-service';
import {
  createDuplicateEffectiveContentChangedConsumer,
  createDuplicateGroupFeedTransactionConsumer,
} from './duplicate/change-consumers';
import { createDuplicateGroupService, DuplicateGroupServiceError } from './duplicate/service';
import type { Logger } from './lib/logger';
import type { RunningServer, ServerConfig } from './types';

export type StartServerOptions = {
  logger?: Logger;
  contentAddressPolicy?: ContentAddressPolicy;
  feedAddressPolicy?: FeedAddressPolicy;
  scheduler?: Omit<FeedRefreshSchedulerOptions, 'repository' | 'feedService' | 'logger'>;
};

export class ServerStartupError extends Error {
  constructor(
    readonly stage: Extract<SidecarStartupStage, 'migration' | 'listen' | 'scheduler'>,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'ServerStartupError';
  }
}

export async function startServer(
  config: ServerConfig = loadServerConfig(),
  options: StartServerOptions = {},
): Promise<RunningServer> {
  const logger = options.logger ?? createLogger('server');
  let database: ReturnType<typeof createDatabase> | undefined;
  try {
    database = createDatabase({ path: config.databasePath });
    database.initialize();
  } catch (error) {
    if (database !== undefined) {
      try {
        database.close();
      } catch (closeError) {
        throw new ServerStartupError(
          'migration',
          `Failed to initialize the local database: ${errorMessage(error)}; database cleanup also failed: ${errorMessage(closeError)}`,
          { cause: new AggregateError([error, closeError]) },
        );
      }
    }
    throw new ServerStartupError('migration', `Failed to initialize the local database: ${errorMessage(error)}`, {
      cause: error,
    });
  }

  const searchResourceRoot = config.searchResourcesPath ?? resolve(import.meta.dir, '../resources/advanced-search');
  const definitions = createSavedSearchRuleRepository(database.connection);
  const evaluationRepository = createRuleEvaluationRepository(database.connection, definitions);
  const advancedSearchRepository = createAdvancedSearchRepository({
    connection: database.connection,
    resourceRoot: searchResourceRoot,
  });
  const advancedSearchBuilder = createAdvancedSearchIndexBuilder({
    connection: database.connection,
    resourceRoot: searchResourceRoot,
  });
  const advancedSearchService = createAdvancedSearchService({
    repository: advancedSearchRepository,
    builder: advancedSearchBuilder,
  });
  const ruleEvaluationService = createRuleEvaluationService({
    repository: evaluationRepository,
    definitions,
    evaluator: createAdvancedSearchEntryEvaluator({
      connection: database.connection,
      resourceRoot: searchResourceRoot,
    }),
    advancedSearchService,
  });
  const duplicateGroupService = createDuplicateGroupService({ connection: database.connection });
  const feedRepository = createFeedRepository(database.connection, {
    transactionConsumers: [
      createTagFeedTransactionConsumer(),
      createAdvancedSearchFeedTransactionConsumer(),
      createDuplicateGroupFeedTransactionConsumer(),
    ],
  });
  const contentRepository = createContentRepository(database.connection, {
    effectiveContentChangedConsumers: [createDuplicateEffectiveContentChangedConsumer()],
  });
  const folderRepository = createFolderRepository(database.connection);
  const feedDiscoveryService = createFeedDiscoveryService({ addressPolicy: options.feedAddressPolicy });
  const feedService = createFeedService({
    repository: feedRepository,
    addressPolicy: options.feedAddressPolicy,
    enqueueRuleEvaluation: (changeSet) => {
      ruleEvaluationService.enqueue(changeSet);
    },
  });
  const readingService = createReadingService({ repository: createReadingRepository(database.connection) });
  const advancedSearchWorker = createAdvancedSearchIndexWorker({
    repository: advancedSearchRepository,
    builder: advancedSearchBuilder,
    logger: logger.child('advanced-search-worker'),
    onCurrentIndexReady: () => {
      ruleEvaluationService.evaluatePending();
    },
  });
  try {
    duplicateGroupService.assertReady();
    const duplicateStatus = duplicateGroupService.getStatus();
    if (duplicateStatus.availability === 'unavailable' || duplicateStatus.freshness === 'stale') {
      try {
        await duplicateGroupService.rebuild();
      } catch (error) {
        if (!(error instanceof DuplicateGroupServiceError) || error.code !== 'DUPLICATE_REBUILD_FAILED') {
          throw error;
        }
        if (duplicateGroupService.getStatus().recentFailure === null) {
          throw error;
        }
        logger.error('duplicate_group_rebuild_failed', { error });
      }
    }
  } catch (error) {
    database.close();
    throw new ServerStartupError('migration', `Failed to initialize duplicate groups: ${errorMessage(error)}`, {
      cause: error,
    });
  }
  const app = createApp({
    config,
    logger,
    contentService: createContentService({
      repository: contentRepository,
      fetchDocument: (url) =>
        fetchContentDocument(url, {
          addressPolicy: options.contentAddressPolicy,
        }),
    }),
    feedDiscoveryService,
    feedService,
    folderRepository,
    mediaService: createMediaService({ cache: createMediaCache({ directory: config.mediaCachePath }) }),
    opmlService: createOpmlService({ feedRepository, folderRepository, feedService }),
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
    savedSearchService: createSavedSearchService({
      repository: definitions,
      advancedSearchService,
    }),
    ruleService: createRuleService({ repository: definitions }),
    ruleEvaluationService,
  });
  let server: ReturnType<typeof Bun.serve>;
  try {
    server = Bun.serve({
      fetch: (request, bunServer) => {
        if (new URL(request.url).pathname === '/api/events') {
          bunServer.timeout(request, 0);
        }
        return app.fetch(request);
      },
      hostname: config.host,
      port: config.port,
    });
  } catch (error) {
    database.close();
    throw new ServerStartupError('listen', `Failed to listen for local service requests: ${errorMessage(error)}`, {
      cause: error,
    });
  }
  const assignedPort = server.port;
  if (assignedPort === undefined) {
    await server.stop();
    database.close();
    throw new ServerStartupError('listen', 'The local server did not report an assigned port');
  }

  const schedulerLogger = logger.child('feed-refresh-scheduler');
  let scheduler: FeedRefreshScheduler;
  try {
    advancedSearchWorker.start();
    scheduler = createFeedRefreshScheduler({
      repository: feedRepository,
      feedService,
      logger: schedulerLogger,
      ...options.scheduler,
    });
    scheduler.start();
  } catch (error) {
    logger.error('feed_refresh_scheduler_start_failed', { error });
    const cleanupErrors: unknown[] = [];
    try {
      await server.stop(true);
    } catch (stopError) {
      logger.error('server_startup_listener_cleanup_failed', { error: stopError });
      cleanupErrors.push(stopError);
    }
    try {
      await advancedSearchWorker.stop();
    } catch (workerStopError) {
      cleanupErrors.push(workerStopError);
    }
    try {
      database.close();
    } catch (closeError) {
      cleanupErrors.push(closeError);
    }
    const cause = cleanupErrors.length === 0 ? error : new AggregateError([error, ...cleanupErrors]);
    throw new ServerStartupError('scheduler', `Failed to start the feed refresh scheduler: ${errorMessage(error)}`, {
      cause,
    });
  }

  const readyEvent: SidecarReadyEvent = {
    type: 'sidecar-ready',
    protocolVersion: 1,
    host: config.host,
    port: assignedPort,
    pid: process.pid,
    serviceName: config.serviceName,
    serviceVersion: config.serviceVersion,
  };
  logger.info('sidecar_ready', readyEvent);

  let closing: Promise<void> | undefined;

  return {
    app,
    config,
    server,
    close: () => {
      if (closing !== undefined) return closing;
      closing = (async () => {
        const errors: unknown[] = [];
        try {
          await scheduler.stop();
        } catch (error) {
          logger.error('feed_refresh_scheduler_stop_failed', { error });
          errors.push(error);
        }
        try {
          await server.stop();
        } catch (error) {
          logger.error('server_listener_stop_failed', { error });
          errors.push(error);
        }
        try {
          await advancedSearchWorker.stop();
        } catch (error) {
          logger.error('advanced_search_worker_stop_failed', { error });
          errors.push(error);
        }
        try {
          database.close();
        } catch (error) {
          logger.error('server_database_close_failed', { error });
          errors.push(error);
        }
        if (errors.length > 0) {
          throw new AggregateError(errors, 'Failed to close the local server cleanly');
        }
      })();
      return closing;
    },
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function registerProcessShutdown(runningServer: RunningServer): void {
  const logger = createLogger('server:shutdown');
  let isClosing = false;

  const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
    if (isClosing) {
      return;
    }

    isClosing = true;
    logger.info('server_shutdown_started', { signal });

    try {
      await runningServer.close();
      logger.info('server_shutdown_completed', { signal });
      process.exit(0);
    } catch (error) {
      logger.error('server_shutdown_failed', { signal, error });
      process.exit(1);
    }
  };

  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
}
