import { describe, expect, test } from 'bun:test';

import {
  createFolderRequestSchema,
  deleteFolderActionResultSchema,
  deleteFolderRequestSchema,
  deleteFolderResponseSchema,
  folderMutationResponseSchema,
  folderNotEmptyErrorResponseSchema,
  moveFeedToFolderRequestSchema,
  moveFeedToFolderResponseSchema,
  moveFolderRequestSchema,
  renameFolderRequestSchema,
} from './index';

const folder = { id: 'folder-1', parentId: null, name: 'Tech', createdAtMs: 1 };

describe('folder mutation contracts', () => {
  test('parses create, rename, move, delete, and feed placement requests', () => {
    expect(createFolderRequestSchema.parse({ parentId: null, name: 'Tech' })).toEqual({
      parentId: null,
      name: 'Tech',
    });
    expect(renameFolderRequestSchema.parse({ folderId: 'folder-1', name: 'Research' })).toEqual({
      folderId: 'folder-1',
      name: 'Research',
    });
    expect(moveFolderRequestSchema.parse({ folderId: 'folder-1', parentId: 'folder-2' })).toEqual({
      folderId: 'folder-1',
      parentId: 'folder-2',
    });
    expect(deleteFolderRequestSchema.parse({ folderId: 'folder-1' })).toEqual({ folderId: 'folder-1' });
    expect(moveFeedToFolderRequestSchema.parse({ feedId: 'feed-1', folderId: null })).toEqual({
      feedId: 'feed-1',
      folderId: null,
    });
  });

  test('rejects empty ids, unnormalized names, and unknown mutation fields', () => {
    expect(() => createFolderRequestSchema.parse({ parentId: null, name: ' Tech ' })).toThrow();
    expect(() => renameFolderRequestSchema.parse({ folderId: '', name: 'Tech' })).toThrow();
    expect(() => moveFolderRequestSchema.parse({ folderId: 'folder-1', parentId: '' })).toThrow();
    expect(() => deleteFolderRequestSchema.parse({ folderId: 'folder-1', recursive: true })).toThrow();
    expect(() => moveFeedToFolderRequestSchema.parse({ feedId: '', folderId: null })).toThrow();
  });

  test('parses mutation confirmations and requires real non-empty blocker counts', () => {
    expect(folderMutationResponseSchema.parse({ success: true, data: { folder } }).data.folder).toEqual(folder);
    expect(deleteFolderResponseSchema.parse({ success: true, data: { folderId: folder.id } }).data.folderId).toBe(
      folder.id,
    );
    expect(
      moveFeedToFolderResponseSchema.parse({
        success: true,
        data: { assignment: { feedId: 'feed-1', folderId: folder.id } },
      }).data.assignment,
    ).toEqual({ feedId: 'feed-1', folderId: folder.id });

    const blocked = {
      success: false as const,
      error: {
        code: 'FOLDER_NOT_EMPTY' as const,
        message: 'Folder is not empty',
        requestId: 'request-1',
        directFeedCount: 2,
        directChildFolderCount: 1,
      },
    };
    expect(folderNotEmptyErrorResponseSchema.parse(blocked)).toEqual(blocked);
    expect(deleteFolderActionResultSchema.parse(blocked)).toEqual(blocked);
    expect(() =>
      folderNotEmptyErrorResponseSchema.parse({
        ...blocked,
        error: { ...blocked.error, directFeedCount: -1 },
      }),
    ).toThrow();
  });

  test('rejects malformed non-empty blockers from the delete action result', () => {
    const blockerError = {
      code: 'FOLDER_NOT_EMPTY' as const,
      message: 'Folder is not empty',
      requestId: 'request-1',
    };

    for (const malformed of [
      { success: false, error: blockerError },
      { success: false, error: { ...blockerError, directFeedCount: 1 } },
      { success: false, error: { ...blockerError, directChildFolderCount: 1 } },
      { success: false, error: { ...blockerError, directFeedCount: -1, directChildFolderCount: 0 } },
      { success: false, error: { ...blockerError, directFeedCount: 0, directChildFolderCount: 1.5 } },
    ]) {
      expect(deleteFolderActionResultSchema.safeParse(malformed).success).toBe(false);
    }
  });

  test('accepts other generic delete errors', () => {
    const notFound = {
      success: false as const,
      error: {
        code: 'FOLDER_NOT_FOUND',
        message: 'Folder was not found',
        requestId: 'request-2',
      },
    };

    expect(deleteFolderActionResultSchema.parse(notFound)).toEqual(notFound);
  });
});
