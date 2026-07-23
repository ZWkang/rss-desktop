import type { Entry, Feed } from '@agent-collab/contracts';
import {
  apiErrorResponseSchema,
  entryRevisionDetailResponseSchema,
  entryRevisionPageResponseSchema,
} from '@agent-collab/contracts';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Hono } from 'hono';

import { createDatabase, type AgentCollabDatabase } from '../db/client';
import { createFeedRepository } from '../db/feed-repository';
import { createRevisionRepository } from '../db/revision-repository';
import type { Logger } from '../lib/logger';
import { createErrorHandler } from '../middleware/error-handler';
import { requestContext } from '../middleware/request-context';
import { createRevisionService } from '../revision/service';
import type { AppBindings } from '../types';
import { createEntryRevisionRoutes } from './revisions';

const FEED: Feed = {
  id: 'feed-1',
  url: 'https://example.com/feed.xml',
  siteUrl: null,
  title: 'Feed',
  description: null,
  format: 'rss',
  folderId: null,
  lastCheckedAtMs: 1_000,
  lastSuccessfulAtMs: 1_000,
  lastHttpStatus: 200,
  consecutiveFailureCount: 0,
  lastError: null,
  entryCount: 1,
  createdAtMs: 1_000,
};

const ENTRY: Entry = {
  id: 'entry-1',
  feedId: FEED.id,
  sourceKey: 'source-1',
  url: 'https://example.com/posts/1',
  title: '旧标题',
  author: null,
  summary: '摘要',
  contentHtml: '<p>你好😀世界</p><script>secret()</script>',
  contentText: null,
  publishedAtMs: 900,
  updatedAtMs: null,
  createdAtMs: 1_000,
};

const noop = (): void => {};
const logger: Logger = {
  debug: noop,
  info: noop,
  warn: noop,
  error: noop,
  child: () => logger,
};

let database: AgentCollabDatabase;
let app: Hono<AppBindings>;

beforeEach(() => {
  database = createDatabase({ path: ':memory:' });
  database.initialize();
  const feedRepository = createFeedRepository(database.connection);
  feedRepository.createFeed(FEED, [ENTRY], { validators: { etag: null, lastModified: null } });
  feedRepository.recordSuccessfulFetch(
    { ...FEED, lastCheckedAtMs: 2_000, lastSuccessfulAtMs: 2_000 },
    [
      {
        ...ENTRY,
        id: 'temporary-2',
        title: '新标题',
        author: '作者',
        contentHtml: '<p>你好🙂世界</p><script>new-secret()</script>',
        createdAtMs: 2_000,
      },
    ],
    { etag: null, lastModified: null },
  );
  feedRepository.recordSuccessfulFetch(
    { ...FEED, lastCheckedAtMs: 3_000, lastSuccessfulAtMs: 3_000 },
    [{ ...ENTRY, id: 'temporary-3', createdAtMs: 3_000 }],
    { etag: null, lastModified: null },
  );
  const service = createRevisionService({ repository: createRevisionRepository(database.connection) });
  app = new Hono<AppBindings>();
  app.use('*', requestContext);
  app.onError(createErrorHandler(logger));
  app.route('/api/entries', createEntryRevisionRoutes(service));
});

afterEach(() => database.close());

