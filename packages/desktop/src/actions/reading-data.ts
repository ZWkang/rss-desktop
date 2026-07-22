import {
  readingDataCancelImportResultSchema,
  readingDataExportFileResultSchema,
  readingDataRestoreActionResultSchema,
  readingDataSelectImportResultSchema,
  type ReadingDataCancelImportResult,
  type ReadingDataExportFileResult,
  type ReadingDataPreview,
  type ReadingDataSelectImportResult,
} from '@agent-collab/contracts';

import { ipc } from '@/ipc/manager';

export class ReadingDataActionError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly requestId: string,
  ) {
    super(message);
    this.name = 'ReadingDataActionError';
  }
}

export async function selectReadingDataImportFile(): Promise<ReadingDataSelectImportResult> {
  return readingDataSelectImportResultSchema.parse(await ipc.client.readingData.selectImportFile());
}

export async function confirmReadingDataImport(sessionId: string): Promise<ReadingDataPreview> {
  const result = readingDataRestoreActionResultSchema.parse(await ipc.client.readingData.confirmImport({ sessionId }));
  if (result.success) return result.data;
  throw new ReadingDataActionError(result.error.code, result.error.message, result.error.requestId);
}

export async function cancelReadingDataImport(sessionId: string): Promise<ReadingDataCancelImportResult> {
  return readingDataCancelImportResultSchema.parse(await ipc.client.readingData.cancelImport({ sessionId }));
}

export async function exportReadingDataToFile(): Promise<ReadingDataExportFileResult> {
  return readingDataExportFileResultSchema.parse(await ipc.client.readingData.exportToFile());
}
