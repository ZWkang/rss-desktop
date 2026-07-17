import { randomUUID } from 'node:crypto';
import path from 'node:path';

import {
  OPML_MAX_DOCUMENT_BYTES,
  folderListActionResultSchema,
  opmlExportActionResultSchema,
  opmlImportActionResultSchema,
  opmlPreviewActionResultSchema,
  type FolderListActionResult,
  type OpmlCancelImportResult,
  type OpmlExportFileResult,
  type OpmlImportActionResult,
  type OpmlSelectImportResult,
} from '@agent-collab/contracts';
import type {
  BrowserWindow,
  OpenDialogOptions,
  OpenDialogReturnValue,
  SaveDialogOptions,
  SaveDialogReturnValue,
} from 'electron';

import type { LocalServiceManager } from '@/local-service/manager';

export { OPML_MAX_DOCUMENT_BYTES };

type NativeDialog = {
  showOpenDialog: (window: BrowserWindow, options: OpenDialogOptions) => Promise<OpenDialogReturnValue>;
  showSaveDialog: (window: BrowserWindow, options: SaveDialogOptions) => Promise<SaveDialogReturnValue>;
};

type FileSystem = {
  readFile: (filePath: string) => Promise<Buffer>;
  rename: (oldPath: string, newPath: string) => Promise<void>;
  unlink: (filePath: string) => Promise<void>;
  writeFile: (filePath: string, data: string, options: { encoding: 'utf8'; flag: 'wx' }) => Promise<void>;
};

type PendingOpmlImport = {
  document: string;
  fileName: string;
  id: string;
};

export type CreateOpmlFileCoordinatorOptions = {
  dialog: NativeDialog;
  fileSystem: FileSystem;
  localService: Pick<LocalServiceManager, 'request'>;
  randomId?: () => string;
  randomSuffix?: () => string;
};

export type OpmlFileCoordinator = {
  cancelImport: (sessionId: string) => Promise<OpmlCancelImportResult>;
  confirmImport: (sessionId: string) => Promise<OpmlImportActionResult>;
  exportToFile: (window: BrowserWindow) => Promise<OpmlExportFileResult>;
  listFolders: () => Promise<FolderListActionResult>;
  selectImportFile: (window: BrowserWindow) => Promise<OpmlSelectImportResult>;
};

export class OpmlFileCoordinatorError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly requestId?: string,
  ) {
    super(`${code}: ${message}${requestId === undefined ? '' : ` (request ${requestId})`}`);
    this.name = 'OpmlFileCoordinatorError';
  }
}

export function createOpmlFileCoordinator(options: CreateOpmlFileCoordinatorOptions): OpmlFileCoordinator {
  const randomId = options.randomId ?? randomUUID;
  const randomSuffix = options.randomSuffix ?? randomUUID;
  let pendingImport: PendingOpmlImport | undefined;
  let activeImport: { sessionId: string; promise: Promise<OpmlImportActionResult> } | undefined;

  const requirePendingImport = (sessionId: string): PendingOpmlImport => {
    if (pendingImport?.id !== sessionId) {
      throw new OpmlFileCoordinatorError('OPML_IMPORT_SESSION_NOT_FOUND', '待确认的 OPML 导入会话不存在或已被替换。');
    }
    return pendingImport;
  };

  return {
    selectImportFile: async (window): Promise<OpmlSelectImportResult> => {
      const selection = await options.dialog.showOpenDialog(window, {
        properties: ['openFile'],
        filters: [{ name: 'OPML', extensions: ['opml', 'xml'] }],
      });
      if (selection.canceled) return { status: 'canceled' };

      const filePath = selection.filePaths[0];
      pendingImport = undefined;
      if (filePath === undefined) {
        throw new OpmlFileCoordinatorError('OPML_FILE_READ_FAILED', '文件选择器没有返回所选 OPML 文件。');
      }

      const document = await readBoundedUtf8Document(options.fileSystem, filePath);
      const previewResult = opmlPreviewActionResultSchema.parse(
        await requestJson(options.localService, '/api/opml/preview', documentRequest(document)),
      );
      if (!previewResult.success) throw fromApiError(previewResult.error);

      const session: PendingOpmlImport = {
        id: randomId(),
        fileName: path.basename(filePath),
        document,
      };
      pendingImport = session;
      return {
        status: 'selected',
        session: {
          sessionId: session.id,
          fileName: session.fileName,
          preview: previewResult.data,
        },
      };
    },
    confirmImport: (sessionId): Promise<OpmlImportActionResult> => {
      let session: PendingOpmlImport;
      try {
        session = requirePendingImport(sessionId);
      } catch (error) {
        return Promise.reject(error);
      }
      if (activeImport?.sessionId === session.id) return activeImport.promise;

      let promise: Promise<OpmlImportActionResult>;
      promise = (async () => {
        const result = opmlImportActionResultSchema.parse(
          await requestJson(options.localService, '/api/opml/import', documentRequest(session.document)),
        );
        if (result.success && pendingImport?.id === session.id) pendingImport = undefined;
        return result;
      })().finally(() => {
        if (activeImport?.promise === promise) activeImport = undefined;
      });
      activeImport = { sessionId: session.id, promise };
      return promise;
    },
    cancelImport: async (sessionId): Promise<OpmlCancelImportResult> => {
      requirePendingImport(sessionId);
      pendingImport = undefined;
      return { status: 'canceled' };
    },
    exportToFile: async (window): Promise<OpmlExportFileResult> => {
      const exportResult = opmlExportActionResultSchema.parse(
        await requestJson(options.localService, '/api/opml/export'),
      );
      if (!exportResult.success) throw fromApiError(exportResult.error);

      const suggestedFileName = path.basename(exportResult.data.suggestedFileName);
      const selection = await options.dialog.showSaveDialog(window, {
        defaultPath: suggestedFileName,
        filters: [{ name: 'OPML', extensions: ['opml'] }],
      });
      if (selection.canceled) return { status: 'canceled' };
      if (selection.filePath === undefined) {
        throw new OpmlFileCoordinatorError('OPML_FILE_WRITE_FAILED', '文件选择器没有返回 OPML 保存位置。');
      }

      await writeDocumentAtomically(options.fileSystem, selection.filePath, exportResult.data.document, randomSuffix());
      return { status: 'saved', fileName: path.basename(selection.filePath) };
    },
    listFolders: async (): Promise<FolderListActionResult> =>
      folderListActionResultSchema.parse(await requestJson(options.localService, '/api/folders')),
  };
}

