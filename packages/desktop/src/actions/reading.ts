import {
  advancedSearchActionResultSchema,
  advancedSearchRebuildActionResultSchema,
  advancedSearchStatusActionResultSchema,
  canonicalizeEntryQueryV1,
  canonicalizeReadingScope,
  entryReadingPositionActionResultSchema,
  readingAnchorWindowActionResultSchema,
  readingBatchCommandActionResultSchema,
  readingCountsActionResultSchema,
  readingEntriesActionResultSchema,
  readingEntryCommandActionResultSchema,
  readingScopeCommandActionResultSchema,
  readingScopeCommandPreviewActionResultSchema,
  readingScopePositionActionResultSchema,
  readingScopeUnreadCountActionResultSchema,
  searchEntriesActionResultSchema,
  type ApiErrorResponse,
  type AdvancedSearchResponse,
  type AdvancedSearchStatus,
  type EntryReadingPosition,
  type EntryQueryV1,
  type ReadingAnchorWindow,
  type ReadingAnchorWindowQuery,
  type ReadingCounts,
  type ReadingBatchCommandRequest,
  type ReadingBatchCommandResponse,
  type ReadingEntriesQuery,
  type ReadingEntriesResponse,
  type ReadingEntryCommand,
  type ReadingEntryCommandResponse,
  type ReadingScope,
  type ReadingScopeCommandScope,
  type ReadingScopeCommandRequest,
  type ReadingScopeCommandResponse,
  type ReadingScopePosition,
  type SearchEntriesQuery,
  type SearchEntriesResponse,
} from '@agent-collab/contracts';

import { ipc } from '@/ipc/manager';

const entryPositionWriteQueues = new Map<string, Promise<void>>();
const scopePositionWriteQueues = new Map<string, Promise<void>>();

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

export async function searchEntries(query: SearchEntriesQuery): Promise<SearchEntriesResponse['data']> {
  return unwrap(searchEntriesActionResultSchema.parse(await ipc.client.reading.searchEntries(query)));
}

export async function queryEntries(query: EntryQueryV1): Promise<AdvancedSearchResponse['data']> {
  const canonical = canonicalizeEntryQueryV1(query);
  const data = unwrap(advancedSearchActionResultSchema.parse(await ipc.client.reading.queryEntries(query)));
  if (JSON.stringify(data.query) !== JSON.stringify(canonical)) {
    throw new Error('Advanced search response query does not match the request');
  }
  const expectedQueryHash = await sha256Hex(
    JSON.stringify({
      queryVersion: canonical.queryVersion,
      text: canonical.text,
      sort: canonical.sort,
      limit: canonical.limit,
    }),
  );
  if (data.queryHash !== expectedQueryHash) {
    throw new Error('Advanced search response query hash does not match the request');
  }
  const expectedFilterHash = await sha256Hex(JSON.stringify(canonical.filter));
  if (data.filterHash !== expectedFilterHash) {
    throw new Error('Advanced search response filter hash does not match the request');
  }
  if (data.hits.some((hit) => hit.indexedSource.indexGeneration !== data.indexGeneration)) {
    throw new Error('Advanced search response contains a mismatched index generation');
  }
  return data;
}

export async function getSearchStatus(): Promise<AdvancedSearchStatus> {
  return unwrap(advancedSearchStatusActionResultSchema.parse(await ipc.client.reading.getSearchStatus()));
}

export async function rebuildSearchIndex(): Promise<AdvancedSearchStatus> {
  return unwrap(advancedSearchRebuildActionResultSchema.parse(await ipc.client.reading.rebuildSearchIndex()));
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

export async function getEntryReadingPosition(entryId: string): Promise<EntryReadingPosition | null> {
  const position = unwrap(
    entryReadingPositionActionResultSchema.parse(await ipc.client.reading.getEntryPosition({ entryId })),
  ).position;
  if (position !== null) assertEntryPositionId(position, entryId);
  return position;
}

export async function saveEntryReadingPosition(entryId: string, progress: number): Promise<EntryReadingPosition> {
  return serializePositionWrite(entryPositionWriteQueues, entryId, async () => {
    const position = unwrap(
      entryReadingPositionActionResultSchema.parse(await ipc.client.reading.saveEntryPosition({ entryId, progress })),
    ).position;
    if (position === null) throw new Error(`Entry reading position response is missing: ${entryId}`);
    assertEntryPositionId(position, entryId);
    return position;
  });
}

export async function getReadingScopePosition(scope: ReadingScope): Promise<ReadingScopePosition | null> {
  const position = unwrap(
    readingScopePositionActionResultSchema.parse(await ipc.client.reading.getScopePosition(scope)),
  ).position;
  if (position !== null) assertReadingScopeMatches(position.scope, scope);
  return position;
}

export async function saveReadingScopePosition(
  scope: ReadingScope,
  anchorEntryId: string,
): Promise<ReadingScopePosition> {
  return serializePositionWrite(scopePositionWriteQueues, canonicalizeReadingScope(scope), async () => {
    const position = unwrap(
      readingScopePositionActionResultSchema.parse(
        await ipc.client.reading.saveScopePosition({ scope, anchorEntryId }),
      ),
    ).position;
    if (position === null) throw new Error(`Reading scope position response is missing: ${scope.kind}`);
    assertReadingScopeMatches(position.scope, scope);
    if (position.anchorEntryId !== anchorEntryId) {
      throw new Error(
        `Reading scope position anchor id mismatch: expected ${anchorEntryId}, received ${position.anchorEntryId}`,
      );
    }
    return position;
  });
}

export async function getReadingAnchorWindow(query: ReadingAnchorWindowQuery): Promise<ReadingAnchorWindow> {
  const window = unwrap(readingAnchorWindowActionResultSchema.parse(await ipc.client.reading.getAnchorWindow(query)));
  if (window.anchorEntryId !== query.anchorEntryId) {
    throw new Error(
      `Reading anchor window id mismatch: expected ${query.anchorEntryId}, received ${window.anchorEntryId}`,
    );
  }
  return window;
}

function assertEntryPositionId(position: EntryReadingPosition, entryId: string): void {
  if (position.entryId !== entryId) {
    throw new Error(`Entry reading position id mismatch: expected ${entryId}, received ${position.entryId}`);
  }
}

function assertReadingScopeMatches(actual: ReadingScope, expected: ReadingScope): void {
  if (actual.kind !== expected.kind) {
    throw new Error('Reading scope position response scope does not match the request');
  }
  if (actual.kind === 'feed' && (expected.kind !== 'feed' || actual.feedId !== expected.feedId)) {
    throw new Error('Reading scope position response scope does not match the request');
  }
  if (actual.kind === 'folder' && (expected.kind !== 'folder' || actual.folderId !== expected.folderId)) {
    throw new Error('Reading scope position response scope does not match the request');
  }
}

function serializePositionWrite<T>(
  queues: Map<string, Promise<void>>,
  key: string,
  operation: () => Promise<T>,
): Promise<T> {
  const previous = queues.get(key);
  const current = previous === undefined ? operation() : previous.then(operation, operation);
  const barrier = current.then(
    () => undefined,
    () => undefined,
  );
  queues.set(key, barrier);
  return current.finally(() => {
    if (queues.get(key) === barrier) queues.delete(key);
  });
}

export async function sha256Hex(value: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle === undefined) throw new Error('Web Crypto SHA-256 is unavailable');
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function unwrap<T>(result: { success: true; data: T } | { success: false; error: ApiErrorResponse['error'] }): T {
  if (result.success) return result.data;
  throw new ReadingActionError(result.error.code, result.error.message, result.error.requestId);
}
