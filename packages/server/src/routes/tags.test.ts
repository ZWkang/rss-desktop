import type { Entry, Feed } from '@agent-collab/contracts';
import {
  apiErrorResponseSchema,
  entryTagCommandResponseSchema,
  entryTagListResponseSchema,
  feedDefaultTagBackfillPreviewResponseSchema,
  feedDefaultTagBackfillResponseSchema,
  feedDefaultTagCommandResponseSchema,
  tagInUseErrorResponseSchema,
  tagListResponseSchema,
  tagMutationResponseSchema,
  tagNameConflictErrorResponseSchema,
  tagVersionConflictErrorResponseSchema,
} from '@agent-collab/contracts';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Hono } from 'hono';

import { createDatabase, type AgentCollabDatabase } from '../db/client';
import { createFeedRepository } from '../db/feed-repository';
import { createTagRepository } from '../db/tag-repository';
import type { Logger } from '../lib/logger';
import { createErrorHandler } from '../middleware/error-handler';
import { createLocalApiAuth } from '../middleware/local-api-auth';
import { requestContext } from '../middleware/request-context';
import { createTagService } from '../tag/service';
import type { AppBindings } from '../types';
import { createTagRoutes } from './tags';

const noop = (): void => {};
const logger: Logger = { debug: noop, info: noop, warn: noop, error: noop, child: () => logger };

const feed: Feed = {
  id: 'feed-1',
  url: 'https://example.com/feed.xml',
  siteUrl: null,
  title: 'Feed',
  description: null,
  format: 'rss',
  folderId: null,
  lastCheckedAtMs: 1,
  lastSuccessfulAtMs: 1,
  lastHttpStatus: 200,
  consecutiveFailureCount: 0,
  lastError: null,
  entryCount: 2,
  createdAtMs: 1,
};

const entry = (id: string): Entry => ({
  id,
  feedId: feed.id,
  sourceKey: id,
  url: null,
  title: id,
  author: null,
  summary: null,
  contentHtml: null,
  contentText: null,
  publishedAtMs: null,
  updatedAtMs: null,
  createdAtMs: 2,
});

let database: AgentCollabDatabase;
let app: Hono<AppBindings>;
let tagSequence: number;

beforeEach(() => {
  database = createDatabase({ path: ':memory:' });
  database.initialize();
  createFeedRepository(database.connection).createFeed(feed, [entry('entry-1'), entry('entry-2')], {
    validators: { etag: null, lastModified: null },
  });
  tagSequence = 0;
  const service = createTagService({
    repository: createTagRepository(database.connection),
    createId: () => `tag-${(tagSequence += 1)}`,
    now: () => 100 + tagSequence,
  });
  app = new Hono<AppBindings>();
  app.use('*', requestContext);
  app.use('/api/*', createLocalApiAuth('secret'));
  app.onError(createErrorHandler(logger));
  app.route('/api', createTagRoutes(service));
});

afterEach(() => database.close());

const authorizedHeaders = {
  authorization: 'Bearer secret',
  'content-type': 'application/json',
};

async function createTag(name: string): Promise<string> {
  const response = await app.request('/api/tags', {
    method: 'POST',
    headers: authorizedHeaders,
    body: JSON.stringify({ name }),
  });
  expect(response.status).toBe(200);
  return tagMutationResponseSchema.parse(await response.json()).data.tag.id;
}

