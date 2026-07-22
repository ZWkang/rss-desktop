import {
  readingBatchCommandActionResultSchema,
  readingCountsActionResultSchema,
  readingEntriesActionResultSchema,
  readingEntryCommandActionResultSchema,
  readingScopeCommandActionResultSchema,
  readingScopeCommandPreviewActionResultSchema,
  readingScopeUnreadCountActionResultSchema,
  type ReadingCounts,
  type ReadingBatchCommandRequest,
  type ReadingBatchCommandResponse,
  type ReadingEntriesQuery,
  type ReadingEntriesResponse,
  type ReadingEntryCommand,
  type ReadingEntryCommandResponse,
  type ReadingScopeCommandScope,
  type ReadingScopeCommandRequest,
  type ReadingScopeCommandResponse,
} from '@agent-collab/contracts';

import { ipc } from '@/ipc/manager';

export class ReadingActionError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly requestId: string,
  ) {
    super(message);
    this.name = 'ReadingActionError';
  }
}

export async function listReadingEntries(query: ReadingEntriesQuery): Promise<ReadingEntriesResponse['data']> {
  return unwrap(readingEntriesActionResultSchema.parse(await ipc.client.reading.listEntries(query)));
}

export async function getReadingCounts(): Promise<ReadingCounts> {
  return unwrap(readingCountsActionResultSchema.parse(await ipc.client.reading.getCounts()));
}

export async function commandReadingEntry(
  entryId: string,
  request: ReadingEntryCommand,
): Promise<ReadingEntryCommandResponse['data']> {
  const result = unwrap(
    readingEntryCommandActionResultSchema.parse(await ipc.client.reading.commandEntry({ entryId, ...request })),
  );
  if (result.state.entryId !== entryId) {
    throw new Error(
      `Reading command response entry id mismatch: expected ${entryId}, received ${result.state.entryId}`,
    );
  }
  return result;
}

export async function commandReadingBatch(
  request: ReadingBatchCommandRequest,
): Promise<ReadingBatchCommandResponse['data']> {
  const result = unwrap(readingBatchCommandActionResultSchema.parse(await ipc.client.reading.commandBatch(request)));
  const requestedEntryIds = new Set(request.entryIds);
  if (
    result.items.length !== request.entryIds.length ||
    result.items.some((item) => !requestedEntryIds.has(item.entryId))
  ) {
    throw new Error('Reading batch response entry ids do not match the requested entries');
  }
  return result;
}

export async function getReadingScopeUnreadCount(scope: ReadingScopeCommandScope): Promise<number> {
  return unwrap(readingScopeUnreadCountActionResultSchema.parse(await ipc.client.reading.getScopeUnreadCount(scope)))
    .unreadCount;
}

export async function previewReadingScopeCommand(request: ReadingScopeCommandRequest): Promise<number> {
  return unwrap(
    readingScopeCommandPreviewActionResultSchema.parse(await ipc.client.reading.previewScopeCommand(request)),
  ).candidateCount;
}

export async function commandReadingScope(
  request: ReadingScopeCommandRequest,
): Promise<ReadingScopeCommandResponse['data']> {
  return unwrap(readingScopeCommandActionResultSchema.parse(await ipc.client.reading.commandScope(request)));
}

function unwrap<T>(result: { success: true; data: T } | { success: false; error: ErrorPayload }): T {
  if (result.success) return result.data;
  throw new ReadingActionError(result.error.code, result.error.message, result.error.requestId);
}

type ErrorPayload = { code: string; message: string; requestId: string };