async function readBoundedUtf8Document(fileSystem: FileSystem, filePath: string): Promise<string> {
  let contents: Buffer;
  try {
    contents = await fileSystem.readFile(filePath);
  } catch (error) {
    throw new OpmlFileCoordinatorError(
      'OPML_FILE_READ_FAILED',
      `读取 OPML 文件失败：${safeFileErrorMessage(error, [filePath])}`,
    );
  }

  if (contents.byteLength > OPML_MAX_DOCUMENT_BYTES) {
    throw new OpmlFileCoordinatorError(
      'OPML_DOCUMENT_TOO_LARGE',
      `OPML 文件超过 ${OPML_MAX_DOCUMENT_BYTES} 字节上限。`,
    );
  }

  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(contents);
  } catch (error) {
    throw new OpmlFileCoordinatorError('OPML_FILE_READ_FAILED', `OPML 文件不是有效的 UTF-8：${errorMessage(error)}`);
  }
}

async function writeDocumentAtomically(
  fileSystem: FileSystem,
  filePath: string,
  document: string,
  temporarySuffix: string,
): Promise<void> {
  const temporaryPath = path.join(path.dirname(filePath), `.${path.basename(filePath)}.${temporarySuffix}.tmp`);
  try {
    await fileSystem.writeFile(temporaryPath, document, { encoding: 'utf8', flag: 'wx' });
    await fileSystem.rename(temporaryPath, filePath);
  } catch (error) {
    let cleanupFailure: unknown;
    try {
      await fileSystem.unlink(temporaryPath);
    } catch (cleanupError) {
      if (!isMissingFileError(cleanupError)) cleanupFailure = cleanupError;
    }

    const sensitivePaths = [temporaryPath, filePath];
    const cleanupMessage =
      cleanupFailure === undefined ? '' : `；清理临时文件失败：${safeFileErrorMessage(cleanupFailure, sensitivePaths)}`;
    throw new OpmlFileCoordinatorError(
      'OPML_FILE_WRITE_FAILED',
      `保存 OPML 文件失败：${safeFileErrorMessage(error, sensitivePaths)}${cleanupMessage}`,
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
  const response = await localService.request(requestPath, init);
  return response.json();
}

function fromApiError(error: { code: string; message: string; requestId: string }): OpmlFileCoordinatorError {
  return new OpmlFileCoordinatorError(error.code, error.message, error.requestId);
}

function isMissingFileError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function safeFileErrorMessage(error: unknown, sensitivePaths: readonly string[]): string {
  let message = errorMessage(error);
  for (const sensitivePath of [...new Set(sensitivePaths)].sort((a, b) => b.length - a.length)) {
    message = message.replaceAll(sensitivePath, path.basename(sensitivePath));
  }
  return message;
}
