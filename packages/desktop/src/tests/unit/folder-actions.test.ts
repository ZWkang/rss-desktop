import { beforeEach, describe, expect, test, vi } from 'vitest';

const folderClient = vi.hoisted(() => ({
  createFolder: vi.fn(),
  deleteFolder: vi.fn(),
  listFolders: vi.fn(),
  moveFeedToFolder: vi.fn(),
  moveFolder: vi.fn(),
  renameFolder: vi.fn(),
}));

vi.mock('@/ipc/manager', () => ({ ipc: { client: { folder: folderClient } } }));

import {
  createFolder,
  deleteFolder,
  FolderActionError,
  listFolders,
  moveFeedToFolder,
  moveFolder,
  renameFolder,
} from '@/actions/folder';

const FOLDER = { id: 'folder-1', parentId: null, name: 'Tech', createdAtMs: 1 };

beforeEach(() => vi.clearAllMocks());

describe('folder renderer actions', () => {
  test('parses list and mutation results after IPC', async () => {
    folderClient.listFolders.mockResolvedValue({ success: true, data: { folders: [FOLDER] } });
    folderClient.createFolder.mockResolvedValue({ success: true, data: { folder: FOLDER } });
    folderClient.renameFolder.mockResolvedValue({ success: true, data: { folder: { ...FOLDER, name: 'News' } } });
    folderClient.moveFolder.mockResolvedValue({
      success: true,
      data: { folder: { ...FOLDER, parentId: 'folder-parent' } },
    });
    folderClient.deleteFolder.mockResolvedValue({ success: true, data: { folderId: FOLDER.id } });
    folderClient.moveFeedToFolder.mockResolvedValue({
      success: true,
      data: { assignment: { feedId: 'feed-1', folderId: FOLDER.id } },
    });

    await expect(listFolders()).resolves.toEqual([FOLDER]);
    await expect(createFolder({ parentId: null, name: 'Tech' })).resolves.toEqual(FOLDER);
    await expect(renameFolder({ folderId: FOLDER.id, name: 'News' })).resolves.toMatchObject({ name: 'News' });
    await expect(moveFolder({ folderId: FOLDER.id, parentId: 'folder-parent' })).resolves.toMatchObject({
      parentId: 'folder-parent',
    });
    await expect(deleteFolder({ folderId: FOLDER.id })).resolves.toEqual({ folderId: FOLDER.id });
    await expect(moveFeedToFolder({ feedId: 'feed-1', folderId: FOLDER.id })).resolves.toEqual({
      feedId: 'feed-1',
      folderId: FOLDER.id,
    });
  });

  test('preserves request context and direct blocking counts for a non-empty delete', async () => {
    folderClient.deleteFolder.mockResolvedValue({
      success: false,
      error: {
        code: 'FOLDER_NOT_EMPTY',
        message: 'Folder is not empty',
        requestId: 'folder-request',
        directFeedCount: 2,
        directChildFolderCount: 1,
      },
    });

    const error = await deleteFolder({ folderId: FOLDER.id }).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(FolderActionError);
    expect(error).toMatchObject({
      code: 'FOLDER_NOT_EMPTY',
      requestId: 'folder-request',
      directFeedCount: 2,
      directChildFolderCount: 1,
    });
  });

  test('rejects malformed IPC success data', async () => {
    folderClient.createFolder.mockResolvedValue({ success: true, data: { folder: { ...FOLDER, name: ' Tech ' } } });
    await expect(createFolder({ parentId: null, name: 'Tech' })).rejects.toThrow();
  });
});
