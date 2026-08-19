import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { feedListResponseSchema, healthResponseSchema } from '@agent-collab/contracts';
import { afterEach, describe, expect, test, vi } from 'vitest';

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

  test('blocks readiness and terminates the sidecar when the required event response is not SSE', async () => {
    const fixture = createEventStreamFixture('invalid-content-type');
    manager = createLocalServiceManager({
      runtimePath: SIDECAR_RUNTIME,
      entrypointPath: fixture.entrypointPath,
      databasePath: join(fixture.directory, 'rss-reader.sqlite'),
      mediaCachePath: join(fixture.directory, 'media-cache'),
      startupTimeoutMs: 5_000,
      onProcessStarted: (pid) => {
        fixture.pid = pid;
      },
    });

    await expect(manager.start()).rejects.toThrow('text/event-stream');
    expect(manager.getStatus()).toMatchObject({
      status: 'failed',
      error: { stage: 'event-stream' },
    });
    await expect.poll(() => fixture.isRunning()).toBe(false);
  });

  test('times out a stream that never sends ready and terminates the sidecar', async () => {
    const fixture = createEventStreamFixture('never-ready');
    manager = createLocalServiceManager({
      runtimePath: SIDECAR_RUNTIME,
      entrypointPath: fixture.entrypointPath,
      databasePath: join(fixture.directory, 'rss-reader.sqlite'),
      mediaCachePath: join(fixture.directory, 'media-cache'),
      startupTimeoutMs: 50,
      shutdownTimeoutMs: 100,
      onProcessStarted: (pid) => {
        fixture.pid = pid;
      },
    });

    await expect(manager.start()).rejects.toThrow('business event stream');
    expect(manager.getStatus()).toMatchObject({
      status: 'failed',
      error: { stage: 'event-stream', message: expect.stringContaining('Timed out') },
    });
    await expect.poll(() => fixture.isRunning()).toBe(false);
  });

  test('treats stop during the ready handshake as normal cancellation', async () => {
    const fixture = createEventStreamFixture('never-ready');
    manager = createLocalServiceManager({
      runtimePath: SIDECAR_RUNTIME,
      entrypointPath: fixture.entrypointPath,
      databasePath: join(fixture.directory, 'rss-reader.sqlite'),
      mediaCachePath: join(fixture.directory, 'media-cache'),
      startupTimeoutMs: 5_000,
      onProcessStarted: (pid) => {
        fixture.pid = pid;
      },
    });

    const starting = manager.start();
    await expect.poll(() => fixture.eventStreamRequested()).toBe(true);
    await manager.stop();
    await expect(starting).resolves.toBeUndefined();

    expect(manager.getStatus()).toEqual({ status: 'starting' });
    await expect.poll(() => fixture.isRunning()).toBe(false);
  });

  test('enters interrupted and terminates the matching sidecar when a validated running stream ends', async () => {
    const fixture = createEventStreamFixture('close-after-ready');
    manager = createLocalServiceManager({
      runtimePath: SIDECAR_RUNTIME,
      entrypointPath: fixture.entrypointPath,
      databasePath: join(fixture.directory, 'rss-reader.sqlite'),
      mediaCachePath: join(fixture.directory, 'media-cache'),
      startupTimeoutMs: 5_000,
      onProcessStarted: (pid) => {
        fixture.pid = pid;
      },
    });

    await manager.start();
    expect(manager.getStatus()).toEqual({ status: 'ready' });
    await expect
      .poll(() => manager?.getStatus())
      .toMatchObject({
        status: 'interrupted',
        error: { stage: 'event-stream' },
      });
    await expect.poll(() => fixture.isRunning()).toBe(false);
  });

  test('interrupts and terminates the sidecar when a running stream skips a sequence', async () => {
    const fixture = createEventStreamFixture('sequence-gap');
    const listener = vi.fn();
    manager = createLocalServiceManager({
      runtimePath: SIDECAR_RUNTIME,
      entrypointPath: fixture.entrypointPath,
      databasePath: join(fixture.directory, 'rss-reader.sqlite'),
      mediaCachePath: join(fixture.directory, 'media-cache'),
      startupTimeoutMs: 5_000,
      onProcessStarted: (pid) => {
        fixture.pid = pid;
      },
    });
    manager.subscribeBusinessEvents(listener);

    await manager.start();
    await expect
      .poll(() => manager?.getStatus())
      .toMatchObject({
        status: 'interrupted',
        error: { stage: 'event-stream', message: expect.stringContaining('sequence') },
      });
    expect(listener).not.toHaveBeenCalled();
    await expect.poll(() => fixture.isRunning()).toBe(false);
  });

  test('force-kills a sidecar that ignores SIGTERM after a running stream fails', async () => {
    const fixture = createEventStreamFixture('sequence-gap-ignore-sigterm');
    manager = createLocalServiceManager({
      runtimePath: SIDECAR_RUNTIME,
      entrypointPath: fixture.entrypointPath,
      databasePath: join(fixture.directory, 'rss-reader.sqlite'),
      mediaCachePath: join(fixture.directory, 'media-cache'),
      startupTimeoutMs: 5_000,
      shutdownTimeoutMs: 50,
      onProcessStarted: (pid) => {
        fixture.pid = pid;
      },
    });

    await manager.start();
    await expect
      .poll(() => manager?.getStatus())
      .toMatchObject({ status: 'interrupted', error: { stage: 'event-stream' } });
    await expect.poll(() => fixture.isRunning()).toBe(false);
    expect(manager.getStatus()).toMatchObject({
      status: 'interrupted',
      error: { message: expect.stringContaining('forced SIGKILL') },
    });
  });

  test('aborts the event stream during normal stop without reporting an interruption', async () => {
    const fixture = createEventStreamFixture('stay-open');
    manager = createLocalServiceManager({
      runtimePath: SIDECAR_RUNTIME,
      entrypointPath: fixture.entrypointPath,
      databasePath: join(fixture.directory, 'rss-reader.sqlite'),
      mediaCachePath: join(fixture.directory, 'media-cache'),
      startupTimeoutMs: 5_000,
      onProcessStarted: (pid) => {
        fixture.pid = pid;
      },
    });

    await manager.start();
    await manager.stop();

    expect(manager.getStatus()).toEqual({ status: 'starting' });
    await expect.poll(() => fixture.isRunning()).toBe(false);
  });
});

