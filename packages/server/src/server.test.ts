import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { healthResponseSchema, sidecarReadyEventSchema } from '@agent-collab/contracts';
import { describe, expect, test } from 'bun:test';

import type { Logger, LogFields } from './lib/logger';
import { ServerStartupError, startServer } from './server';
import type { ServerConfig } from './types';

describe('startServer', () => {
  test('classifies database initialization failures as migration failures', () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-server-migration-failure-'));

    try {
      let startupError: unknown;
      try {
        startServer({
          host: '127.0.0.1',
          port: 0,
          environment: 'test',
          serviceName: '@agent-collab/server',
          serviceVersion: '0.1.0',
          databasePath: directory,
          mediaCachePath: join(directory, 'media-cache'),
        });
      } catch (error) {
        startupError = error;
      }
      expect(startupError).toBeInstanceOf(ServerStartupError);
      expect(startupError).toMatchObject({ stage: 'migration' });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('serves a health response through a real listening socket', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-server-smoke-'));
    const config: ServerConfig = {
      host: '127.0.0.1',
      port: 0,
      environment: 'test',
      serviceName: '@agent-collab/server',
      serviceVersion: '0.1.0',
      databasePath: join(directory, 'server.sqlite'),
      mediaCachePath: join(directory, 'media-cache'),
    };
    const runningServer = startServer(config);

    try {
      const response = await fetch(new URL('/api/health', runningServer.server.url));
      const parsed = healthResponseSchema.parse(await response.json());

      expect(response.status).toBe(200);
      expect(parsed.data.status).toBe('ok');
      expect(parsed.data.serviceName).toBe('@agent-collab/server');
    } finally {
      await runningServer.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('emits a structured sidecar readiness event with the assigned port', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-server-ready-'));
    const infoEntries: Array<{ message: string; fields?: LogFields }> = [];
    const noop = (): void => {};
    const logger: Logger = {
      debug: noop,
      info: (message, fields) => infoEntries.push({ message, fields }),
      warn: noop,
      error: noop,
      child: () => logger,
    };
    const runningServer = startServer(
      {
        host: '127.0.0.1',
        port: 0,
        environment: 'test',
        serviceName: '@agent-collab/server',
        serviceVersion: '0.1.0',
        databasePath: join(directory, 'server.sqlite'),
        mediaCachePath: join(directory, 'media-cache'),
      },
      { logger },
    );

    try {
      const readyEntry = infoEntries.find((entry) => entry.message === 'sidecar_ready');
      const readyEvent = sidecarReadyEventSchema.parse(readyEntry?.fields);
      const assignedPort = runningServer.server.port;
      if (assignedPort === undefined) {
        throw new Error('Expected Bun to expose the assigned server port');
      }

      expect(readyEvent.port).toBe(assignedPort);
      expect(readyEvent.pid).toBe(process.pid);
    } finally {
      await runningServer.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
