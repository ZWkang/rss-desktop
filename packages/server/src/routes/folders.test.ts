import {
  apiErrorResponseSchema,
  deleteFolderResponseSchema,
  folderMutationResponseSchema,
  folderNotEmptyErrorResponseSchema,
  moveFeedToFolderResponseSchema,
} from '@agent-collab/contracts';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Hono } from 'hono';

import { createDatabase, type AgentCollabDatabase } from '../db/client';
import { createFeedRepository } from '../db/feed-repository';
import { createFolderRepository } from '../db/folder-repository';
import { createFolderService } from '../folder/service';
import type { Logger } from '../lib/logger';
import { createErrorHandler } from '../middleware/error-handler';
import { requestContext } from '../middleware/request-context';
import type { AppBindings } from '../types';
import { createFeedFolderRoutes, createFolderRoutes } from './folders';

const noop = (): void => {};
const logger: Logger = { debug: noop, info: noop, warn: noop, error: noop, child: () => logger };

let database: AgentCollabDatabase;
let app: Hono<AppBindings>;

beforeEach(() => {
  database = createDatabase({ path: ':memory:' });
  database.initialize();
  const service = createFolderService({ repository: createFolderRepository(database.connection), now: () => 50 });
  app = new Hono<AppBindings>();
  app.use('*', requestContext);
  app.onError(createErrorHandler(logger));
  app.route('/api/folders', createFolderRoutes(service));
  app.route('/api/feeds', createFeedFolderRoutes(service));
});

afterEach(() => database.close());

function jsonHeaders(requestId: string): Record<string, string> {
  return { 'content-type': 'application/json', 'x-request-id': requestId };
}