function createEventStreamFixture(
  mode:
    | 'invalid-content-type'
    | 'never-ready'
    | 'close-after-ready'
    | 'sequence-gap'
    | 'sequence-gap-ignore-sigterm'
    | 'stay-open',
) {
  testDirectory = mkdtempSync(join(tmpdir(), 'agent-collab-event-stream-fixture-'));
  const entrypointPath = join(testDirectory, 'event-stream-sidecar.js');
  const eventStreamMarkerPath = join(testDirectory, 'event-stream-requested');
  let pid: number | undefined;
  writeFileSync(
    entrypointPath,
    `const mode = ${JSON.stringify(mode)};
const eventStreamMarkerPath = ${JSON.stringify(eventStreamMarkerPath)};
const { writeFileSync } = require('node:fs');
const encoder = new TextEncoder();
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === '/api/health') {
      return Response.json({ success: true, data: { status: 'ok', serviceName: 'fixture', serviceVersion: '1.0.0', environment: 'production', uptimeMs: 1, timestampMs: Date.now(), requestId: 'fixture-health' } });
    }
    if (path === '/api/events') {
      writeFileSync(eventStreamMarkerPath, 'requested');
      if (mode === 'invalid-content-type') return Response.json({ error: 'not-sse' });
      const body = new ReadableStream({
        start(controller) {
          if (mode === 'never-ready') return;
          const ready = { version: 1, kind: 'stream.ready', eventId: 'ready-1', sequence: 1, occurredAtMs: Date.now(), connectionId: 'connection-1' };
          controller.enqueue(encoder.encode('event: business-event\\ndata: ' + JSON.stringify(ready) + '\\nid: ready-1\\n\\n'));
          if (mode === 'close-after-ready') setTimeout(() => controller.close(), 100);
          if (mode === 'sequence-gap' || mode === 'sequence-gap-ignore-sigterm') setTimeout(() => {
            const event = { version: 1, kind: 'reading.entries-changed', eventId: 'event-3', sequence: 3, occurredAtMs: Date.now(), requestId: 'gap-request', change: { type: 'entry', entryId: 'entry-1', command: 'mark-read', result: { state: { entryId: 'entry-1', isRead: true, readAtMs: Date.now(), isStarred: false, starredAtMs: null, isSavedForLater: false, savedForLaterAtMs: null, isArchived: false, archivedAtMs: null }, counts: { inbox: 1, unread: 0, favorite: 0, later: 0, archive: 0 } } } };
            controller.enqueue(encoder.encode('event: business-event\\ndata: ' + JSON.stringify(event) + '\\nid: event-3\\n\\n'));
          }, 100);
        },
      });
      return new Response(body, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' } });
    }
    return new Response('Not found', { status: 404 });
  },
});
process.stdout.write(JSON.stringify({ type: 'sidecar-ready', protocolVersion: 1, host: '127.0.0.1', port: server.port, pid: process.pid, serviceName: 'fixture', serviceVersion: '1.0.0' }) + '\\n');
process.on('SIGTERM', () => {
  if (mode === 'sequence-gap-ignore-sigterm') return;
  server.stop(true);
  process.exit(0);
});
`,
  );
  return {
    directory: testDirectory,
    entrypointPath,
    eventStreamRequested: () => existsSync(eventStreamMarkerPath),
    isRunning: () => {
      if (pid === undefined) return false;
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    },
    set pid(value: number | undefined) {
      pid = value;
    },
  };
}
