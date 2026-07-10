import { createApp } from './app';
import { loadServerConfig } from './config/env';
import { createDatabase } from './db/client';
import { createLogger } from './lib/logger';
import type { RunningServer, ServerConfig } from './types';

export function startServer(config: ServerConfig = loadServerConfig()): RunningServer {
  const logger = createLogger('server');
  const database = createDatabase({ path: config.databasePath });
  database.initialize();

  const app = createApp({ config, logger });
  const server = Bun.serve({
    fetch: (request) => app.fetch(request),
    hostname: config.host,
    port: config.port,
  });

  logger.info('server_started', {
    host: server.hostname,
    port: server.port,
    url: server.url.toString(),
    serviceName: config.serviceName,
    serviceVersion: config.serviceVersion,
    environment: config.environment,
  });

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
