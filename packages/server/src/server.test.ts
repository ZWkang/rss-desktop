import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { healthResponseSchema } from '@agent-collab/contracts';
import { describe, expect, test } from 'bun:test';

import { startServer } from './server';
import type { ServerConfig } from './types';

describe('startServer', () => {
  test('serves a health response through a real listening socket', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-server-smoke-'));
    const config: ServerConfig = {
      host: '127.0.0.1',
      port: 0,
      environment: 'test',
      serviceName: '@agent-collab/server',
      serviceVersion: '0.1.0',
      databasePath: join(directory, 'server.sqlite'),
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
});