describe('entry revision routes', () => {
  test('lists latest-first pages with an Entry-bound cursor', async () => {
    const firstResponse = await app.request('/api/entries/entry-1/revisions?limit=2');
    const first = entryRevisionPageResponseSchema.parse(await firstResponse.json());
    expect(firstResponse.status).toBe(200);
    expect(first.data.revisions.map((revision) => revision.sequenceNo)).toEqual([3, 2]);
    expect(first.data.revisions[0]?.isCurrent).toBe(true);
    expect(first.data.nextCursor).not.toBeNull();

    const secondResponse = await app.request(
      `/api/entries/entry-1/revisions?limit=2&cursor=${encodeURIComponent(first.data.nextCursor ?? '')}`,
    );
    const second = entryRevisionPageResponseSchema.parse(await secondResponse.json());
    expect(second.data.revisions.map((revision) => revision.sequenceNo)).toEqual([1]);
    expect(second.data.nextCursor).toBeNull();

    const crossEntryResponse = await app.request(
      `/api/entries/other-entry/revisions?cursor=${encodeURIComponent(first.data.nextCursor ?? '')}`,
      { headers: { 'x-request-id': 'cross-entry-cursor' } },
    );
    expect(crossEntryResponse.status).toBe(400);
    expect(apiErrorResponseSchema.parse(await crossEntryResponse.json()).error).toMatchObject({
      code: 'INVALID_REQUEST',
      requestId: 'cross-entry-cursor',
    });
  });

  test('returns an initial detail without diff and later details against the direct previous revision', async () => {
    const page = entryRevisionPageResponseSchema.parse(
      await (await app.request('/api/entries/entry-1/revisions?limit=10')).json(),
    );
    const firstId = page.data.revisions.find((revision) => revision.sequenceNo === 1)?.id;
    const secondId = page.data.revisions.find((revision) => revision.sequenceNo === 2)?.id;
    if (firstId === undefined || secondId === undefined) throw new Error('Expected seeded revisions');

    const initial = entryRevisionDetailResponseSchema.parse(
      await (await app.request(`/api/entries/entry-1/revisions/${firstId}`)).json(),
    );
    expect(initial.data.previousRevisionId).toBeNull();
    expect(initial.data.diff).toEqual([]);
    expect(initial.data.revision.bodyText).toBe('你好😀世界');

    const changedResponse = await app.request(`/api/entries/entry-1/revisions/${secondId}`);
    const changed = entryRevisionDetailResponseSchema.parse(await changedResponse.json());
    expect(changedResponse.status).toBe(200);
    expect(changed.data.previousRevisionId).toBe(firstId);
    expect(changed.data.diff.map((field) => field.field)).toEqual(['title', 'author', 'body']);
    expect(JSON.stringify(changed.data.diff)).not.toContain('secret');
    expect(changed.data.revision).not.toHaveProperty('contentHtml');
  });

  test('maps bad cursors and missing Entry or Revision identities to stable errors', async () => {
    const badCursor = await app.request('/api/entries/entry-1/revisions?cursor=bad', {
      headers: { 'x-request-id': 'bad-cursor' },
    });
    expect(badCursor.status).toBe(400);
    expect(apiErrorResponseSchema.parse(await badCursor.json()).error).toMatchObject({
      code: 'INVALID_REQUEST',
      requestId: 'bad-cursor',
    });

    const fabricatedCursor = Buffer.from(
      JSON.stringify({ entryId: ENTRY.id, sequenceNo: 999, id: 'fabricated' }),
      'utf8',
    ).toString('base64url');
    const fabricated = await app.request(
      `/api/entries/entry-1/revisions?cursor=${encodeURIComponent(fabricatedCursor)}`,
    );
    expect(fabricated.status).toBe(400);
    expect(apiErrorResponseSchema.parse(await fabricated.json()).error.code).toBe('INVALID_REQUEST');

    const missingEntry = await app.request('/api/entries/missing/revisions');
    expect(missingEntry.status).toBe(404);
    expect(apiErrorResponseSchema.parse(await missingEntry.json()).error.code).toBe('ENTRY_NOT_FOUND');

    const missingRevision = await app.request('/api/entries/entry-1/revisions/missing');
    expect(missingRevision.status).toBe(404);
    expect(apiErrorResponseSchema.parse(await missingRevision.json()).error.code).toBe('ENTRY_REVISION_NOT_FOUND');

    const page = entryRevisionPageResponseSchema.parse(
      await (await app.request('/api/entries/entry-1/revisions')).json(),
    );
    const existingRevisionId = page.data.revisions[0]!.id;
    const wrongEntry = await app.request(`/api/entries/missing/revisions/${existingRevisionId}`);
    expect(wrongEntry.status).toBe(404);
    expect(apiErrorResponseSchema.parse(await wrongEntry.json()).error.code).toBe('ENTRY_NOT_FOUND');
  });

  test('surfaces revision integrity damage as an internal server error', async () => {
    database.connection
      .query(`UPDATE entry_revisions SET content_hash = ? WHERE entry_id = ? AND is_current = 1`)
      .run('0'.repeat(64), ENTRY.id);
    const response = await app.request('/api/entries/entry-1/revisions', {
      headers: { 'x-request-id': 'revision-integrity' },
    });
    expect(response.status).toBe(500);
    expect(apiErrorResponseSchema.parse(await response.json()).error).toMatchObject({
      code: 'INTERNAL_SERVER_ERROR',
      requestId: 'revision-integrity',
    });
  });
});
