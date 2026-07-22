import { Buffer } from 'node:buffer';
import path from 'node:path';

import type { BrowserWindow } from 'electron';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { createReadingDataFileCoordinator, ReadingDataFileCoordinatorError } from '@/reading-data/file-coordinator';

const PREVIEW = {
  summary: { matchedCount: 0, changedCount: 0, unchangedCount: 0, unmatchedCount: 1 },
  entries: [
    {
      identity: { feedUrl: 'https://example.com/feed', sourceKey: 'missing' },
      status: 'unmatched' as const,
    },
  ],
  scopePositions: [],
};
const window = {} as BrowserWindow;

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
}

function dependencies() {
  const fileHandle = { close: vi.fn(), sync: vi.fn(), writeFile: vi.fn() };
  return {
    dialog: { showOpenDialog: vi.fn(), showSaveDialog: vi.fn() },
    fileHandle,
    fileSystem: { open: vi.fn().mockResolvedValue(fileHandle), readFile: vi.fn(), rename: vi.fn(), unlink: vi.fn() },
    localService: { request: vi.fn() },
    randomId: vi.fn(() => 'reading-session-1'),
    randomSuffix: vi.fn(() => 'temporary-1'),
  };
}

describe('reading data file coordinator', () => {
  beforeEach(() => vi.clearAllMocks());

  test('selects one JSON file, keeps path/document in main, and previews without exposing either', async () => {
    const input = dependencies();
    const document = '{"format":"agent-collab-reading-data","version":1}';
    input.dialog.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ['/private/backups/reading.json'] });
    input.fileSystem.readFile.mockResolvedValue(Buffer.from(document));
    input.localService.request.mockResolvedValue(jsonResponse({ success: true, data: PREVIEW }));

    const result = await createReadingDataFileCoordinator(input).selectImportFile(window);
    expect(result).toEqual({
      status: 'selected',
      session: { sessionId: 'reading-session-1', fileName: 'reading.json', preview: PREVIEW },
    });
    expect(input.dialog.showOpenDialog).toHaveBeenCalledWith(window, {
      properties: ['openFile'],
      filters: [{ name: '阅读数据备份', extensions: ['json'] }],
    });
    expect(input.localService.request).toHaveBeenCalledWith('/api/reading-data/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ document }),
    });
    expect(JSON.stringify(result)).not.toContain('/private/backups');
    expect(JSON.stringify(result)).not.toContain('agent-collab-reading-data');
  });

  test('cancellation is side-effect free and invalid UTF-8/read failures are explicit', async () => {
    const canceled = dependencies();
    canceled.dialog.showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] });
    await expect(createReadingDataFileCoordinator(canceled).selectImportFile(window)).resolves.toEqual({
      status: 'canceled',
    });
    expect(canceled.fileSystem.readFile).not.toHaveBeenCalled();
    expect(canceled.localService.request).not.toHaveBeenCalled();

    const invalid = dependencies();
    invalid.dialog.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ['/tmp/bad.json'] });
    invalid.fileSystem.readFile.mockResolvedValue(Buffer.from([0xc3, 0x28]));
    await expect(createReadingDataFileCoordinator(invalid).selectImportFile(window)).rejects.toMatchObject({
      code: 'READING_DATA_FILE_READ_FAILED',
    });

    const unreadable = dependencies();
    unreadable.dialog.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ['/private/no.json'] });
    unreadable.fileSystem.readFile.mockRejectedValue(new Error("EACCES '/private/no.json'"));
    const error = await createReadingDataFileCoordinator(unreadable)
      .selectImportFile(window)
      .catch((reason) => reason);
    expect(error).toBeInstanceOf(ReadingDataFileCoordinatorError);
    expect(String(error)).not.toContain('/private/');
  });

  test('confirms from pending raw text, retains failures for retry, clears success, and rejects stale ids', async () => {
    const input = dependencies();
    const document = '{"version":1}';
    input.dialog.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ['/tmp/reading.json'] });
    input.fileSystem.readFile.mockResolvedValue(Buffer.from(document));
    input.localService.request
      .mockResolvedValueOnce(jsonResponse({ success: true, data: PREVIEW }))
      .mockResolvedValueOnce(
        jsonResponse({
          success: false,
          error: { code: 'RESTORE_FAILED', message: 'retry', requestId: 'request-1' },
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ success: true, data: PREVIEW }));
    const coordinator = createReadingDataFileCoordinator(input);

    await coordinator.selectImportFile(window);
    await expect(coordinator.confirmImport('opml-session-1')).rejects.toMatchObject({
      code: 'READING_DATA_IMPORT_SESSION_NOT_FOUND',
    });
    await expect(coordinator.confirmImport('reading-session-1')).resolves.toMatchObject({ success: false });
    await expect(coordinator.confirmImport('reading-session-1')).resolves.toEqual({ success: true, data: PREVIEW });
    await expect(coordinator.confirmImport('reading-session-1')).rejects.toMatchObject({
      code: 'READING_DATA_IMPORT_SESSION_NOT_FOUND',
    });
    expect(input.localService.request).toHaveBeenLastCalledWith('/api/reading-data/restore', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ document }),
    });
  });

  test('exports before save dialog and replaces the chosen file through a sibling temp rename', async () => {
    const input = dependencies();
    const target = '/tmp/backups/reading.json';
    input.localService.request.mockResolvedValue(
      jsonResponse({
        success: true,
        data: { document: '{}\n', suggestedFileName: '../agent-collab-reading-data.json' },
      }),
    );
    input.dialog.showSaveDialog.mockResolvedValue({ canceled: false, filePath: target });
    const coordinator = createReadingDataFileCoordinator(input);

    await expect(coordinator.exportToFile(window)).resolves.toEqual({ status: 'saved', fileName: 'reading.json' });
    expect(input.localService.request.mock.invocationCallOrder[0]).toBeLessThan(
      input.dialog.showSaveDialog.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY,
    );
    expect(input.dialog.showSaveDialog).toHaveBeenCalledWith(window, {
      defaultPath: 'agent-collab-reading-data.json',
      filters: [{ name: '阅读数据备份', extensions: ['json'] }],
    });
    const temporary = path.join('/tmp/backups', '.reading.json.temporary-1.tmp');
    expect(input.fileSystem.open).toHaveBeenCalledWith(temporary, 'wx');
    expect(input.fileHandle.writeFile).toHaveBeenCalledWith('{}\n', { encoding: 'utf8' });
    expect(input.fileHandle.sync).toHaveBeenCalledOnce();
    expect(input.fileHandle.close).toHaveBeenCalledOnce();
    expect(input.fileSystem.rename).toHaveBeenCalledWith(temporary, target);
  });

  test('does not create a temp file on cancellation and exposes create, write, sync, rename and cleanup failures', async () => {
    const canceled = dependencies();
    canceled.localService.request.mockResolvedValue(
      jsonResponse({ success: true, data: { document: '{}\n', suggestedFileName: 'reading.json' } }),
    );
    canceled.dialog.showSaveDialog.mockResolvedValue({ canceled: true });
    await expect(createReadingDataFileCoordinator(canceled).exportToFile(window)).resolves.toEqual({
      status: 'canceled',
    });
    expect(canceled.fileSystem.open).not.toHaveBeenCalled();

    const createFailure = dependencies();
    createFailure.localService.request.mockResolvedValue(
      jsonResponse({ success: true, data: { document: '{}\n', suggestedFileName: 'reading.json' } }),
    );
    createFailure.dialog.showSaveDialog.mockResolvedValue({
      canceled: false,
      filePath: '/private/reading.json',
    });
    createFailure.fileSystem.open.mockRejectedValue(
      Object.assign(new Error("EEXIST: file already exists '/private/.reading.json.temporary-1.tmp'"), {
        code: 'EEXIST',
      }),
    );
    await expect(createReadingDataFileCoordinator(createFailure).exportToFile(window)).rejects.toMatchObject({
      code: 'READING_DATA_FILE_WRITE_FAILED',
      message: expect.stringContaining('file already exists'),
    });
    expect(createFailure.fileSystem.rename).not.toHaveBeenCalled();
    expect(createFailure.fileSystem.unlink).not.toHaveBeenCalled();

    const writeFailure = dependencies();
    writeFailure.localService.request.mockResolvedValue(
      jsonResponse({ success: true, data: { document: '{}\n', suggestedFileName: 'reading.json' } }),
    );
    writeFailure.dialog.showSaveDialog.mockResolvedValue({ canceled: false, filePath: '/private/reading.json' });
    writeFailure.fileHandle.writeFile.mockRejectedValue(new Error('disk full'));
    await expect(createReadingDataFileCoordinator(writeFailure).exportToFile(window)).rejects.toMatchObject({
      code: 'READING_DATA_FILE_WRITE_FAILED',
      message: expect.stringContaining('disk full'),
    });
    expect(writeFailure.fileHandle.close).toHaveBeenCalledOnce();
    expect(writeFailure.fileSystem.unlink).toHaveBeenCalledWith('/private/.reading.json.temporary-1.tmp');
    expect(writeFailure.fileSystem.unlink).not.toHaveBeenCalledWith('/private/reading.json');

    const syncFailure = dependencies();
    syncFailure.localService.request.mockResolvedValue(
      jsonResponse({ success: true, data: { document: '{}\n', suggestedFileName: 'reading.json' } }),
    );
    syncFailure.dialog.showSaveDialog.mockResolvedValue({ canceled: false, filePath: '/private/reading.json' });
    syncFailure.fileHandle.sync.mockRejectedValue(new Error('sync failed'));
    await expect(createReadingDataFileCoordinator(syncFailure).exportToFile(window)).rejects.toMatchObject({
      code: 'READING_DATA_FILE_WRITE_FAILED',
      message: expect.stringContaining('sync failed'),
    });
    expect(syncFailure.fileSystem.rename).not.toHaveBeenCalled();
    expect(syncFailure.fileHandle.close).toHaveBeenCalledOnce();
    expect(syncFailure.fileSystem.unlink).toHaveBeenCalledWith('/private/.reading.json.temporary-1.tmp');

    const failed = dependencies();
    failed.localService.request.mockResolvedValue(
      jsonResponse({ success: true, data: { document: '{}\n', suggestedFileName: 'reading.json' } }),
    );
    failed.dialog.showSaveDialog.mockResolvedValue({ canceled: false, filePath: '/private/reading.json' });
    failed.fileSystem.rename.mockRejectedValue(new Error("rename denied '/private/reading.json'"));
    failed.fileSystem.unlink.mockRejectedValue(new Error("cleanup denied '/private/.reading.json.temporary-1.tmp'"));
    const error = await createReadingDataFileCoordinator(failed)
      .exportToFile(window)
      .catch((reason) => reason);
    expect(error).toMatchObject({
      code: 'READING_DATA_FILE_WRITE_FAILED',
      message: expect.stringMatching(/rename denied.*cleanup denied/),
    });
    expect(String(error)).not.toContain('/private/');
  });
});
