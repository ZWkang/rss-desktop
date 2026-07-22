import { describe, expect, test } from 'bun:test';

import { FolderRepositoryError, type FolderRepository } from '../db/folder-repository';
import { createFolderService, FolderServiceError } from './service';

const folder = { id: 'folder-1', parentId: null, name: 'Tech', createdAtMs: 10 };

function createRepository(overrides: Partial<FolderRepository> = {}): FolderRepository {
  return {
    listFolders: () => [folder],
    getOrCreateFolderPath: () => folder.id,
    getOrCreateFolderPaths: () => {},
    createFolder: () => folder,
    renameFolder: (_request) => ({ ...folder, name: _request.name }),
    moveFolder: (_request) => ({ ...folder, parentId: _request.parentId }),
    deleteFolder: (folderId) => ({ folderId }),
    moveFeedToFolder: (request) => request,
    ...overrides,
  };
}

describe('folder service', () => {
  test('validates commands, supplies server time, and returns repository-confirmed results', () => {
    const calls: unknown[][] = [];
    const repository = createRepository({
      createFolder: (request, nowMs) => {
        calls.push(['create', request, nowMs]);
        return { ...folder, parentId: request.parentId, name: request.name, createdAtMs: nowMs };
      },
      renameFolder: (request) => {
        calls.push(['rename', request]);
        return { ...folder, name: request.name };
      },
      moveFolder: (request) => {
        calls.push(['move', request]);
        return { ...folder, parentId: request.parentId };
      },
      deleteFolder: (folderId) => {
        calls.push(['delete', folderId]);
        return { folderId };
      },
      moveFeedToFolder: (request) => {
        calls.push(['move-feed', request]);
        return request;
      },
    });
    const service = createFolderService({ repository, now: () => 99 });

    expect(service.createFolder({ parentId: null, name: 'New' }).createdAtMs).toBe(99);
    expect(service.renameFolder({ folderId: folder.id, name: 'Renamed' }).name).toBe('Renamed');
    expect(service.moveFolder({ folderId: folder.id, parentId: 'folder-2' }).parentId).toBe('folder-2');
    expect(service.deleteFolder({ folderId: folder.id })).toEqual({ folderId: folder.id });
    expect(service.moveFeedToFolder({ feedId: 'feed-1', folderId: null })).toEqual({
      feedId: 'feed-1',
      folderId: null,
    });
    expect(service.listFolders()).toEqual([folder]);
    expect(calls).toEqual([
      ['create', { parentId: null, name: 'New' }, 99],
      ['rename', { folderId: folder.id, name: 'Renamed' }],
      ['move', { folderId: folder.id, parentId: 'folder-2' }],
      ['delete', folder.id],
      ['move-feed', { feedId: 'feed-1', folderId: null }],
    ]);

    expect(() => service.createFolder({ parentId: null, name: ' New ' })).toThrow();
  });

  test('maps stable repository failures and preserves non-empty blocker details', () => {
    const repository = createRepository({
      createFolder: () => {
        throw new FolderRepositoryError('FOLDER_PARENT_NOT_FOUND', 'Parent folder not found: missing');
      },
      deleteFolder: () => {
        throw new FolderRepositoryError('FOLDER_NOT_EMPTY', 'Folder is not empty', {
          directFeedCount: 2,
          directChildFolderCount: 1,
        });
      },
    });
    const service = createFolderService({ repository });

    expect(() => service.createFolder({ parentId: 'missing', name: 'Child' })).toThrow(
      new FolderServiceError('FOLDER_PARENT_NOT_FOUND', 'Parent folder not found: missing'),
    );
    const error = captureServiceError(() => service.deleteFolder({ folderId: folder.id }));
    expect(error).toMatchObject({
      code: 'FOLDER_NOT_EMPTY',
      directFeedCount: 2,
      directChildFolderCount: 1,
    });
  });
});

function captureServiceError(operation: () => unknown): FolderServiceError {
  try {
    operation();
  } catch (error) {
    if (error instanceof FolderServiceError) return error;
    throw error;
  }
  throw new Error('Expected folder service operation to fail');
}
