import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { feedListResponseSchema, healthResponseSchema } from '@agent-collab/contracts';
import { afterEach, describe, expect, test } from 'vitest';

import { createLocalServiceManager, type LocalServiceManager } from '@/local-service/manager';
import { resolveLocalSidecarPaths } from '@/local-service/path';

const SIDECAR_RUNTIME = join(import.meta.dirname, '../../../../server/dist/sidecar/agent-collab-bun');
const SIDECAR_ENTRYPOINT = join(import.meta.dirname, '../../../../server/dist/sidecar/agent-collab-server.js');

let manager: LocalServiceManager | undefined;
let testDirectory: string | undefined;

afterEach(async () => {
  await manager?.stop();
  if (testDirectory !== undefined) {
    rmSync(testDirectory, { recursive: true, force: true });
  }
  manager = undefined;
  testDirectory = undefined;
});

describe('local service manager', () => {
  test('resolves the sidecar from application resources when packaged', () => {
    expect(
      resolveLocalSidecarPaths({
        isPackaged: true,
        resourcesPath: '/Applications/Agent Collab.app/Contents/Resources',
        desktopPackagePath: '/workspace/packages/desktop',
      }),
    ).toEqual({
      runtimePath: '/Applications/Agent Collab.app/Contents/Resources/agent-collab-bun',
      entrypointPath: '/Applications/Agent Collab.app/Contents/Resources/agent-collab-server.js',
    });

    expect(
      resolveLocalSidecarPaths({
        isPackaged: false,
        resourcesPath: '/unused',
        desktopPackagePath: '/workspace/packages/desktop',
      }),
    ).toEqual({
      runtimePath: '/workspace/packages/server/dist/sidecar/agent-collab-bun',
      entrypointPath: '/workspace/packages/server/dist/sidecar/agent-collab-server.js',
    });
  });

  test('owns a real bundled sidecar without exposing its token or endpoint', async () => {
    expect(existsSync(SIDECAR_RUNTIME)).toBe(true);
    expect(existsSync(SIDECAR_ENTRYPOINT)).toBe(true);
    testDirectory = mkdtempSync(join(tmpdir(), 'agent-collab-desktop-sidecar-'));
    const databasePath = join(testDirectory, 'rss-reader.sqlite');
    const mediaCachePath = join(testDirectory, 'media-cache');
    manager = createLocalServiceManager({
      runtimePath: SIDECAR_RUNTIME,
      entrypointPath: SIDECAR_ENTRYPOINT,
      databasePath,
      mediaCachePath,
      startupTimeoutMs: 10_000,
    });

    expect(manager.getStatus()).toEqual({ status: 'starting' });

    await manager.start();

    expect(manager.getStatus()).toEqual({ status: 'ready' });
    const response = await manager.request('/api/health');
    const health = healthResponseSchema.parse(await response.json());
    expect(response.status).toBe(200);
    expect(health.data.status).toBe('ok');
    const feedsResponse = await manager.request('/api/feeds');
    expect(feedListResponseSchema.parse(await feedsResponse.json()).data.feeds).toEqual([]);
    const mediaCacheResponse = await manager.request('/api/media/cache');
    expect(await mediaCacheResponse.json()).toEqual({
      success: true,
      data: { byteCount: 0, entryCount: 0, maxByteCount: 1_073_741_824 },
    });
    expect(existsSync(databasePath)).toBe(true);
    expect(existsSync(mediaCachePath)).toBe(true);
    expect(Object.keys(manager)).not.toContain('localApiToken');
    expect(Object.keys(manager)).not.toContain('baseUrl');
  });

  test('keeps a startup timeout classified as a startup failure after terminating the child', async () => {
    testDirectory = mkdtempSync(join(tmpdir(), 'agent-collab-desktop-sidecar-timeout-'));
    const runtimePath = join(testDirectory, 'never-ready');
    const entrypointPath = join(testDirectory, 'sidecar-entry.js');
    writeFileSync(runtimePath, '#!/bin/sh\nsleep 30\n');
    writeFileSync(entrypointPath, '');
    chmodSync(runtimePath, 0o700);
    manager = createLocalServiceManager({
      runtimePath,
      entrypointPath,
      databasePath: join(testDirectory, 'rss-reader.sqlite'),
      mediaCachePath: join(testDirectory, 'media-cache'),
      startupTimeoutMs: 10,
    });

    await expect(manager.start()).rejects.toThrow('Timed out waiting 10ms');
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(manager.getStatus()).toMatchObject({
      status: 'failed',
      error: { stage: 'startup' },
    });
  });

  test('reports a missing executable as an explicit startup failure', async () => {
    testDirectory = mkdtempSync(join(tmpdir(), 'agent-collab-desktop-sidecar-missing-'));
    manager = createLocalServiceManager({
      runtimePath: join(testDirectory, 'missing-sidecar-runtime'),
      entrypointPath: join(testDirectory, 'missing-sidecar-entrypoint.js'),
      databasePath: join(testDirectory, 'rss-reader.sqlite'),
      mediaCachePath: join(testDirectory, 'media-cache'),
      startupTimeoutMs: 100,
    });

    await expect(manager.start()).rejects.toThrow();
    expect(manager.getStatus()).toMatchObject({
      status: 'failed',
      error: { stage: 'resolve-executable' },
    });
  });

  test('preserves a structured database migration failure from the sidecar', async () => {
    testDirectory = mkdtempSync(join(tmpdir(), 'agent-collab-desktop-sidecar-migration-'));
    manager = createLocalServiceManager({
      runtimePath: SIDECAR_RUNTIME,
      entrypointPath: SIDECAR_ENTRYPOINT,
      databasePath: testDirectory,
      mediaCachePath: join(testDirectory, 'media-cache'),
      startupTimeoutMs: 10_000,
    });

    await expect(manager.start()).rejects.toThrow('Failed to initialize the local database');
    expect(manager.getStatus()).toMatchObject({
      status: 'failed',
      error: { stage: 'migration', exitCode: null },
    });
  });

  test('reports an unexpected exit after readiness as a runtime interruption', async () => {
    testDirectory = mkdtempSync(join(tmpdir(), 'agent-collab-desktop-sidecar-interrupted-'));
    let sidecarPid: number | undefined;
    manager = createLocalServiceManager({
      runtimePath: SIDECAR_RUNTIME,
      entrypointPath: SIDECAR_ENTRYPOINT,
      databasePath: join(testDirectory, 'rss-reader.sqlite'),
      mediaCachePath: join(testDirectory, 'media-cache'),
      startupTimeoutMs: 10_000,
      onProcessStarted: (pid) => {
        sidecarPid = pid;
      },
    });
    await manager.start();
    expect(sidecarPid).toBeTypeOf('number');

    process.kill(sidecarPid as number, 'SIGKILL');
    await expect
      .poll(() => manager?.getStatus())
      .toMatchObject({
        status: 'interrupted',
        error: { stage: 'runtime' },
      });
  });
});
