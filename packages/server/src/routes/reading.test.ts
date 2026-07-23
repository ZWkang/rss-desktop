import type { Entry, Feed } from '@agent-collab/contracts';
import {
  apiErrorResponseSchema,
  entryReadingPositionResponseSchema,
  readingAnchorWindowResponseSchema,
  readingBatchCommandResponseSchema,
  readingCountsResponseSchema,
  readingEntriesResponseSchema,
  readingEntryCommandResponseSchema,
  readingScopeCommandPreviewResponseSchema,
  readingScopeCommandResponseSchema,
  readingScopePositionResponseSchema,
  readingScopeUnreadCountResponseSchema,
} from '@agent-collab/contracts';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Hono } from 'hono';

import { createDatabase, type AgentCollabDatabase } from '../db/client';
import { createFeedRepository } from '../db/feed-repository';
import { createFolderRepository } from '../db/folder-repository';
import { createReadingRepository } from '../db/reading-repository';
import { createTagRepository } from '../db/tag-repository';
import type { Logger } from '../lib/logger';
import { createErrorHandler } from '../middleware/error-handler';
import { requestContext } from '../middleware/request-context';
import { createReadingService } from '../reading/service';
import type { AppBindings } from '../types';
import { createReadingRoutes } from './reading';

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
  entryCount: 0,
  createdAtMs: 1,
};
const entry: Entry = {
  id: 'entry/with path',
  feedId: feed.id,
  sourceKey: 'source',
  url: null,
  title: 'Entry',
  author: null,
  summary: null,
  contentHtml: null,
  contentText: 'Body',
  publishedAtMs: null,
  updatedAtMs: null,
  createdAtMs: 2,
};

let database: AgentCollabDatabase;
let app: Hono<AppBindings>;

beforeEach(() => {
  database = createDatabase({ path: ':memory:' });
  database.initialize();
  createFeedRepository(database.connection).createFeed(feed, [entry], {
    validators: { etag: null, lastModified: null },
  });
  const service = createReadingService({ repository: createReadingRepository(database.connection), now: () => 500 });
  app = new Hono<AppBindings>();
  app.use('*', requestContext);
  app.onError(createErrorHandler(logger));
  app.route('/api/reading', createReadingRoutes(service));
});

afterEach(() => database.close());

