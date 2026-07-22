import { randomUUID } from 'node:crypto';
import path from 'node:path';

import {
  readingDataExportActionResultSchema,
  readingDataExportFileResultSchema,
  readingDataPreviewActionResultSchema,
  readingDataRestoreActionResultSchema,
  readingDataSelectImportResultSchema,
  type ReadingDataCancelImportResult,
  type ReadingDataExportFileResult,
  type ReadingDataSelectImportResult,
} from '@agent-collab/contracts';
import type {
  BrowserWindow,
  OpenDialogOptions,
  OpenDialogReturnValue,
  SaveDialogOptions,
  SaveDialogReturnValue,
} from 'electron';

import { safeFileErrorMessage, writeUtf8FileAtomically, type AtomicWriteFileSystem } from '@/files/atomic-write';
import type { LocalServiceManager } from '@/local-service/manager';

type NativeDialog = {
  showOpenDialog: (window: BrowserWindow, options: OpenDialogOptions) => Promise<OpenDialogReturnValue>;
  showSaveDialog: (window: BrowserWindow, options: SaveDialogOptions) => Promise<SaveDialogReturnValue>;
};
type FileSystem = AtomicWriteFileSystem & { readFile: (filePath: string) => Promise<Buffer> };
type PendingReadingDataImport = { document: string; fileName: string; id: string };

export type CreateReadingDataFileCoordinatorOptions = {
  dialog: NativeDialog;
  fileSystem: FileSystem;
  localService: Pick<LocalServiceManager, 'request'>;
  randomId?: () => string;
  randomSuffix?: () => string;
};

export type ReadingDataFileCoordinator = {
  cancelImport: (sessionId: string) => Promise<ReadingDataCancelImportResult>;
  confirmImport: (sessionId: string) => Promise<ReturnType<typeof readingDataRestoreActionResultSchema.parse>>;
  exportToFile: (window: BrowserWindow) => Promise<ReadingDataExportFileResult>;
  selectImportFile: (window: BrowserWindow) => Promise<ReadingDataSelectImportResult>;
};

export class ReadingDataFileCoordinatorError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly requestId?: string,
  ) {
    super(`${code}: ${message}${requestId === undefined ? '' : ` (request ${requestId})`}`);
    this.name = 'ReadingDataFileCoordinatorError';
  }
}

export function createReadingDataFileCoordinator(
  options: CreateReadingDataFileCoordinatorOptions,
): ReadingDataFileCoordinator {
  const randomId = options.randomId ?? randomUUID;
  const randomSuffix = options.randomSuffix ?? randomUUID;
  let pendingImport: PendingReadingDataImport | undefined;
  let activeImport: { sessionId: string; promise: ReturnType<ReadingDataFileCoordinator['confirmImport']> } | undefined;

  const requirePending = (sessionId: string): PendingReadingDataImport => {
    if (pendingImport?.id !== sessionId) {
      throw new ReadingDataFileCoordinatorError(
        'READING_DATA_IMPORT_SESSION_NOT_FOUND',
        '待确认的阅读数据恢复会话不存在或已被替换。',
      );
    }
    return pendingImport;
  };

  return {
    selectImportFile: async (window) => {
      const selection = await options.dialog.showOpenDialog(window, {
        properties: ['openFile'],
        filters: [{ name: '阅读数据备份', extensions: ['json'] }],
      });
      if (selection.canceled) return { status: 'canceled' };
      pendingImport = undefined;
      const filePath = selection.filePaths[0];
      if (filePath === undefined) {
        throw new ReadingDataFileCoordinatorError('READING_DATA_FILE_READ_FAILED', '文件选择器没有返回所选备份文件。');
      }
      const document = await readUtf8Document(options.fileSystem, filePath);
      const preview = readingDataPreviewActionResultSchema.parse(
        await requestJson(options.localService, '/api/reading-data/preview', documentRequest(document)),
      );
      if (!preview.success) throw fromApiError(preview.error);
      const session = { id: randomId(), fileName: path.basename(filePath), document };
      pendingImport = session;
      return readingDataSelectImportResultSchema.parse({
        status: 'selected',
        session: { sessionId: session.id, fileName: session.fileName, preview: preview.data },
      });
    },
    confirmImport: (sessionId) => {
      let session: PendingReadingDataImport;
      try {
        session = requirePending(sessionId);
      } catch (error) {
        return Promise.reject(error);
      }
      if (activeImport?.sessionId === session.id) return activeImport.promise;
      let promise: ReturnType<ReadingDataFileCoordinator['confirmImport']>;
      promise = (async () => {
        const result = readingDataRestoreActionResultSchema.parse(
          await requestJson(options.localService, '/api/reading-data/restore', documentRequest(session.document)),
        );
        if (result.success && pendingImport?.id === session.id) pendingImport = undefined;
        return result;
      })().finally(() => {
        if (activeImport?.promise === promise) activeImport = undefined;
      });
      activeImport = { sessionId: session.id, promise };
      return promise;
    },
    cancelImport: async (sessionId) => {
      requirePending(sessionId);
      pendingImport = undefined;
      return { status: 'canceled' };
    },
    exportToFile: async (window) => {
      const exported = readingDataExportActionResultSchema.parse(
        await requestJson(options.localService, '/api/reading-data/export'),
      );
      if (!exported.success) throw fromApiError(exported.error);
      const suggestedFileName = path.basename(exported.data.suggestedFileName);
      const selection = await options.dialog.showSaveDialog(window, {
        defaultPath: suggestedFileName,
        filters: [{ name: '阅读数据备份', extensions: ['json'] }],
      });
      if (selection.canceled) return { status: 'canceled' };
      if (selection.filePath === undefined) {
        throw new ReadingDataFileCoordinatorError('READING_DATA_FILE_WRITE_FAILED', '文件选择器没有返回备份保存位置。');
      }
      try {
        await writeUtf8FileAtomically(options.fileSystem, selection.filePath, exported.data.document, randomSuffix());
      } catch (error) {
        throw new ReadingDataFileCoordinatorError(
          'READING_DATA_FILE_WRITE_FAILED',
          `保存阅读数据备份失败：${errorMessage(error)}`,
        );
      }
      return readingDataExportFileResultSchema.parse({
        status: 'saved',
        fileName: path.basename(selection.filePath),
      });
    },
  };
}

async function readUtf8Document(fileSystem: FileSystem, filePath: string): Promise<string> {
  let contents: Buffer;
  try {
    contents = await fileSystem.readFile(filePath);
  } catch (error) {
    throw new ReadingDataFileCoordinatorError(
      'READING_DATA_FILE_READ_FAILED',
      `读取阅读数据备份失败：${safeFileErrorMessage(error, [filePath])}`,
    );
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(contents);
  } catch (error) {
    throw new ReadingDataFileCoordinatorError(
      'READING_DATA_FILE_READ_FAILED',
      `阅读数据备份不是有效的 UTF-8：${errorMessage(error)}`,
    );
  }
}

function documentRequest(document: string): RequestInit {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ document }),
  };
}

async function requestJson(
  localService: Pick<LocalServiceManager, 'request'>,
  requestPath: string,
  init?: RequestInit,
): Promise<unknown> {
  return (await localService.request(requestPath, init)).json();
}

function fromApiError(error: { code: string; message: string; requestId: string }): ReadingDataFileCoordinatorError {
  return new ReadingDataFileCoordinatorError(error.code, error.message, error.requestId);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
