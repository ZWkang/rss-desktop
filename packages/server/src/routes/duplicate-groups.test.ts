import {
  apiErrorResponseSchema,
  duplicateGroupPageResponseSchema,
  duplicateGroupRebuildResponseSchema,
  duplicateGroupStatusResponseSchema,
  type Entry,
  type Feed,
} from '@agent-collab/contracts';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Hono } from 'hono';

import { createDatabase, type AgentCollabDatabase } from '../db/client';
import { createFeedRepository } from '../db/feed-repository';
import { createDuplicateGroupService, type DuplicateGroupService } from '../duplicate/service';
import type { Logger } from '../lib/logger';
import { createErrorHandler } from '../middleware/error-handler';
import { createLocalApiAuth } from '../middleware/local-api-auth';
import { requestContext } from '../middleware/request-context';
import type { AppBindings } from '../types';
import { createDuplicateGroupRoutes } from './duplicate-groups';

const noop = (): void => {};
const logger: Logger = {
  debug: noop,
  info: noop,
  warn: noop,
  error: noop,
  child: () => logger,
};
const auth = { authorization: 'Bearer duplicate-route-token' };

function longBody(): string {
  return Array.from({ length: 90 }, (_, index) => `稳定正文第${index}段事实${index * 19}`).join(' ');
}

function feed(id: string): Feed {
  return {
    id,
    url: `https://${id}.example.com/feed.xml`,
    siteUrl: null,
    title: id,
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
  };
}

function entry(id: string, feedId: string): Entry {
  return {
    id,
    feedId,
    sourceKey: id,
    url: `https://${feedId}.example.com/${id}`,
    title: '同一标题',
    author: null,
    summary: null,
    contentHtml: null,
    contentText: longBody(),
    publishedAtMs: 10,
    updatedAtMs: 10,
    createdAtMs: 10,
  };
}

let database: AgentCollabDatabase;
let service: DuplicateGroupService;
let app: Hono<AppBindings>;
let clock: number;

beforeEach(() => {
  database = createDatabase({ path: ':memory:' });
  database.initialize();
  const feeds = createFeedRepository(database.connection);
  feeds.createFeed(feed('feed-a'), [entry('entry-a', 'feed-a')], {
    validators: { etag: null, lastModified: null },
  });
  feeds.createFeed(feed('feed-b'), [entry('entry-b', 'feed-b')], {
    validators: { etag: null, lastModified: null },
  });
  clock = 100;
  service = createDuplicateGroupService({ connection: database.connection, now: () => clock++ });
  app = new Hono<AppBindings>();
  app.use('*', requestContext);
  app.use('*', createLocalApiAuth('duplicate-route-token'));
  app.onError(createErrorHandler(logger));
  app.route('/api/duplicate-groups', createDuplicateGroupRoutes(service));
});

afterEach(() => database.close());

describe('duplicate group routes', () => {
  test('requires auth and distinguishes unavailable, status, rebuild, and group success', async () => {
    const unauthorized = await app.request('/api/duplicate-groups');
    expect(unauthorized.status).toBe(401);

    const unavailable = await app.request('/api/duplicate-groups', { headers: auth });
    expect(unavailable.status).toBe(503);
    expect(apiErrorResponseSchema.parse(await unavailable.json()).error.code).toBe('DUPLICATE_GROUPS_UNAVAILABLE');

    const initialStatus = await app.request('/api/duplicate-groups/status', { headers: auth });
    expect(duplicateGroupStatusResponseSchema.parse(await initialStatus.json()).data.availability).toBe('unavailable');

    const rebuilt = await app.request('/api/duplicate-groups/rebuild', {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: '{}',
    });
    expect(rebuilt.status).toBe(200);
    expect(duplicateGroupRebuildResponseSchema.parse(await rebuilt.json()).data.groupCount).toBe(1);

    const listed = await app.request('/api/duplicate-groups?limit=20', { headers: auth });
    expect(listed.status).toBe(200);
    expect(duplicateGroupPageResponseSchema.parse(await listed.json()).data.groups).toHaveLength(1);
  });

  test('maps malformed input, stale cursor, and active integrity damage to stable errors with request ids', async () => {
    await service.rebuild();
    const malformed = await app.request('/api/duplicate-groups?limit=0', {
      headers: { ...auth, 'x-request-id': 'duplicate-invalid' },
    });
    expect(malformed.status).toBe(400);
    expect(apiErrorResponseSchema.parse(await malformed.json()).error).toMatchObject({
      code: 'INVALID_REQUEST',
      requestId: 'duplicate-invalid',
    });
    const unknown = await app.request('/api/duplicate-groups?limit=20&unexpected=true', { headers: auth });
    expect(unknown.status).toBe(400);
    expect(apiErrorResponseSchema.parse(await unknown.json()).error.code).toBe('INVALID_REQUEST');

    const oldCursor = Buffer.from(
      JSON.stringify({ generationId: 'old-generation', representativeTimeMs: 10, groupId: 'group-a' }),
      'utf8',
    ).toString('base64url');
    const stale = await app.request(`/api/duplicate-groups?cursor=${encodeURIComponent(oldCursor)}`, {
      headers: auth,
    });
    expect(stale.status).toBe(409);
    expect(apiErrorResponseSchema.parse(await stale.json()).error.code).toBe('DUPLICATE_GROUP_GENERATION_CHANGED');

    database.connection
      .query(
        'UPDATE duplicate_group_members SET reasons_json = \'[{"kind":"exact-content","digest":"' +
          'f'.repeat(64) +
          "\"}]' WHERE entry_id = 'entry-b'",
      )
      .run();
    const damagedStatus = await app.request('/api/duplicate-groups/status', { headers: auth });
    expect(damagedStatus.status).toBe(500);
    expect(apiErrorResponseSchema.parse(await damagedStatus.json()).error.code).toBe('INTERNAL_SERVER_ERROR');
    const damaged = await app.request('/api/duplicate-groups', { headers: auth });
    expect(damaged.status).toBe(500);
    expect(apiErrorResponseSchema.parse(await damaged.json()).error.code).toBe('INTERNAL_SERVER_ERROR');
  });

  test('rejects malformed rebuild JSON instead of reporting success', async () => {
    const response = await app.request('/api/duplicate-groups/rebuild', {
      method: 'POST',
      headers: { ...auth, 'content-type': 'application/json' },
      body: '{"unexpected":true}',
    });
    expect(response.status).toBe(400);
    expect(apiErrorResponseSchema.parse(await response.json()).error.code).toBe('INVALID_REQUEST');
  });
});
