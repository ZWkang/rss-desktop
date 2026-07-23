import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, test } from 'bun:test';
import {
  entryContentDetailResponseSchema,
  entryContentExtractionResponseSchema,
  type Entry,
  type Feed,
} from '@agent-collab/contracts';

import { createDatabase } from '../db/client';
import { createFeedRepository } from '../db/feed-repository';
import { ENTRY_WEB_CONTENT_MIGRATION_ID, SCHEMA_MIGRATIONS, SCHEMA_MIGRATIONS_TABLE_SQL } from '../db/schema';
import type { Logger } from '../lib/logger';
import { startServer, type StartServerOptions } from '../server';
import type { ServerConfig } from '../types';

const noop = (): void => {};
const logger: Logger = {
  debug: noop,
  info: noop,
  warn: noop,
  error: noop,
  child: () => logger,
};

const inertTimer = {
  setTimeout: () => Symbol('timer'),
  clearTimeout: noop,
};

let fixture: Bun.Server<undefined> | undefined;

afterEach(async () => {
  if (fixture !== undefined) {
    await fixture.stop(true);
    fixture = undefined;
  }
});

describe('content sidecar integration', () => {
  test('upgrades 010 to 011, extracts through real HTTP, and restores the snapshot after restart', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-content-integration-'));
    const databasePath = join(directory, 'control-plane.sqlite');
    const mediaCachePath = join(directory, 'media-cache');
    const token = 'content-integration-token';
    fixture = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: () =>
        new Response(
          `<!doctype html><html><body><nav>导航</nav><article>
            <h1>网页文章</h1>
            <p>${'真实 sidecar 正文提取需要足够长的主体内容。'.repeat(24)}</p>
          </article></body></html>`,
          { headers: { 'content-type': 'text/html; charset=utf-8' } },
        ),
    });
    const articleUrl = `http://${fixture.hostname}:${fixture.port}/article`;
    const feed: Feed = {
      id: 'feed-1',
      url: 'https://example.com/feed.xml',
      siteUrl: null,
      title: 'Feed',
      description: null,
      format: 'rss',
      folderId: null,
      lastCheckedAtMs: Date.now(),
      lastSuccessfulAtMs: Date.now(),
      lastHttpStatus: 200,
      consecutiveFailureCount: 0,
      lastError: null,
      entryCount: 0,
      createdAtMs: 1_000,
    };
    const entry: Entry = {
      id: 'entry-1',
      feedId: feed.id,
      sourceKey: 'post-1',
      url: articleUrl,
      title: 'Feed 标题',
      author: null,
      summary: 'Feed 摘要',
      contentHtml: '<p>Feed 正文</p>',
      contentText: 'Feed 正文',
      publishedAtMs: 900,
      updatedAtMs: null,
      createdAtMs: 1_000,
    };

    try {
      const legacy = createDatabase({ path: databasePath });
      legacy.connection.run(SCHEMA_MIGRATIONS_TABLE_SQL);
      const recordMigration = legacy.connection.query(
        'INSERT INTO schema_migrations (id, applied_at_ms) VALUES (?, ?)',
      );
      for (const [index, migration] of SCHEMA_MIGRATIONS.entries()) {
        if (migration.id === ENTRY_WEB_CONTENT_MIGRATION_ID) break;
        for (const statement of migration.statements) legacy.connection.run(statement);
        recordMigration.run(migration.id, index + 1);
      }
      createFeedRepository(legacy.connection).createFeed(feed, [entry], {
        validators: { etag: null, lastModified: null },
      });
      legacy.connection
        .query(
          `UPDATE entry_reading_states SET
            read_at_ms = 1_100,
            starred_at_ms = 1_200,
            saved_for_later_at_ms = 1_300,
            archived_at_ms = NULL
          WHERE entry_id = ?`,
        )
        .run(entry.id);
      legacy.connection
        .query('INSERT INTO entry_reading_positions (entry_id, progress, updated_at_ms) VALUES (?, ?, ?)')
        .run(entry.id, 0.42, 1_400);
      legacy.connection
        .query(
          `INSERT INTO reading_scope_positions (
            scope_key, scope_kind, scope_ref_id, anchor_entry_id, updated_at_ms
          ) VALUES (?, 'inbox', NULL, ?, ?)`,
        )
        .run('["inbox"]', entry.id, 1_500);
      const searchBefore = legacy.connection
        .query<Record<string, string>, string>('SELECT * FROM entry_search_documents WHERE entry_id = ?')
        .get(entry.id);
      legacy.close();

      const config: ServerConfig = {
        host: '127.0.0.1',
        port: 0,
        environment: 'test',
        serviceName: '@agent-collab/server',
        serviceVersion: '0.1.0',
        databasePath,
        mediaCachePath,
        localApiToken: token,
      };
      const options: StartServerOptions = {
        logger,
        contentAddressPolicy: { assertAllowed: async () => {} },
        scheduler: { timer: inertTimer },
      };
      const first = await startServer(config, options);
      const origin = `http://127.0.0.1:${first.server.port}`;
      const headers = { authorization: `Bearer ${token}` };
      try {
        const beforeResponse = await fetch(`${origin}/api/entries/${entry.id}/content`, { headers });
        expect(entryContentDetailResponseSchema.parse(await beforeResponse.json()).data).toMatchObject({
          extractionState: { status: 'not-requested' },
          effectiveContent: { source: 'feed-html' },
        });

        const extractionResponse = await fetch(`${origin}/api/entries/${entry.id}/content/extraction`, {
          method: 'POST',
          headers,
        });
        const extraction = entryContentExtractionResponseSchema.parse(await extractionResponse.json());
        expect(extractionResponse.status).toBe(200);
        expect(extraction.data).toMatchObject({
          status: 'created',
          detail: {
            baseRevisionId: expect.any(String),
            effectiveContent: { source: 'web-snapshot' },
          },
        });
      } finally {
        await first.close();
      }

      const reopened = await startServer(config, options);
      try {
        const response = await fetch(`http://127.0.0.1:${reopened.server.port}/api/entries/${entry.id}/content`, {
          headers,
        });
        const persisted = entryContentDetailResponseSchema.parse(await response.json());
        expect(persisted.data).toMatchObject({
          extractionState: { status: 'succeeded' },
          effectiveContent: { source: 'web-snapshot' },
        });
      } finally {
        await reopened.close();
      }

      const verified = createDatabase({ path: databasePath });
      const readingState = verified.connection
        .query<
          {
            read_at_ms: number | null;
            starred_at_ms: number | null;
            saved_for_later_at_ms: number | null;
            archived_at_ms: number | null;
          },
          string
        >(
          'SELECT read_at_ms, starred_at_ms, saved_for_later_at_ms, archived_at_ms FROM entry_reading_states WHERE entry_id = ?',
        )
        .get(entry.id);
      expect(readingState).toEqual({
        read_at_ms: 1_100,
        starred_at_ms: 1_200,
        saved_for_later_at_ms: 1_300,
        archived_at_ms: null,
      });
      expect(
        verified.connection
          .query<{ progress: number; updated_at_ms: number }, string>(
            'SELECT progress, updated_at_ms FROM entry_reading_positions WHERE entry_id = ?',
          )
          .get(entry.id),
      ).toEqual({ progress: 0.42, updated_at_ms: 1_400 });
      expect(
        verified.connection
          .query<{ anchor_entry_id: string | null; updated_at_ms: number }, []>(
            'SELECT anchor_entry_id, updated_at_ms FROM reading_scope_positions',
          )
          .get(),
      ).toEqual({ anchor_entry_id: entry.id, updated_at_ms: 1_500 });
      expect(
        verified.connection
          .query<Record<string, string>, string>('SELECT * FROM entry_search_documents WHERE entry_id = ?')
          .get(entry.id),
      ).toEqual(searchBefore);
      expect(
        verified.connection
          .query<{ count: number }, string>('SELECT COUNT(*) AS count FROM schema_migrations WHERE id = ?')
          .get(ENTRY_WEB_CONTENT_MIGRATION_ID)?.count,
      ).toBe(1);
      verified.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
