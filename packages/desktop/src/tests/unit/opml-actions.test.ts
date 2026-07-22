import { beforeEach, describe, expect, test, vi } from 'vitest';

const opmlClient = vi.hoisted(() => ({
  cancelImport: vi.fn(),
  confirmImport: vi.fn(),
  exportToFile: vi.fn(),
  listFolders: vi.fn(),
  selectImportFile: vi.fn(),
}));

vi.mock('@/ipc/manager', () => ({ ipc: { client: { opml: opmlClient } } }));

import {
  cancelOpmlImport,
  confirmOpmlImport,
  exportOpmlToFile,
  listFolders,
  OpmlActionError,
  selectOpmlImportFile,
} from '@/actions/opml';
import { opmlSessionInputSchema } from '@/ipc/opml/schemas';

const PREVIEW = {
  summary: {
    folderCount: 1,
    subscriptionCount: 1,
    candidateCount: 1,
    duplicateCount: 0,
    invalidCount: 0,
  },
  folderPaths: [['Tech']],
  items: [
    {
      index: 0,
      title: 'Example',
      xmlUrl: 'https://example.com/feed.xml',
      siteUrl: 'https://example.com/',
      folderPath: ['Tech'],
      status: 'candidate' as const,
      existingFeedId: null,
      error: null,
    },
  ],
};

beforeEach(() => vi.clearAllMocks());

describe('OPML renderer actions', () => {
  test('selects a native file without sending a path and parses a result without path or document', async () => {
    opmlClient.selectImportFile.mockResolvedValue({
      status: 'selected',
      session: { sessionId: 'session-1', fileName: 'subscriptions.opml', preview: PREVIEW },
    });

    await expect(selectOpmlImportFile()).resolves.toEqual({
      status: 'selected',
      session: { sessionId: 'session-1', fileName: 'subscriptions.opml', preview: PREVIEW },
    });
    expect(opmlClient.selectImportFile).toHaveBeenCalledWith();
  });

  test('confirms and cancels with only the opaque session id', async () => {
    opmlClient.confirmImport.mockResolvedValue({
      success: true,
      data: {
        summary: { createdCount: 1, duplicateCount: 0, failedCount: 0 },
        folderPaths: [['Tech']],
        items: [
          {
            index: 0,
            normalizedUrl: 'https://example.com/feed.xml',
            folderPath: ['Tech'],
            status: 'created',
            feedId: 'feed-1',
            error: null,
          },
        ],
      },
    });
    opmlClient.cancelImport.mockResolvedValue({ status: 'canceled' });

    await expect(confirmOpmlImport('session-1')).resolves.toMatchObject({
      summary: { createdCount: 1 },
    });
    await expect(cancelOpmlImport('session-2')).resolves.toEqual({ status: 'canceled' });
    expect(opmlClient.confirmImport).toHaveBeenCalledWith({ sessionId: 'session-1' });
    expect(opmlClient.cancelImport).toHaveBeenCalledWith({ sessionId: 'session-2' });
  });

  test('rejects arbitrary file paths at the OPML session IPC boundary', () => {
    expect(() => opmlSessionInputSchema.parse({ sessionId: 'session-1', path: '/private/input.opml' })).toThrow();
  });

  test('preserves structured server request failures and rejects malformed success data', async () => {
    opmlClient.confirmImport.mockResolvedValueOnce({
      success: false,
      error: {
        code: 'OPML_NO_SUBSCRIPTIONS',
        message: 'No subscriptions',
        requestId: 'request-import',
      },
    });

    const error = await confirmOpmlImport('session-1').catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(OpmlActionError);
    expect(error).toMatchObject({ code: 'OPML_NO_SUBSCRIPTIONS', requestId: 'request-import' });

    opmlClient.confirmImport.mockResolvedValueOnce({
      success: true,
      data: { summary: { createdCount: 10, duplicateCount: 0, failedCount: 0 }, folderPaths: [], items: [] },
    });
    await expect(confirmOpmlImport('session-1')).rejects.toThrow();
  });

  test('exports using a native save dialog and returns only a status and base file name', async () => {
    opmlClient.exportToFile
      .mockResolvedValueOnce({ status: 'canceled' })
      .mockResolvedValueOnce({ status: 'saved', fileName: 'subscriptions.opml' });

    await expect(exportOpmlToFile()).resolves.toEqual({ status: 'canceled' });
    await expect(exportOpmlToFile()).resolves.toEqual({ status: 'saved', fileName: 'subscriptions.opml' });
    expect(opmlClient.exportToFile).toHaveBeenCalledWith();
  });

  test('lists folders through a parsed action result and exposes request errors', async () => {
    opmlClient.listFolders.mockResolvedValueOnce({
      success: true,
      data: { folders: [{ id: 'folder-1', parentId: null, name: 'Tech', createdAtMs: 1 }] },
    });
    await expect(listFolders()).resolves.toEqual([{ id: 'folder-1', parentId: null, name: 'Tech', createdAtMs: 1 }]);

    opmlClient.listFolders.mockResolvedValueOnce({
      success: false,
      error: { code: 'FOLDERS_FAILED', message: 'database unavailable', requestId: 'request-folders' },
    });
    await expect(listFolders()).rejects.toMatchObject({ code: 'FOLDERS_FAILED', requestId: 'request-folders' });
  });

  test('rejects corrupt folder hierarchies at the IPC action boundary', async () => {
    opmlClient.listFolders
      .mockResolvedValueOnce({
        success: true,
        data: { folders: [{ id: 'orphan', parentId: 'missing', name: 'Orphan', createdAtMs: 1 }] },
      })
      .mockResolvedValueOnce({
        success: true,
        data: {
          folders: [
            { id: 'cycle-a', parentId: 'cycle-b', name: 'Cycle A', createdAtMs: 1 },
            { id: 'cycle-b', parentId: 'cycle-a', name: 'Cycle B', createdAtMs: 2 },
          ],
        },
      });

    await expect(listFolders()).rejects.toThrow('folder references a missing parent');
    await expect(listFolders()).rejects.toThrow('folder hierarchy contains a cycle');
  });

  test('rejects malformed select and export payloads instead of inventing cancellation', async () => {
    opmlClient.selectImportFile.mockResolvedValue({
      status: 'selected',
      path: '/private/input.opml',
      document: '<opml />',
    });
    opmlClient.exportToFile.mockResolvedValue({ status: 'saved', fileName: '' });

    await expect(selectOpmlImportFile()).rejects.toThrow();
    await expect(exportOpmlToFile()).rejects.toThrow();
  });
});