describe('folder mutation routes', () => {
  test('creates, renames, and moves folders through confirmed server responses', async () => {
    const rootResponse = await app.request('/api/folders', {
      method: 'POST',
      headers: jsonHeaders('create-root'),
      body: JSON.stringify({ parentId: null, name: 'Root' }),
    });
    const root = folderMutationResponseSchema.parse(await rootResponse.json()).data.folder;
    expect(rootResponse.status).toBe(201);
    expect(root).toMatchObject({ parentId: null, name: 'Root', createdAtMs: 50 });

    const childResponse = await app.request('/api/folders', {
      method: 'POST',
      headers: jsonHeaders('create-child'),
      body: JSON.stringify({ parentId: root.id, name: 'Child' }),
    });
    const child = folderMutationResponseSchema.parse(await childResponse.json()).data.folder;
    expect(child.parentId).toBe(root.id);

    const renamedResponse = await app.request(`/api/folders/${child.id}`, {
      method: 'PATCH',
      headers: jsonHeaders('rename-child'),
      body: JSON.stringify({ name: 'Renamed' }),
    });
    expect(folderMutationResponseSchema.parse(await renamedResponse.json()).data.folder.name).toBe('Renamed');

    const movedResponse = await app.request(`/api/folders/${child.id}`, {
      method: 'PATCH',
      headers: jsonHeaders('move-child'),
      body: JSON.stringify({ parentId: null }),
    });
    expect(folderMutationResponseSchema.parse(await movedResponse.json()).data.folder.parentId).toBeNull();
  });

  test('moves a feed to a folder and back to root', async () => {
    const repository = createFolderRepository(database.connection);
    const folder = repository.createFolder({ parentId: null, name: 'Target' }, 1);
    createFeedRepository(database.connection).createFeed(
      {
        id: 'feed-1',
        url: 'https://feed-1.example/feed.xml',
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
      },
      [],
      { validators: { etag: null, lastModified: null } },
    );

    const assignedResponse = await app.request('/api/feeds/feed-1/folder', {
      method: 'PATCH',
      headers: jsonHeaders('assign-feed'),
      body: JSON.stringify({ folderId: folder.id }),
    });
    expect(moveFeedToFolderResponseSchema.parse(await assignedResponse.json()).data.assignment).toEqual({
      feedId: 'feed-1',
      folderId: folder.id,
    });

    const rootResponse = await app.request('/api/feeds/feed-1/folder', {
      method: 'PATCH',
      headers: jsonHeaders('unassign-feed'),
      body: JSON.stringify({ folderId: null }),
    });
    expect(moveFeedToFolderResponseSchema.parse(await rootResponse.json()).data.assignment.folderId).toBeNull();
  });

  test('rejects deleting a non-empty folder with direct counts, then deletes it after clearing', async () => {
    const repository = createFolderRepository(database.connection);
    const parent = repository.createFolder({ parentId: null, name: 'Parent' }, 1);
    const child = repository.createFolder({ parentId: parent.id, name: 'Child' }, 2);
    createFeedRepository(database.connection).createFeed(
      {
        id: 'feed-1',
        url: 'https://delete.example/feed.xml',
        siteUrl: null,
        title: 'Feed',
        description: null,
        format: 'rss',
        folderId: parent.id,
        lastCheckedAtMs: 1,
        lastSuccessfulAtMs: 1,
        lastHttpStatus: 200,
        consecutiveFailureCount: 0,
        lastError: null,
        entryCount: 0,
        createdAtMs: 1,
      },
      [],
      { validators: { etag: null, lastModified: null } },
    );

    const blockedResponse = await app.request(`/api/folders/${parent.id}`, {
      method: 'DELETE',
      headers: { 'x-request-id': 'blocked-delete' },
    });
    const blocked = folderNotEmptyErrorResponseSchema.parse(await blockedResponse.json());
    expect(blockedResponse.status).toBe(409);
    expect(blocked.error).toMatchObject({
      requestId: 'blocked-delete',
      directFeedCount: 1,
      directChildFolderCount: 1,
    });

    await app.request(`/api/folders/${child.id}`, { method: 'DELETE' });
    await app.request('/api/feeds/feed-1/folder', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ folderId: null }),
    });
    const deletedResponse = await app.request(`/api/folders/${parent.id}`, { method: 'DELETE' });
    expect(deleteFolderResponseSchema.parse(await deletedResponse.json()).data.folderId).toBe(parent.id);
  });

  test('maps invalid input, conflicts, cycles, and missing targets to stable request-scoped errors', async () => {
    const repository = createFolderRepository(database.connection);
    const parent = repository.createFolder({ parentId: null, name: 'Parent' }, 1);
    const child = repository.createFolder({ parentId: parent.id, name: 'Child' }, 2);

    const cases: Array<{ path: string; method: string; body?: string; status: number; code: string }> = [
      { path: '/api/folders', method: 'POST', body: '{', status: 400, code: 'INVALID_REQUEST' },
      {
        path: '/api/folders',
        method: 'POST',
        body: JSON.stringify({ parentId: null, name: ' Parent ' }),
        status: 400,
        code: 'INVALID_REQUEST',
      },
      {
        path: '/api/folders',
        method: 'POST',
        body: JSON.stringify({ parentId: null, name: 'Parent' }),
        status: 409,
        code: 'FOLDER_NAME_CONFLICT',
      },
      {
        path: `/api/folders/${parent.id}`,
        method: 'PATCH',
        body: JSON.stringify({ parentId: child.id }),
        status: 409,
        code: 'FOLDER_MOVE_CYCLE',
      },
      {
        path: '/api/folders/missing',
        method: 'DELETE',
        status: 404,
        code: 'FOLDER_NOT_FOUND',
      },
      {
        path: '/api/feeds/missing/folder',
        method: 'PATCH',
        body: JSON.stringify({ folderId: null }),
        status: 404,
        code: 'FEED_NOT_FOUND',
      },
    ];

    for (const item of cases) {
      const response = await app.request(item.path, {
        method: item.method,
        headers: jsonHeaders('folder-error'),
        body: item.body,
      });
      const error = apiErrorResponseSchema.parse(await response.json());
      expect(response.status).toBe(item.status);
      expect(error.error).toMatchObject({ code: item.code, requestId: 'folder-error' });
    }
  });
});
