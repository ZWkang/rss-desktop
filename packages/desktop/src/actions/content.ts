import {
  entryContentDetailActionResultSchema,
  entryContentExtractionActionResultSchema,
  type ApiErrorResponse,
  type EntryContentDetail,
  type EntryContentExtractionStatus,
} from '@agent-collab/contracts';

import { ipc } from '@/ipc/manager';

export class ContentActionError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly requestId: string,
  ) {
    super(message);
    this.name = 'ContentActionError';
  }
}

export async function getEntryContent(entryId: string): Promise<EntryContentDetail> {
  const detail = unwrap(
    entryContentDetailActionResultSchema.parse(await ipc.client.content.getEntryContent({ entryId })),
  );
  assertEntryIdentity(detail, entryId);
  return detail;
}

export async function extractEntryContent(
  entryId: string,
): Promise<{ status: EntryContentExtractionStatus; detail: EntryContentDetail }> {
  const result = unwrap(
    entryContentExtractionActionResultSchema.parse(await ipc.client.content.extractEntryContent({ entryId })),
  );
  assertEntryIdentity(result.detail, entryId);
  return result;
}

function assertEntryIdentity(detail: EntryContentDetail, expectedEntryId: string): void {
  if (detail.entryId !== expectedEntryId) {
    throw new Error(`Content response entry id mismatch: expected ${expectedEntryId}, received ${detail.entryId}`);
  }
}

function unwrap<T>(result: { success: true; data: T } | { success: false; error: ApiErrorResponse['error'] }): T {
  if (result.success) return result.data;
  throw new ContentActionError(result.error.code, result.error.message, result.error.requestId);
}
