import { Buffer } from 'node:buffer';
import path from 'node:path';

import type { BrowserWindow } from 'electron';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { createOpmlFileCoordinator, OPML_MAX_DOCUMENT_BYTES, OpmlFileCoordinatorError } from '@/opml/file-coordinator';

const PREVIEW = {
  summary: {
    folderCount: 1,
    subscriptionCount: 2,
    candidateCount: 1,
    duplicateCount: 1,
    invalidCount: 0,
  },
  folderPaths: [['Tech']],
  items: [
    {
      index: 0,
      title: 'Candidate',
      xmlUrl: 'https://example.com/candidate.xml',
      siteUrl: 'https://example.com/',
      folderPath: ['Tech'],
      status: 'candidate' as const,
      existingFeedId: null,
      error: null,
    },
    {
      index: 1,
      title: 'Duplicate',
      xmlUrl: 'https://example.com/duplicate.xml',
      siteUrl: null,
      folderPath: [],
      status: 'duplicate' as const,
      existingFeedId: 'feed-existing',
      error: null,
    },
  ],
};

const IMPORT_RESULT = {
  summary: { createdCount: 1, duplicateCount: 1, failedCount: 0 },
  folderPaths: [['Tech']],
  items: [
    {
      index: 0,
      normalizedUrl: 'https://example.com/candidate.xml',
      folderPath: ['Tech'],
      status: 'created' as const,
      feedId: 'feed-created',
      error: null,
    },
    {
      index: 1,
      normalizedUrl: 'https://example.com/duplicate.xml',
      folderPath: [],
      status: 'duplicate' as const,
      feedId: 'feed-existing',
      error: null,
    },
  ],
};

const window = {} as BrowserWindow;

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
}

function createDependencies() {
  const fileHandle = { close: vi.fn(), sync: vi.fn(), writeFile: vi.fn() };
  return {
    dialog: {
      showOpenDialog: vi.fn(),
      showSaveDialog: vi.fn(),
    },
    fileHandle,
    fileSystem: {
      open: vi.fn().mockResolvedValue(fileHandle),
      readFile: vi.fn(),
      rename: vi.fn(),
      unlink: vi.fn(),
    },
    localService: { request: vi.fn() },
    randomId: vi.fn(() => 'session-1'),
    randomSuffix: vi.fn(() => 'temporary-1'),
  };
}

