import type { SidecarReadyEvent, SidecarStartupStage } from '@agent-collab/contracts';

import { createApp } from './app';
import { loadServerConfig } from './config/env';
import { createDatabase } from './db/client';
import { createFeedRepository } from './db/feed-repository';
import { createFolderRepository } from './db/folder-repository';
import { createFeedService } from './feed/service';
import { createLogger } from './lib/logger';
import { createMediaCache } from './media/cache';
import { createMediaService } from './media/service';
import { createOpmlService } from './opml/service';
import type { Logger } from './lib/logger';
import type { RunningServer, ServerConfig } from './types';

export type StartServerOptions = {
  logger?: Logger;
};

export class ServerStartupError extends Error {
  constructor(
    readonly stage: Extract<SidecarStartupStage, 'migration' | 'listen'>,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'ServerStartupError';
  }
}

export function startServer(
  config: ServerConfig = loadServerConfig(),
  options: StartServerOptions = {},
): RunningServer {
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

  const feedRepository = createFeedRepository(database.connection);
  const folderRepository = createFolderRepository(database.connection);
  const feedService = createFeedService({ repository: feedRepository });
  const app = createApp({
    config,
    logger,
    feedService,
    folderRepository,
    mediaService: createMediaService({ cache: createMediaCache({ directory: config.mediaCachePath }) }),
    opmlService: createOpmlService({ feedRepository, folderRepository, feedService }),
  });
  let server: ReturnType<typeof Bun.serve>;
  try {
    server = Bun.serve({
      fetch: (request) => app.fetch(request),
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
    void server.stop();
    database.close();
    throw new ServerStartupError('listen', 'The local server did not report an assigned port');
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

  return {
    app,
    config,
    server,
    close: async () => {
      await server.stop();
      database.close();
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