describe('Tag HTTP routes', () => {
  test('protects CRUD, normalizes names, and preserves typed conflict details with request ids', async () => {
    expect((await app.request('/api/tags')).status).toBe(401);

    const tagId = await createTag('  Ｔｅｃｈ　 News ');
    const list = await app.request('/api/tags', { headers: authorizedHeaders });
    expect(tagListResponseSchema.parse(await list.json()).data.tags).toEqual([
      {
        id: tagId,
        name: 'Tech News',
        version: 1,
        createdAtMs: 101,
        updatedAtMs: 101,
      },
    ]);

    const duplicate = await app.request('/api/tags', {
      method: 'POST',
      headers: { ...authorizedHeaders, 'x-request-id': 'duplicate-name' },
      body: JSON.stringify({ name: 'tech   news' }),
    });
    expect(duplicate.status).toBe(409);
    expect(tagNameConflictErrorResponseSchema.parse(await duplicate.json()).error).toEqual({
      code: 'TAG_NAME_CONFLICT',
      message: 'Tag name already exists',
      requestId: 'duplicate-name',
      existingTagId: tagId,
    });

    const renamed = await app.request(`/api/tags/${tagId}`, {
      method: 'PATCH',
      headers: authorizedHeaders,
      body: JSON.stringify({ name: 'Engineering', expectedVersion: 1 }),
    });
    expect(tagMutationResponseSchema.parse(await renamed.json()).data.tag).toMatchObject({
      name: 'Engineering',
      version: 2,
    });
    const stale = await app.request(`/api/tags/${tagId}`, {
      method: 'PATCH',
      headers: { ...authorizedHeaders, 'x-request-id': 'stale-version' },
      body: JSON.stringify({ name: 'Stale', expectedVersion: 1 }),
    });
    expect(stale.status).toBe(409);
    expect(tagVersionConflictErrorResponseSchema.parse(await stale.json()).error).toMatchObject({
      code: 'TAG_VERSION_CONFLICT',
      tagId,
      currentVersion: 2,
      requestId: 'stale-version',
    });

    const invalid = await app.request('/api/tags', {
      method: 'POST',
      headers: authorizedHeaders,
      body: JSON.stringify({ name: 'Valid', normalizedName: 'valid' }),
    });
    expect(invalid.status).toBe(400);
    expect(apiErrorResponseSchema.parse(await invalid.json()).error.code).toBe('INVALID_REQUEST');
  });

  test('serves atomic Entry commands, prospective Feed defaults, and conflict-aware backfill', async () => {
    const tagA = await createTag('A');
    const tagB = await createTag('B');
    const single = await app.request('/api/entries/entry-1/tags/commands', {
      method: 'POST',
      headers: authorizedHeaders,
      body: JSON.stringify({ tagIds: [tagB, tagA], command: 'add' }),
    });
    expect(entryTagCommandResponseSchema.parse(await single.json()).data).toEqual({
      entryIds: ['entry-1'],
      tagIds: [tagA, tagB],
      command: 'add',
      affectedCount: 2,
    });
    const idempotent = await app.request('/api/entries/entry-1/tags/commands', {
      method: 'POST',
      headers: authorizedHeaders,
      body: JSON.stringify({ tagIds: [tagA, tagB], command: 'add' }),
    });
    expect(entryTagCommandResponseSchema.parse(await idempotent.json()).data.affectedCount).toBe(0);

    const missingBatch = await app.request('/api/entries/tags/batch-commands', {
      method: 'POST',
      headers: { ...authorizedHeaders, 'x-request-id': 'missing-entry-batch' },
      body: JSON.stringify({ entryIds: ['entry-2', 'missing'], tagIds: [tagA], command: 'add' }),
    });
    expect(missingBatch.status).toBe(404);
    expect(apiErrorResponseSchema.parse(await missingBatch.json()).error).toMatchObject({
      code: 'ENTRY_NOT_FOUND',
      requestId: 'missing-entry-batch',
    });
    const entryTwoTags = await app.request('/api/entries/entry-2/tags', { headers: authorizedHeaders });
    expect(entryTagListResponseSchema.parse(await entryTwoTags.json()).data.items).toHaveLength(0);

    const defaults = await app.request(`/api/feeds/${feed.id}/default-tags/commands`, {
      method: 'POST',
      headers: authorizedHeaders,
      body: JSON.stringify({ tagIds: [tagB, tagA], command: 'add' }),
    });
    expect(feedDefaultTagCommandResponseSchema.parse(await defaults.json()).data.affectedCount).toBe(2);
    expect(
      entryTagListResponseSchema.parse(
        await (await app.request('/api/entries/entry-2/tags', { headers: authorizedHeaders })).json(),
      ).data.items,
    ).toHaveLength(0);

    const preview = await app.request(`/api/feeds/${feed.id}/default-tags/backfill/preview`, {
      method: 'POST',
      headers: authorizedHeaders,
      body: JSON.stringify({ tagIds: [tagA, tagB] }),
    });
    expect(feedDefaultTagBackfillPreviewResponseSchema.parse(await preview.json()).data).toMatchObject({
      candidateEntryCount: 1,
      candidateAssignmentCount: 2,
    });
    const confirm = await app.request(`/api/feeds/${feed.id}/default-tags/backfill`, {
      method: 'POST',
      headers: authorizedHeaders,
      body: JSON.stringify({ tagIds: [tagA, tagB] }),
    });
    expect(feedDefaultTagBackfillResponseSchema.parse(await confirm.json()).data).toMatchObject({
      affectedEntryCount: 1,
      affectedAssignmentCount: 2,
    });

    const inUse = await app.request(`/api/tags/${tagA}`, {
      method: 'DELETE',
      headers: { ...authorizedHeaders, 'x-request-id': 'tag-in-use' },
      body: JSON.stringify({ expectedVersion: 1 }),
    });
    expect(inUse.status).toBe(409);
    expect(tagInUseErrorResponseSchema.parse(await inUse.json()).error).toMatchObject({
      requestId: 'tag-in-use',
      entryAssignmentCount: 2,
      feedDefaultCount: 1,
    });

    await app.request(`/api/feeds/${feed.id}/default-tags/commands`, {
      method: 'POST',
      headers: authorizedHeaders,
      body: JSON.stringify({ tagIds: [tagB], command: 'remove' }),
    });
    const conflict = await app.request(`/api/feeds/${feed.id}/default-tags/backfill/preview`, {
      method: 'POST',
      headers: { ...authorizedHeaders, 'x-request-id': 'stale-default' },
      body: JSON.stringify({ tagIds: [tagB] }),
    });
    expect(conflict.status).toBe(409);
    expect(apiErrorResponseSchema.parse(await conflict.json()).error).toMatchObject({
      code: 'FEED_DEFAULT_TAG_CONFLICT',
      requestId: 'stale-default',
    });
  });
});
