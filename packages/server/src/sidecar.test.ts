import { constants, existsSync, mkdtempSync, rmSync, accessSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';

import { apiErrorResponseSchema, healthResponseSchema, sidecarReadyEventSchema } from '@agent-collab/contracts';
import { describe, expect, test } from 'bun:test';

const SIDECAR_RUNTIME = join(import.meta.dir, '../dist/sidecar/agent-collab-bun');
const SIDECAR_ENTRYPOINT = join(import.meta.dir, '../dist/sidecar/agent-collab-server.js');

describe('bundled local sidecar', () => {
  test('starts its bundled runtime without Bun on PATH, authenticates health requests, and shuts down cleanly', async () => {
    expect(existsSync(SIDECAR_RUNTIME)).toBe(true);
    expect(existsSync(SIDECAR_ENTRYPOINT)).toBe(true);
    accessSync(SIDECAR_RUNTIME, constants.X_OK);

    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-compiled-sidecar-'));
    const localApiToken = 'compiled-sidecar-test-token';
    const child = spawn(SIDECAR_RUNTIME, [SIDECAR_ENTRYPOINT], {
      env: {
        DATABASE_PATH: join(directory, 'sidecar.sqlite'),
        MEDIA_CACHE_PATH: join(directory, 'media-cache'),
        LOCAL_API_TOKEN: localApiToken,
        NODE_ENV: 'test',
        PATH: '/usr/bin:/bin',
        SERVER_PORT: '0',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    try {
      const readyEvent = await waitForReadyEvent(child);
      const baseUrl = `http://${readyEvent.host}:${readyEvent.port}`;

      const unauthorizedResponse = await fetch(`${baseUrl}/api/health`);
      const unauthorizedBody = apiErrorResponseSchema.parse(await unauthorizedResponse.json());
      expect(unauthorizedResponse.status).toBe(401);
      expect(unauthorizedBody.error.code).toBe('UNAUTHORIZED');

      const healthResponse = await fetch(`${baseUrl}/api/health`, {
        headers: { authorization: `Bearer ${localApiToken}` },
      });
      const healthBody = healthResponseSchema.parse(await healthResponse.json());
      expect(healthResponse.status).toBe(200);
      expect(healthBody.data.status).toBe('ok');
    } finally {
      child.kill('SIGTERM');
      const exitCode = await waitForExit(child);
      rmSync(directory, { recursive: true, force: true });
      expect(exitCode).toBe(0);
    }
  });
});

function waitForReadyEvent(child: ReturnType<typeof spawn>): Promise<ReturnType<typeof sidecarReadyEventSchema.parse>> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Timed out waiting for the sidecar readiness event')), 10_000);
    let stdoutBuffer = '';
    let stderrBuffer = '';

    child.on('error', (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderrBuffer += chunk.toString('utf8');
    });
    child.stdout?.on('data', (chunk: Buffer) => {
      stdoutBuffer += chunk.toString('utf8');
      const lines = stdoutBuffer.split('\n');
      stdoutBuffer = lines.pop() ?? '';

      for (const line of lines) {
        if (line.length === 0) {
          continue;
        }

        const candidate: unknown = JSON.parse(line);
        const parsed = sidecarReadyEventSchema.safeParse(candidate);
        if (parsed.success) {
          clearTimeout(timeout);
          resolve(parsed.data);
          return;
        }
      }
    });
    child.on('exit', (code, signal) => {
      clearTimeout(timeout);
      reject(
        new Error(
          `Sidecar exited before ready (code=${String(code)}, signal=${String(signal)}): ${stderrBuffer.trim()}`,
        ),
      );
    });
  });
}

function waitForExit(child: ReturnType<typeof spawn>): Promise<number | null> {
  if (child.exitCode !== null) {
    return Promise.resolve(child.exitCode);
  }

  return new Promise((resolve) => child.once('exit', (code) => resolve(code)));
}