describe('OPML file coordinator', () => {
  beforeEach(() => vi.clearAllMocks());

  test('opens one OPML file, previews its bounded UTF-8 document, and never exposes its path or source text', async () => {
    const dependencies = createDependencies();
    dependencies.dialog.showOpenDialog.mockResolvedValue({
      canceled: false,
      filePaths: ['/private/input/subscriptions.opml'],
    });
    dependencies.fileSystem.readFile.mockResolvedValue(Buffer.from('<opml version="2.0"><body /></opml>', 'utf8'));
    dependencies.localService.request.mockResolvedValue(jsonResponse({ success: true, data: PREVIEW }));
    const coordinator = createOpmlFileCoordinator(dependencies);

    const result = await coordinator.selectImportFile(window);
    expect(result).toEqual({
      status: 'selected',
      session: { sessionId: 'session-1', fileName: 'subscriptions.opml', preview: PREVIEW },
    });

    expect(dependencies.dialog.showOpenDialog).toHaveBeenCalledWith(window, {
      properties: ['openFile'],
      filters: [{ name: 'OPML', extensions: ['opml', 'xml'] }],
    });
    expect(dependencies.localService.request).toHaveBeenCalledWith('/api/opml/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ document: '<opml version="2.0"><body /></opml>' }),
    });
    expect(JSON.stringify(result)).not.toContain('/private/input');
    expect(JSON.stringify(result)).not.toContain('<opml');
  });

  test('returns canceled without reading a file or requesting preview', async () => {
    const dependencies = createDependencies();
    dependencies.dialog.showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] });
    const coordinator = createOpmlFileCoordinator(dependencies);

    await expect(coordinator.selectImportFile(window)).resolves.toEqual({ status: 'canceled' });
    expect(dependencies.fileSystem.readFile).not.toHaveBeenCalled();
    expect(dependencies.localService.request).not.toHaveBeenCalled();
  });

  test('rejects an oversized file before decoding or previewing it', async () => {
    const dependencies = createDependencies();
    dependencies.dialog.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ['/tmp/large.opml'] });
    dependencies.fileSystem.readFile.mockResolvedValue(Buffer.alloc(OPML_MAX_DOCUMENT_BYTES + 1, 0x61));
    const coordinator = createOpmlFileCoordinator(dependencies);

    const error = await coordinator.selectImportFile(window).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(OpmlFileCoordinatorError);
    expect(error).toMatchObject({ code: 'OPML_DOCUMENT_TOO_LARGE' });
    expect(dependencies.localService.request).not.toHaveBeenCalled();
  });

  test('rejects invalid UTF-8 and explicit file read failures', async () => {
    const invalidUtf8 = createDependencies();
    invalidUtf8.dialog.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ['/tmp/invalid.opml'] });
    invalidUtf8.fileSystem.readFile.mockResolvedValue(Buffer.from([0xc3, 0x28]));
    const invalidCoordinator = createOpmlFileCoordinator(invalidUtf8);

    await expect(invalidCoordinator.selectImportFile(window)).rejects.toMatchObject({ code: 'OPML_FILE_READ_FAILED' });
    expect(invalidUtf8.localService.request).not.toHaveBeenCalled();

    const unreadable = createDependencies();
    const unreadablePath = '/private/input/unreadable.opml';
    unreadable.dialog.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: [unreadablePath] });
    unreadable.fileSystem.readFile.mockRejectedValue(new Error(`EACCES: permission denied, open '${unreadablePath}'`));
    const unreadableCoordinator = createOpmlFileCoordinator(unreadable);

    const readError = await unreadableCoordinator.selectImportFile(window).catch((reason: unknown) => reason);
    expect(readError).toMatchObject({
      code: 'OPML_FILE_READ_FAILED',
      message: expect.stringContaining('permission denied'),
    });
    expect(String(readError)).not.toContain('/private/input');
  });

  test('replaces the pending session, rejects stale ids, retains failed imports, and clears a successful import', async () => {
    const dependencies = createDependencies();
    dependencies.dialog.showOpenDialog
      .mockResolvedValueOnce({ canceled: false, filePaths: ['/tmp/first.opml'] })
      .mockResolvedValueOnce({ canceled: false, filePaths: ['/tmp/second.opml'] });
    dependencies.fileSystem.readFile
      .mockResolvedValueOnce(Buffer.from('<opml><body>first</body></opml>'))
      .mockResolvedValueOnce(Buffer.from('<opml><body>second</body></opml>'));
    dependencies.randomId.mockReturnValueOnce('session-1').mockReturnValueOnce('session-2');
    dependencies.localService.request
      .mockResolvedValueOnce(jsonResponse({ success: true, data: PREVIEW }))
      .mockResolvedValueOnce(jsonResponse({ success: true, data: PREVIEW }))
      .mockResolvedValueOnce(
        jsonResponse({
          success: false,
          error: { code: 'OPML_INVALID_DOCUMENT', message: 'temporary failure', requestId: 'request-failed' },
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ success: true, data: IMPORT_RESULT }));
    const coordinator = createOpmlFileCoordinator(dependencies);

    await coordinator.selectImportFile(window);
    await coordinator.selectImportFile(window);
    await expect(coordinator.confirmImport('session-1')).rejects.toMatchObject({
      code: 'OPML_IMPORT_SESSION_NOT_FOUND',
    });

    await expect(coordinator.confirmImport('session-2')).resolves.toMatchObject({
      success: false,
      error: { requestId: 'request-failed' },
    });
    await expect(coordinator.confirmImport('session-2')).resolves.toEqual({ success: true, data: IMPORT_RESULT });
    await expect(coordinator.confirmImport('session-2')).rejects.toMatchObject({
      code: 'OPML_IMPORT_SESSION_NOT_FOUND',
    });

    expect(dependencies.localService.request).toHaveBeenLastCalledWith('/api/opml/import', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ document: '<opml><body>second</body></opml>' }),
    });
  });

  test('cancels only the matching pending session', async () => {
    const dependencies = createDependencies();
    dependencies.dialog.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ['/tmp/input.opml'] });
    dependencies.fileSystem.readFile.mockResolvedValue(Buffer.from('<opml><body /></opml>'));
    dependencies.localService.request.mockResolvedValue(jsonResponse({ success: true, data: PREVIEW }));
    const coordinator = createOpmlFileCoordinator(dependencies);
    await coordinator.selectImportFile(window);

    await expect(coordinator.cancelImport('stale-session')).rejects.toMatchObject({
      code: 'OPML_IMPORT_SESSION_NOT_FOUND',
    });
    await expect(coordinator.cancelImport('session-1')).resolves.toEqual({ status: 'canceled' });
    await expect(coordinator.cancelImport('session-1')).rejects.toMatchObject({
      code: 'OPML_IMPORT_SESSION_NOT_FOUND',
    });
  });

  test('does not let an older successful confirmation clear a newer pending session', async () => {
    const dependencies = createDependencies();
    dependencies.dialog.showOpenDialog
      .mockResolvedValueOnce({ canceled: false, filePaths: ['/tmp/first.opml'] })
      .mockResolvedValueOnce({ canceled: false, filePaths: ['/tmp/second.opml'] });
    dependencies.fileSystem.readFile
      .mockResolvedValueOnce(Buffer.from('<opml><body>first</body></opml>'))
      .mockResolvedValueOnce(Buffer.from('<opml><body>second</body></opml>'));
    dependencies.randomId.mockReturnValueOnce('session-1').mockReturnValueOnce('session-2');
    let resolveFirstImport!: (response: Response) => void;
    dependencies.localService.request.mockImplementation((requestPath: string) => {
      if (requestPath === '/api/opml/import') {
        return new Promise<Response>((resolve) => {
          resolveFirstImport = resolve;
        });
      }
      return Promise.resolve(jsonResponse({ success: true, data: PREVIEW }));
    });
    const coordinator = createOpmlFileCoordinator(dependencies);

    await coordinator.selectImportFile(window);
    const firstConfirmation = coordinator.confirmImport('session-1');
    await vi.waitFor(() => expect(resolveFirstImport).toBeTypeOf('function'));
    await coordinator.selectImportFile(window);
    resolveFirstImport(jsonResponse({ success: true, data: IMPORT_RESULT }));
    await expect(firstConfirmation).resolves.toEqual({ success: true, data: IMPORT_RESULT });
    await expect(coordinator.cancelImport('session-2')).resolves.toEqual({ status: 'canceled' });
  });

  test('coalesces concurrent confirmations for one session into the same import promise', async () => {
    const dependencies = createDependencies();
    dependencies.dialog.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ['/tmp/input.opml'] });
    dependencies.fileSystem.readFile.mockResolvedValue(Buffer.from('<opml><body /></opml>'));
    let resolveImport!: (response: Response) => void;
    dependencies.localService.request.mockImplementation((requestPath: string) => {
      if (requestPath === '/api/opml/import') {
        return new Promise<Response>((resolve) => {
          resolveImport = resolve;
        });
      }
      return Promise.resolve(jsonResponse({ success: true, data: PREVIEW }));
    });
    const coordinator = createOpmlFileCoordinator(dependencies);

    await coordinator.selectImportFile(window);
    const first = coordinator.confirmImport('session-1');
    const second = coordinator.confirmImport('session-1');

    expect(second).toBe(first);
    await vi.waitFor(() => expect(resolveImport).toBeTypeOf('function'));
    expect(
      dependencies.localService.request.mock.calls.filter(([requestPath]) => requestPath === '/api/opml/import'),
    ).toHaveLength(1);

    resolveImport(jsonResponse({ success: true, data: IMPORT_RESULT }));
    await expect(Promise.all([first, second])).resolves.toEqual([
      { success: true, data: IMPORT_RESULT },
      { success: true, data: IMPORT_RESULT },
    ]);
    await expect(coordinator.confirmImport('session-1')).rejects.toMatchObject({
      code: 'OPML_IMPORT_SESSION_NOT_FOUND',
    });
  });

  test('exports before opening the save dialog and atomically replaces only the chosen file', async () => {
    const dependencies = createDependencies();
    const targetPath = '/tmp/export/subscriptions.opml';
    dependencies.localService.request.mockResolvedValue(
      jsonResponse({
        success: true,
        data: { document: '<opml version="2.0"><body /></opml>\n', suggestedFileName: '../subscriptions.opml' },
      }),
    );
    dependencies.dialog.showSaveDialog.mockResolvedValue({ canceled: false, filePath: targetPath });
    const coordinator = createOpmlFileCoordinator(dependencies);

    await expect(coordinator.exportToFile(window)).resolves.toEqual({
      status: 'saved',
      fileName: 'subscriptions.opml',
    });

    expect(dependencies.localService.request.mock.invocationCallOrder[0]).toBeLessThan(
      dependencies.dialog.showSaveDialog.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY,
    );
    expect(dependencies.dialog.showSaveDialog).toHaveBeenCalledWith(window, {
      defaultPath: 'subscriptions.opml',
      filters: [{ name: 'OPML', extensions: ['opml'] }],
    });
    const temporaryPath = path.join('/tmp/export', '.subscriptions.opml.temporary-1.tmp');
    expect(dependencies.fileSystem.open).toHaveBeenCalledWith(temporaryPath, 'wx');
    expect(dependencies.fileHandle.writeFile).toHaveBeenCalledWith('<opml version="2.0"><body /></opml>\n', {
      encoding: 'utf8',
    });
    expect(dependencies.fileHandle.sync).toHaveBeenCalledOnce();
    expect(dependencies.fileHandle.close).toHaveBeenCalledOnce();
    expect(dependencies.fileSystem.rename).toHaveBeenCalledWith(temporaryPath, targetPath);
    expect(dependencies.fileSystem.unlink).not.toHaveBeenCalled();
  });

  test('does not open a save dialog when the server rejects an oversized export', async () => {
    const dependencies = createDependencies();
    dependencies.localService.request.mockResolvedValue(
      jsonResponse({
        success: false,
        error: {
          code: 'OPML_EXPORT_TOO_LARGE',
          message: 'Export exceeds the shared import limit',
          requestId: 'large-export-request',
        },
      }),
    );
    const coordinator = createOpmlFileCoordinator(dependencies);

    await expect(coordinator.exportToFile(window)).rejects.toMatchObject({
      code: 'OPML_EXPORT_TOO_LARGE',
      requestId: 'large-export-request',
    });
    expect(dependencies.dialog.showSaveDialog).not.toHaveBeenCalled();
    expect(dependencies.fileSystem.open).not.toHaveBeenCalled();
  });

  test('does not open a save dialog for an oversized malformed success payload', async () => {
    const dependencies = createDependencies();
    dependencies.localService.request.mockResolvedValue(
      jsonResponse({
        success: true,
        data: {
          document: 'x'.repeat(OPML_MAX_DOCUMENT_BYTES + 1),
          suggestedFileName: 'subscriptions.opml',
        },
      }),
    );
    const coordinator = createOpmlFileCoordinator(dependencies);

    await expect(coordinator.exportToFile(window)).rejects.toThrow();
    expect(dependencies.dialog.showSaveDialog).not.toHaveBeenCalled();
    expect(dependencies.fileSystem.open).not.toHaveBeenCalled();
  });

  test('does not write on save cancellation and exposes write, rename, and cleanup failures', async () => {
    const canceled = createDependencies();
    canceled.localService.request.mockResolvedValue(
      jsonResponse({ success: true, data: { document: '<opml><body /></opml>', suggestedFileName: 'feeds.opml' } }),
    );
    canceled.dialog.showSaveDialog.mockResolvedValue({ canceled: true });
    const canceledCoordinator = createOpmlFileCoordinator(canceled);
    await expect(canceledCoordinator.exportToFile(window)).resolves.toEqual({ status: 'canceled' });
    expect(canceled.fileSystem.open).not.toHaveBeenCalled();

    const writeFailure = createDependencies();
    writeFailure.localService.request.mockResolvedValue(
      jsonResponse({ success: true, data: { document: '<opml><body /></opml>', suggestedFileName: 'feeds.opml' } }),
    );
    writeFailure.dialog.showSaveDialog.mockResolvedValue({ canceled: false, filePath: '/tmp/feeds.opml' });
    writeFailure.fileHandle.writeFile.mockRejectedValue(new Error("ENOSPC: disk full, open '/tmp/feeds.opml'"));
    writeFailure.fileSystem.unlink.mockRejectedValue(Object.assign(new Error('missing'), { code: 'ENOENT' }));
    const writeError = await createOpmlFileCoordinator(writeFailure)
      .exportToFile(window)
      .catch((reason) => reason);
    expect(writeError).toMatchObject({ code: 'OPML_FILE_WRITE_FAILED', message: expect.stringContaining('disk full') });
    expect(String(writeError)).not.toContain('/tmp/');
    expect(writeFailure.fileSystem.unlink).toHaveBeenCalledWith('/tmp/.feeds.opml.temporary-1.tmp');
    expect(writeFailure.fileSystem.unlink).not.toHaveBeenCalledWith('/tmp/feeds.opml');

    const cleanupFailure = createDependencies();
    cleanupFailure.localService.request.mockResolvedValue(
      jsonResponse({ success: true, data: { document: '<opml><body /></opml>', suggestedFileName: 'feeds.opml' } }),
    );
    cleanupFailure.dialog.showSaveDialog.mockResolvedValue({ canceled: false, filePath: '/tmp/feeds.opml' });
    cleanupFailure.fileSystem.rename.mockRejectedValue(new Error('rename denied'));
    cleanupFailure.fileSystem.unlink.mockRejectedValue(new Error('cleanup denied'));
    await expect(createOpmlFileCoordinator(cleanupFailure).exportToFile(window)).rejects.toMatchObject({
      code: 'OPML_FILE_WRITE_FAILED',
      message: expect.stringMatching(/rename denied.*cleanup denied/),
    });
  });
});
