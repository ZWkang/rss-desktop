import {
  folderListActionResultSchema,
  opmlCancelImportResultSchema,
  opmlExportFileResultSchema,
  opmlImportActionResultSchema,
  opmlSelectImportResultSchema,
  type Folder,
  type OpmlCancelImportResult,
  type OpmlExportFileResult,
  type OpmlImportResult,
  type OpmlSelectImportResult,
} from '@agent-collab/contracts';

import { ipc } from '@/ipc/manager';

export class OpmlActionError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly requestId: string,
  ) {
    super(message);
    this.name = 'OpmlActionError';
  }
}

export async function selectOpmlImportFile(): Promise<OpmlSelectImportResult> {
  return opmlSelectImportResultSchema.parse(await ipc.client.opml.selectImportFile());
}

export async function confirmOpmlImport(sessionId: string): Promise<OpmlImportResult> {
  const result = opmlImportActionResultSchema.parse(await ipc.client.opml.confirmImport({ sessionId }));
  return unwrap(result);
}

export async function cancelOpmlImport(sessionId: string): Promise<OpmlCancelImportResult> {
  return opmlCancelImportResultSchema.parse(await ipc.client.opml.cancelImport({ sessionId }));
}

export async function exportOpmlToFile(): Promise<OpmlExportFileResult> {
  return opmlExportFileResultSchema.parse(await ipc.client.opml.exportToFile());
}

export async function listFolders(): Promise<Folder[]> {
  const result = folderListActionResultSchema.parse(await ipc.client.opml.listFolders());
  return unwrap(result).folders;
}

function unwrap<T>(result: { success: true; data: T } | { success: false; error: ErrorPayload }): T {
  if (result.success) return result.data;
  throw new OpmlActionError(result.error.code, result.error.message, result.error.requestId);
}

type ErrorPayload = {
  code: string;
  message: string;
  requestId: string;
};
