import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  advancedSearchStatusResponseSchema,
  businessEventStreamFrameSchema,
  createFeedResponseSchema,
  duplicateGroupStatusResponseSchema,
  healthResponseSchema,
  ruleListResponseSchema,
  savedSearchListResponseSchema,
  serviceIndexResponseSchema,
  sidecarReadyEventSchema,
  tagListResponseSchema,
  type Entry,
  type Feed,
} from '@agent-collab/contracts';
import { describe, expect, test } from 'bun:test';

import { createDatabase } from './db/client';
import { createFeedRepository } from './db/feed-repository';
import type { SchedulerTimer } from './feed/scheduler';
import type { Logger, LogFields } from './lib/logger';
import { ServerStartupError, startServer } from './server';
import type { ServerConfig } from './types';

describe('startServer', () => {
  test('classifies database initialization failures as migration failures', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-server-migration-failure-'));

    try {
      let startupError: unknown;
      try {
        await startServer({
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

  test('closes a failed materialization connection and never emits sidecar readiness', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-server-materialization-failure-'));
    const config = testConfig(directory);
    const logEntries: Array<{ message: string; fields?: LogFields }> = [];
    const feed: Feed = {
      id: 'feed-materialization',
      url: 'https://example.com/materialization.xml',
      siteUrl: null,
      title: 'Materialization Feed',
      description: null,
      format: 'rss',
      folderId: null,
      lastCheckedAtMs: 1,
      lastSuccessfulAtMs: 1,
      lastHttpStatus: 200,
      consecutiveFailureCount: 0,
      lastError: null,
      entryCount: 0,
      createdAtMs: 1,
    };
    const entry: Entry = {
      id: 'entry-materialization',
      feedId: feed.id,
      sourceKey: 'source-materialization',
      url: null,
      title: 'Search materialization',
      author: null,
      summary: null,
      contentHtml: null,
      contentText: null,
      publishedAtMs: null,
      updatedAtMs: null,
      createdAtMs: 2,
    };

    try {
      const seeded = createDatabase({ path: config.databasePath });
      seeded.initialize();
      createFeedRepository(seeded.connection).createFeed(feed, [entry], {
        validators: { etag: null, lastModified: null },
      });
      seeded.connection.query('DELETE FROM entry_search_documents WHERE entry_id = ?').run(entry.id);
      seeded.connection.run(`
        CREATE TRIGGER reject_startup_search_materialization
        BEFORE INSERT ON entry_search_documents
        BEGIN
          SELECT RAISE(ABORT, 'startup search materialization rejected');
        END
      `);
      seeded.close();

      await expect(startServer(config, { logger: testLogger(logEntries) })).rejects.toMatchObject({
        stage: 'migration',
        message: expect.stringContaining('startup search materialization rejected'),
      });
      expect(logEntries.some((logEntry) => logEntry.message === 'sidecar_ready')).toBe(false);

      const probe = createDatabase({ path: config.databasePath });
      expect(probe.connection.query<{ count: number }, []>('SELECT COUNT(*) AS count FROM entries').get()?.count).toBe(
        1,
      );
      probe.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('blocks readiness when duplicate rebuild failure diagnostics cannot be persisted', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-server-duplicate-diagnostic-failure-'));
    const config = testConfig(directory);
    const logEntries: Array<{ message: string; fields?: LogFields }> = [];
    const duplicateBody = Array.from(
      { length: 90 },
      (_, index) => `重复正文第${index}段包含稳定事实${index * 23}`,
    ).join(' ');

    try {
      const seeded = createDatabase({ path: config.databasePath });
      seeded.initialize();
      const feeds = createFeedRepository(seeded.connection);
      for (const suffix of ['a', 'b']) {
        const feedId = `feed-duplicate-${suffix}`;
        feeds.createFeed(
          {
            id: feedId,
            url: `https://${feedId}.example.com/feed.xml`,
            siteUrl: null,
            title: `重复来源 ${suffix}`,
            description: null,
            format: 'rss',
            folderId: null,
            lastCheckedAtMs: 10,
            lastSuccessfulAtMs: 10,
            lastHttpStatus: 200,
            consecutiveFailureCount: 0,
            lastError: null,
            entryCount: 1,
            createdAtMs: 10,
          },
          [
            {
              id: `entry-duplicate-${suffix}`,
              feedId,
              sourceKey: `source-duplicate-${suffix}`,
              url: `https://${feedId}.example.com/article`,
              title: '同一篇稳定标题',
              author: null,
              summary: null,
              contentHtml: null,
              contentText: duplicateBody,
              publishedAtMs: 10,
              updatedAtMs: 10,
              createdAtMs: 10,
            },
          ],
          { validators: { etag: null, lastModified: null } },
        );
      }
      seeded.connection.run(`
        CREATE TRIGGER reject_startup_duplicate_member
        BEFORE INSERT ON duplicate_group_members
        BEGIN
          SELECT RAISE(ABORT, 'startup duplicate member rejected');
        END
      `);
      seeded.connection.run(`
        CREATE TRIGGER reject_startup_duplicate_failure_diagnostic
        BEFORE UPDATE OF status ON duplicate_group_generations
        WHEN NEW.status = 'failed'
        BEGIN
          SELECT RAISE(ABORT, 'startup duplicate failure diagnostic rejected');
        END
      `);
      seeded.close();

      await expect(startServer(config, { logger: testLogger(logEntries) })).rejects.toMatchObject({
        stage: 'migration',
        message: expect.stringContaining('Failed to initialize duplicate groups'),
      });
      expect(logEntries.some((logEntry) => logEntry.message === 'sidecar_ready')).toBe(false);

      const probe = createDatabase({ path: config.databasePath });
      expect(
        probe.connection
          .query<{ status: string; active: number }, []>(
            `SELECT status, is_active AS active
             FROM duplicate_group_generations
             ORDER BY build_number DESC
             LIMIT 1`,
          )
          .get(),
      ).toEqual({ status: 'staging', active: 0 });
      probe.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('serves every production P3 route through a real listening socket', async () => {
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
    const runningServer = await startServer(config);

    try {
      const [
        rootResponse,
        apiResponse,
        healthResponse,
        tagResponse,
        searchResponse,
        duplicateResponse,
        savedResponse,
        ruleResponse,
      ] = await Promise.all([
        fetch(new URL('/', runningServer.server.url)),
        fetch(new URL('/api', runningServer.server.url)),
        fetch(new URL('/api/health', runningServer.server.url)),
        fetch(new URL('/api/tags', runningServer.server.url)),
        fetch(new URL('/api/reading/search/status', runningServer.server.url)),
        fetch(new URL('/api/duplicate-groups/status', runningServer.server.url)),
        fetch(new URL('/api/saved-searches', runningServer.server.url)),
        fetch(new URL('/api/rules', runningServer.server.url)),
      ]);
      const rootIndex = serviceIndexResponseSchema.parse(await rootResponse.json());
      const apiIndex = serviceIndexResponseSchema.parse(await apiResponse.json());
      const health = healthResponseSchema.parse(await healthResponse.json());
      tagListResponseSchema.parse(await tagResponse.json());
      advancedSearchStatusResponseSchema.parse(await searchResponse.json());
      duplicateGroupStatusResponseSchema.parse(await duplicateResponse.json());
      savedSearchListResponseSchema.parse(await savedResponse.json());
      ruleListResponseSchema.parse(await ruleResponse.json());
      const p3Endpoints = [
        '/api/tags',
        '/api/reading/search/status',
        '/api/reading/search/rebuild',
        '/api/duplicate-groups',
        '/api/duplicate-groups/status',
        '/api/duplicate-groups/rebuild',
        '/api/saved-searches',
        '/api/saved-searches/:savedSearchId/entries',
        '/api/rules',
        '/api/rules/evaluations',
        '/api/entries/:entryId/rule-decision',
      ];

      expect([
        rootResponse.status,
        apiResponse.status,
        healthResponse.status,
        tagResponse.status,
        searchResponse.status,
        duplicateResponse.status,
        savedResponse.status,
        ruleResponse.status,
      ]).toEqual([200, 200, 200, 200, 200, 200, 200, 200]);
      expect(rootIndex.data.endpoints).toEqual(expect.arrayContaining(['/api', ...p3Endpoints]));
      expect(apiIndex.data.endpoints).toEqual(expect.arrayContaining(p3Endpoints));
      expect(health.data.status).toBe('ok');
      expect(health.data.serviceName).toBe('@agent-collab/server');
    } finally {
      await runningServer.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('keeps an authenticated business event stream open while idle beyond Bun default timeout', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-server-idle-events-'));
    const localApiToken = 'idle-event-stream-token';
    const runningServer = await startServer({ ...testConfig(directory), localApiToken });
    const abortController = new AbortController();
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    let idleRead: ReturnType<ReadableStreamDefaultReader<Uint8Array>['read']> | undefined;

    try {
      const response = await fetch(new URL('/api/events', runningServer.server.url), {
        headers: { authorization: `Bearer ${localApiToken}` },
        signal: abortController.signal,
      });
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('text/event-stream');
      if (response.body === null) throw new Error('Expected the business event response to have a body');

      reader = response.body.getReader();
      expect((await readSseFrame(reader)).kind).toBe('stream.ready');

      const pendingRead = reader.read();
      idleRead = pendingRead;
      const outcome = await Promise.race([
        pendingRead.then((result) => ({ type: 'stream-read' as const, result })),
        Bun.sleep(15_000).then(() => ({ type: 'idle-period-elapsed' as const })),
      ]);

      expect(outcome).toEqual({ type: 'idle-period-elapsed' });
    } finally {
      abortController.abort();
      await reader?.cancel();
      await runningServer.close();
      rmSync(directory, { recursive: true, force: true });
    }

    if (idleRead === undefined) throw new Error('Expected an idle business event stream read');
    expect(await idleRead).toMatchObject({ done: true });
  }, 25_000);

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
    const runningServer = await startServer(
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

  test('classifies scheduler startup failures, closes the listener, and does not emit readiness', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-server-scheduler-failure-'));
    const entries: Array<{ message: string; fields?: LogFields }> = [];
    const logger = testLogger(entries);
    const reservation = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('reserved') });
    const port = reservation.port;
    await reservation.stop(true);
    if (port === undefined) throw new Error('Expected a reserved test port');

    try {
      await expect(
        startServer(
          { ...testConfig(directory), port },
          {
            logger,
            scheduler: {
              timer: {
                setTimeout: () => {
                  throw new Error('timer unavailable');
                },
                clearTimeout: () => {},
              },
            },
          },
        ),
      ).rejects.toEqual(expect.objectContaining({ stage: 'scheduler' }));
      expect(entries.some((entry) => entry.message === 'sidecar_ready')).toBe(false);
      await expect(fetch(`http://127.0.0.1:${port}/api/health`)).rejects.toThrow();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('continues listener and database cleanup when scheduler stop fails', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-server-scheduler-stop-failure-'));
    const config = testConfig(directory);
    const timer: SchedulerTimer = {
      setTimeout: () => 1,
      clearTimeout: () => {
        throw new Error('timer clear failed');
      },
    };
    const runningServer = await startServer(config, { logger: testLogger([]), scheduler: { timer } });
    const healthUrl = new URL('/api/health', runningServer.server.url);

    try {
      await expect(runningServer.close()).rejects.toBeInstanceOf(AggregateError);
      await expect(fetch(healthUrl)).rejects.toThrow();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('automatically refreshes feeds, preserves due state across restart, and stops requests on close', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-server-refresh-scheduler-'));
    const config = testConfig(directory);
    let requestCount = 0;
    const upstream = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: () => {
        requestCount += 1;
        return new Response(RSS_FIXTURE, { headers: { 'content-type': 'application/rss+xml' } });
      },
    });
    const feedAddressPolicy = { assertAllowed: async (): Promise<void> => {} };
    const scheduler = { refreshIntervalMs: 30 };
    let firstServer: Awaited<ReturnType<typeof startServer>> | undefined;
    let restartedServer: Awaited<ReturnType<typeof startServer>> | undefined;

    try {
      firstServer = await startServer(config, {
        logger: testLogger([]),
        feedAddressPolicy,
        scheduler,
      });
      const createResponse = await fetch(new URL('/api/feeds', firstServer.server.url), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ url: new URL('/feed.xml', upstream.url).toString() }),
      });
      expect(createResponse.status).toBe(201);
      createFeedResponseSchema.parse(await createResponse.json());
      expect(requestCount).toBe(1);

      await waitFor(() => requestCount >= 2);
      await firstServer.close();
      firstServer = undefined;
      const requestCountAfterClose = requestCount;
      await Bun.sleep(70);
      expect(requestCount).toBe(requestCountAfterClose);

      restartedServer = await startServer(config, {
        logger: testLogger([]),
        feedAddressPolicy,
        scheduler,
      });
      await waitFor(() => requestCount > requestCountAfterClose);
    } finally {
      await firstServer?.close();
      await restartedServer?.close();
      await upstream.stop();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

function testConfig(directory: string): ServerConfig {
  return {
    host: '127.0.0.1',
    port: 0,
    environment: 'test',
    serviceName: '@agent-collab/server',
    serviceVersion: '0.1.0',
    databasePath: join(directory, 'server.sqlite'),
    mediaCachePath: join(directory, 'media-cache'),
  };
}

function testLogger(entries: Array<{ message: string; fields?: LogFields }>): Logger {
  const noop = (): void => {};
  const logger: Logger = {
    debug: noop,
    info: (message, fields) => entries.push({ message, fields }),
    warn: noop,
    error: (message, fields) => entries.push({ message, fields }),
    child: () => logger,
  };
  return logger;
}

async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error('Timed out waiting for server state');
    await Bun.sleep(2);
  }
}

async function readSseFrame(reader: ReadableStreamDefaultReader<Uint8Array>) {
  const decoder = new TextDecoder();
  let buffered = '';
  while (!buffered.includes('\n\n')) {
    const chunk = await reader.read();
    if (chunk.done) throw new Error('Business event stream ended before its ready frame');
    buffered += decoder.decode(chunk.value, { stream: true }).replaceAll('\r\n', '\n');
  }

  const raw = buffered.slice(0, buffered.indexOf('\n\n'));
  const dataLine = raw.split('\n').find((line) => line.startsWith('data:'));
  if (dataLine === undefined) throw new Error(`Business event stream frame has no data field: ${raw}`);
  return businessEventStreamFrameSchema.parse(JSON.parse(dataLine.slice('data:'.length).trimStart()));
}

const RSS_FIXTURE = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>Scheduler fixture</title>
    <link>https://example.com/</link>
    <description>Scheduler integration fixture</description>
    <item>
      <guid>entry-1</guid>
      <title>Entry one</title>
      <link>https://example.com/entry-1</link>
    </item>
  </channel>
</rss>`;