describe('/api/reading', () => {
  test('lists inbox and counts, then returns the committed state and counts for a command', async () => {
    const listResponse = await app.request('/api/reading/entries?scope=inbox&limit=1');
    const page = readingEntriesResponseSchema.parse(await listResponse.json());
    expect(listResponse.status).toBe(200);
    expect(page.data.entries[0]?.entry.id).toBe(entry.id);
    expect(page.data.entries[0]?.state.isRead).toBe(false);

    const countsResponse = await app.request('/api/reading/counts');
    expect(readingCountsResponseSchema.parse(await countsResponse.json()).data).toEqual({
      inbox: 1,
      unread: 1,
      favorite: 0,
      later: 0,
      archive: 0,
    });

    const commandResponse = await app.request(`/api/reading/entries/${encodeURIComponent(entry.id)}/commands`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ command: 'mark-read' }),
    });
    const command = readingEntryCommandResponseSchema.parse(await commandResponse.json());
    expect(commandResponse.status).toBe(200);
    expect(command.data).toEqual({
      state: {
        entryId: entry.id,
        isRead: true,
        readAtMs: 500,
        isStarred: false,
        starredAtMs: null,
        isSavedForLater: false,
        savedForLaterAtMs: null,
        isArchived: false,
        archivedAtMs: null,
      },
      counts: { inbox: 1, unread: 0, favorite: 0, later: 0, archive: 0 },
    });

    const unread = readingEntriesResponseSchema.parse(
      await (await app.request('/api/reading/entries?scope=unread')).json(),
    );
    expect(unread.data.entries).toEqual([]);
  });

  test('parses repeated tagId filters as canonical AND and returns missing Tag errors with request ids', async () => {
    const tags = createTagRepository(database.connection);
    tags.createTag({ id: 'tag-a', name: 'A', normalizedName: 'a', nowMs: 10 });
    tags.createTag({ id: 'tag-b', name: 'B', normalizedName: 'b', nowMs: 10 });
    tags.commandEntryTags({
      entryIds: [entry.id],
      tagIds: ['tag-a', 'tag-b'],
      command: 'add',
      nowMs: 11,
    });

    const response = await app.request('/api/reading/entries?scope=inbox&tagId=tag-b&tagId=tag-a');
    expect(response.status).toBe(200);
    expect(readingEntriesResponseSchema.parse(await response.json()).data.entries[0]?.entry.id).toBe(entry.id);

    const duplicate = await app.request('/api/reading/entries?scope=inbox&tagId=tag-a&tagId=tag-a');
    expect(duplicate.status).toBe(400);

    const missing = await app.request('/api/reading/entries?scope=inbox&tagId=missing-tag', {
      headers: { 'x-request-id': 'missing-tag-filter' },
    });
    expect(missing.status).toBe(404);
    expect(apiErrorResponseSchema.parse(await missing.json()).error).toEqual({
      code: 'TAG_NOT_FOUND',
      message: 'Tag not found: missing-tag',
      requestId: 'missing-tag-filter',
    });
  });

  test('rejects illegal scopes, cursors, JSON, commands, and missing entries with request ids', async () => {
    for (const path of [
      '/api/reading/entries?scope=unknown',
      '/api/reading/entries?scope=feed',
      '/api/reading/entries?scope=inbox&feedId=feed-1',
      '/api/reading/entries?scope=inbox&cursor=bad',
    ]) {
      const response = await app.request(path, { headers: { 'x-request-id': 'bad-query' } });
      const error = apiErrorResponseSchema.parse(await response.json());
      expect(response.status).toBe(400);
      expect(error.error).toMatchObject({ code: 'INVALID_REQUEST', requestId: 'bad-query' });
    }

    const badJson = await app.request(`/api/reading/entries/${encodeURIComponent(entry.id)}/commands`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-request-id': 'bad-json' },
      body: '{',
    });
    expect(badJson.status).toBe(400);
    expect(apiErrorResponseSchema.parse(await badJson.json()).error.requestId).toBe('bad-json');

    for (const path of ['/api/reading/scope-commands/preview', '/api/reading/scope-commands']) {
      const response = await app.request(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-request-id': 'bad-scope-json' },
        body: '{',
      });
      expect(response.status).toBe(400);
      expect(apiErrorResponseSchema.parse(await response.json()).error).toMatchObject({
        code: 'INVALID_REQUEST',
        message: 'Request body must be valid JSON',
        requestId: 'bad-scope-json',
      });
    }

    const badCommand = await app.request(`/api/reading/entries/${encodeURIComponent(entry.id)}/commands`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-request-id': 'bad-command' },
      body: JSON.stringify({ command: 'favorite' }),
    });
    expect(badCommand.status).toBe(400);
    expect(apiErrorResponseSchema.parse(await badCommand.json()).error).toMatchObject({
      code: 'INVALID_REQUEST',
      requestId: 'bad-command',
    });

    const missing = await app.request('/api/reading/entries/missing/commands', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-request-id': 'missing-entry' },
      body: JSON.stringify({ command: 'mark-read' }),
    });
    expect(missing.status).toBe(404);
    expect(apiErrorResponseSchema.parse(await missing.json()).error).toMatchObject({
      code: 'ENTRY_NOT_FOUND',
      requestId: 'missing-entry',
    });
  });

  test('applies an explicit batch through the public route and leaves every state unchanged on a missing id', async () => {
    const secondEntry: Entry = {
      ...entry,
      id: 'entry-second',
      sourceKey: 'source-second',
      title: 'Second entry',
      createdAtMs: 3,
    };
    createFeedRepository(database.connection).recordSuccessfulFetch(feed, [secondEntry], {
      etag: null,
      lastModified: null,
    });

    const response = await app.request('/api/reading/entries/batch-commands', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ entryIds: [entry.id, secondEntry.id], command: 'star' }),
    });
    expect(response.status).toBe(200);
    const result = readingBatchCommandResponseSchema.parse(await response.json()).data;
    expect(result.items.map((state) => state.entryId)).toEqual([entry.id, secondEntry.id]);
    expect(result.affectedCount).toBe(2);
    expect(result.counts.favorite).toBe(2);

    const missing = await app.request('/api/reading/entries/batch-commands', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-request-id': 'missing-batch-entry' },
      body: JSON.stringify({ entryIds: [entry.id, 'missing'], command: 'unstar' }),
    });
    expect(missing.status).toBe(404);
    expect(apiErrorResponseSchema.parse(await missing.json()).error).toMatchObject({
      code: 'ENTRY_NOT_FOUND',
      requestId: 'missing-batch-entry',
    });
    const favorite = readingEntriesResponseSchema.parse(
      await (await app.request('/api/reading/entries?scope=favorite')).json(),
    ).data.entries;
    expect(favorite.map((item) => item.entry.id)).toEqual([entry.id, secondEntry.id]);

    const duplicate = await app.request('/api/reading/entries/batch-commands', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ entryIds: [entry.id, entry.id], command: 'star' }),
    });
    expect(duplicate.status).toBe(400);
  });

  test('does not hide a missing reading state behind an empty page', async () => {
    database.connection.query('DELETE FROM entry_reading_states WHERE entry_id = ?').run(entry.id);
    const response = await app.request('/api/reading/entries?scope=inbox', {
      headers: { 'x-request-id': 'integrity-error' },
    });
    const error = apiErrorResponseSchema.parse(await response.json());
    expect(response.status).toBe(500);
    expect(error.error).toEqual({
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Internal server error',
      requestId: 'integrity-error',
    });
  });

  test('serves recursive folder pages, unread count, and scope mark-read preview and commit', async () => {
    const folders = createFolderRepository(database.connection);
    const root = folders.createFolder({ parentId: null, name: 'Root' }, 10);
    const child = folders.createFolder({ parentId: root.id, name: 'Child' }, 11);
    folders.moveFeedToFolder({ feedId: feed.id, folderId: child.id });

    const listResponse = await app.request(`/api/reading/entries?scope=folder&folderId=${encodeURIComponent(root.id)}`);
    expect(listResponse.status).toBe(200);
    expect(readingEntriesResponseSchema.parse(await listResponse.json()).data.entries[0]?.entry.id).toBe(entry.id);

    const countResponse = await app.request(
      `/api/reading/scope-unread-count?scope=folder&folderId=${encodeURIComponent(root.id)}`,
    );
    expect(countResponse.status).toBe(200);
    expect(readingScopeUnreadCountResponseSchema.parse(await countResponse.json()).data).toEqual({ unreadCount: 1 });

    const body = JSON.stringify({ scope: { kind: 'folder', folderId: root.id }, command: 'mark-read' });
    const previewResponse = await app.request('/api/reading/scope-commands/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    });
    expect(previewResponse.status).toBe(200);
    expect(readingScopeCommandPreviewResponseSchema.parse(await previewResponse.json()).data).toEqual({
      candidateCount: 1,
    });

    const commandResponse = await app.request('/api/reading/scope-commands', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    });
    expect(commandResponse.status).toBe(200);
    expect(readingScopeCommandResponseSchema.parse(await commandResponse.json()).data).toEqual({
      affectedCount: 1,
      counts: { inbox: 1, unread: 0, favorite: 0, later: 0, archive: 0 },
    });
  });

  test('returns request-scoped 404s for a missing recursive folder across all reading endpoints', async () => {
    const body = JSON.stringify({ scope: { kind: 'folder', folderId: 'missing' }, command: 'mark-read' });
    const requests = [
      app.request('/api/reading/entries?scope=folder&folderId=missing', {
        headers: { 'x-request-id': 'missing-folder-page' },
      }),
      app.request('/api/reading/scope-unread-count?scope=folder&folderId=missing', {
        headers: { 'x-request-id': 'missing-folder-count' },
      }),
      app.request('/api/reading/scope-commands/preview', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-request-id': 'missing-folder-preview' },
        body,
      }),
      app.request('/api/reading/scope-commands', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-request-id': 'missing-folder-command' },
        body,
      }),
    ];

    const responses = await Promise.all(requests);
    for (const response of responses) {
      const error = apiErrorResponseSchema.parse(await response.json());
      expect(response.status).toBe(404);
      expect(error.error.code).toBe('FOLDER_NOT_FOUND');
      expect(error.error.requestId).toStartWith('missing-folder-');
    }
  });

  test('persists entry and scope positions and serves explicit anchor windows through public routes', async () => {
    const entryPath = `/api/reading/entries/${encodeURIComponent(entry.id)}/position`;
    const initialEntry = await app.request(entryPath);
    expect(initialEntry.status).toBe(200);
    expect(entryReadingPositionResponseSchema.parse(await initialEntry.json()).data.position).toBeNull();

    const savedEntry = await app.request(entryPath, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ progress: 0.35 }),
    });
    expect(savedEntry.status).toBe(200);
    expect(entryReadingPositionResponseSchema.parse(await savedEntry.json()).data.position).toEqual({
      entryId: entry.id,
      progress: 0.35,
      updatedAtMs: 500,
    });

    const scopePath = '/api/reading/scope-position?scope=inbox';
    expect(
      readingScopePositionResponseSchema.parse(await (await app.request(scopePath)).json()).data.position,
    ).toBeNull();
    const savedScope = await app.request('/api/reading/scope-position', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scope: { kind: 'inbox' }, anchorEntryId: entry.id }),
    });
    expect(savedScope.status).toBe(200);
    expect(readingScopePositionResponseSchema.parse(await savedScope.json()).data.position).toEqual({
      scope: { kind: 'inbox' },
      anchorEntryId: entry.id,
      updatedAtMs: 500,
    });

    const anchor = await app.request(
      `/api/reading/anchor-window?scope=inbox&anchorEntryId=${encodeURIComponent(entry.id)}&limit=10`,
    );
    expect(anchor.status).toBe(200);
    expect(readingAnchorWindowResponseSchema.parse(await anchor.json()).data).toMatchObject({
      status: 'available',
      anchorEntryId: entry.id,
      hasNewerEntries: false,
    });
  });

  test('rejects invalid position writes and returns request-scoped 404s for missing position targets', async () => {
    const invalid = await app.request(`/api/reading/entries/${encodeURIComponent(entry.id)}/position`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', 'x-request-id': 'bad-progress' },
      body: JSON.stringify({ progress: 1.5 }),
    });
    expect(invalid.status).toBe(400);
    expect(apiErrorResponseSchema.parse(await invalid.json()).error).toMatchObject({
      code: 'INVALID_REQUEST',
      requestId: 'bad-progress',
    });

    const missingEntry = await app.request('/api/reading/entries/missing/position', {
      headers: { 'x-request-id': 'missing-position-entry' },
    });
    expect(missingEntry.status).toBe(404);
    expect(apiErrorResponseSchema.parse(await missingEntry.json()).error).toMatchObject({
      code: 'ENTRY_NOT_FOUND',
      requestId: 'missing-position-entry',
    });

    const missingFeed = await app.request('/api/reading/scope-position?scope=feed&feedId=missing', {
      headers: { 'x-request-id': 'missing-position-feed' },
    });
    expect(missingFeed.status).toBe(404);
    expect(apiErrorResponseSchema.parse(await missingFeed.json()).error).toMatchObject({
      code: 'FEED_NOT_FOUND',
      requestId: 'missing-position-feed',
    });
  });
});
