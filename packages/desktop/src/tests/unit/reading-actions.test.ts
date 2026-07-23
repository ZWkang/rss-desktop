import { beforeEach, describe, expect, test, vi } from 'vitest';

const readingClient = vi.hoisted(() => ({
  commandBatch: vi.fn(),
  commandEntry: vi.fn(),
  commandScope: vi.fn(),
  getAnchorWindow: vi.fn(),
  getCounts: vi.fn(),
  getEntryPosition: vi.fn(),
  getScopePosition: vi.fn(),
  getScopeUnreadCount: vi.fn(),
  getSearchStatus: vi.fn(),
  listEntries: vi.fn(),
  previewScopeCommand: vi.fn(),
  queryEntries: vi.fn(),
  rebuildSearchIndex: vi.fn(),
  saveEntryPosition: vi.fn(),
  saveScopePosition: vi.fn(),
  searchEntries: vi.fn(),
}));

vi.mock('@/ipc/manager', () => ({ ipc: { client: { reading: readingClient } } }));

import {
  commandReadingBatch,
  commandReadingEntry,
  commandReadingScope,
  getReadingCounts,
  getEntryReadingPosition,
  getReadingAnchorWindow,
  getReadingScopePosition,
  getReadingScopeUnreadCount,
  getSearchStatus,
  listReadingEntries,
  previewReadingScopeCommand,
  queryEntries,
  rebuildSearchIndex,
  ReadingActionError,
  saveEntryReadingPosition,
  saveReadingScopePosition,
  searchEntries,
} from '@/actions/reading';

beforeEach(() => vi.clearAllMocks());

const counts = { inbox: 3, unread: 2, favorite: 0, later: 0, archive: 0 };

function readState(entryId: string, readAtMs: number | null) {
  return {
    entryId,
    isRead: readAtMs !== null,
    readAtMs,
    isStarred: false,
    starredAtMs: null,
    isSavedForLater: false,
    savedForLaterAtMs: null,
    isArchived: false,
    archivedAtMs: null,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

describe('reading renderer actions', () => {
  test('parses advanced query, status, rebuild, and request-scoped failures', async () => {
    const query = {
      queryVersion: 1 as const,
      text: { value: 'Article', retrieval: 'lexical' as const },
      filter: null,
      sort: { kind: 'relevance' as const },
      limit: 25,
    };
    const status = {
      indexGeneration: 'generation-1',
      dirtyEntryCount: 0,
      lexical: { status: 'ready' as const, generation: 'generation-1', error: null },
      semantic: { status: 'ready' as const, generation: 'generation-1', error: null },
      hybrid: { status: 'ready' as const, generation: 'generation-1', error: null },
    };
    readingClient.queryEntries.mockResolvedValueOnce({
      success: true,
      data: {
        query,
        queryHash: 'd4f8288b4a8d2351f8b9efa6b8e1dbd2dd9780ed1266f0d59ea0d8387001a4ff',
        filterHash: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
        indexGeneration: 'generation-1',
        hits: [],
        nextCursor: null,
      },
    });
    readingClient.getSearchStatus.mockResolvedValueOnce({ success: true, data: status });
    readingClient.rebuildSearchIndex.mockResolvedValueOnce({ success: true, data: status });
    await expect(queryEntries(query)).resolves.toMatchObject({ hits: [], nextCursor: null });
    await expect(getSearchStatus()).resolves.toEqual(status);
    await expect(rebuildSearchIndex()).resolves.toEqual(status);
    expect(readingClient.queryEntries).toHaveBeenCalledWith(query);

    readingClient.queryEntries.mockResolvedValueOnce({
      success: false,
      error: {
        code: 'SEARCH_INDEX_BUILDING',
        message: '索引构建中',
        requestId: 'advanced-request',
      },
    });
    await expect(queryEntries(query)).rejects.toMatchObject({
      code: 'SEARCH_INDEX_BUILDING',
      requestId: 'advanced-request',
    });
  });

  test('rejects advanced responses whose canonical query identity does not match the request', async () => {
    const query = {
      queryVersion: 1 as const,
      text: { value: 'Article', retrieval: 'lexical' as const },
      filter: null,
      sort: { kind: 'relevance' as const },
      limit: 25,
    };
    readingClient.queryEntries.mockResolvedValueOnce({
      success: true,
      data: {
        query,
        queryHash: 'a'.repeat(64),
        filterHash: '74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b',
        indexGeneration: 'generation-1',
        hits: [],
        nextCursor: null,
      },
    });

    await expect(queryEntries(query)).rejects.toThrow('query hash does not match');
  });

  test('parses search pages after IPC and preserves request-scoped failures', async () => {
    const query = { query: 'Article', limit: 25 };
    readingClient.searchEntries.mockResolvedValueOnce({
      success: true,
      data: { entries: [], nextCursor: null },
    });
    await expect(searchEntries(query)).resolves.toEqual({ entries: [], nextCursor: null });
    expect(readingClient.searchEntries).toHaveBeenCalledWith(query);

    readingClient.searchEntries.mockResolvedValueOnce({
      success: false,
      error: { code: 'INVALID_REQUEST', message: 'Bad cursor', requestId: 'search-request' },
    });
    await expect(searchEntries(query)).rejects.toMatchObject({
      code: 'INVALID_REQUEST',
      requestId: 'search-request',
    });
  });

  test('parses pages, counts, and committed command results after IPC', async () => {
    readingClient.listEntries.mockResolvedValue({ success: true, data: { entries: [], nextCursor: null } });
    readingClient.getCounts.mockResolvedValue({ success: true, data: counts });
    readingClient.commandEntry.mockResolvedValue({
      success: true,
      data: {
        state: readState('entry/1', 500),
        counts: { ...counts, unread: 1 },
      },
    });
    readingClient.getScopeUnreadCount.mockResolvedValue({ success: true, data: { unreadCount: 4 } });
    readingClient.previewScopeCommand.mockResolvedValue({ success: true, data: { candidateCount: 4 } });
    readingClient.commandScope.mockResolvedValue({
      success: true,
      data: { affectedCount: 4, counts: { ...counts, unread: 0 } },
    });

    await expect(listReadingEntries({ scope: { kind: 'unread' }, limit: 25 })).resolves.toEqual({
      entries: [],
      nextCursor: null,
    });
    await expect(getReadingCounts()).resolves.toEqual(counts);
    await expect(commandReadingEntry('entry/1', { command: 'mark-read' })).resolves.toEqual({
      state: readState('entry/1', 500),
      counts: { ...counts, unread: 1 },
    });
    expect(readingClient.commandEntry).toHaveBeenCalledWith({ entryId: 'entry/1', command: 'mark-read' });
    const request = { scope: { kind: 'folder' as const, folderId: 'folder-1' }, command: 'mark-read' as const };
    await expect(getReadingScopeUnreadCount(request.scope)).resolves.toBe(4);
    await expect(previewReadingScopeCommand(request)).resolves.toBe(4);
    await expect(commandReadingScope(request)).resolves.toEqual({
      affectedCount: 4,
      counts: { ...counts, unread: 0 },
    });
    expect(readingClient.previewScopeCommand).toHaveBeenCalledWith(request);
    expect(readingClient.commandScope).toHaveBeenCalledWith(request);
  });

  test('keeps request context and rejects malformed IPC success data', async () => {
    readingClient.commandEntry.mockResolvedValueOnce({
      success: false,
      error: { code: 'ENTRY_NOT_FOUND', message: 'Missing entry', requestId: 'reading-request' },
    });
    const error = await commandReadingEntry('missing', { command: 'mark-read' }).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(ReadingActionError);
    expect(error).toMatchObject({ code: 'ENTRY_NOT_FOUND', requestId: 'reading-request' });

    readingClient.commandEntry.mockResolvedValueOnce({
      success: true,
      data: {
        state: { ...readState('entry-1', null), isRead: true },
        counts: { ...counts, inbox: 1, unread: 0 },
      },
    });
    await expect(commandReadingEntry('entry-1', { command: 'mark-read' })).rejects.toThrow();

    readingClient.commandEntry.mockResolvedValueOnce({
      success: true,
      data: {
        state: readState('another-entry', 100),
        counts: { ...counts, inbox: 1, unread: 0 },
      },
    });
    await expect(commandReadingEntry('entry-1', { command: 'mark-read' })).rejects.toThrow(
      'Reading command response entry id mismatch: expected entry-1, received another-entry',
    );
  });

  test('parses an explicit batch result and forwards failures with request context', async () => {
    const request = { entryIds: ['entry-1', 'entry-2'], command: 'archive' as const };
    const items = [
      {
        ...readState('entry-1', 700),
        isArchived: true,
        archivedAtMs: 700,
      },
      {
        ...readState('entry-2', 700),
        isArchived: true,
        archivedAtMs: 700,
      },
    ];
    readingClient.commandBatch.mockResolvedValueOnce({
      success: true,
      data: {
        items,
        affectedCount: 2,
        counts: { inbox: 1, unread: 1, favorite: 0, later: 0, archive: 2 },
      },
    });
    await expect(commandReadingBatch(request)).resolves.toEqual({
      items,
      affectedCount: 2,
      counts: { inbox: 1, unread: 1, favorite: 0, later: 0, archive: 2 },
    });
    expect(readingClient.commandBatch).toHaveBeenCalledWith(request);

    readingClient.commandBatch.mockResolvedValueOnce({
      success: false,
      error: { code: 'ENTRY_NOT_FOUND', message: 'Missing entry', requestId: 'batch-request' },
    });
    await expect(commandReadingBatch(request)).rejects.toMatchObject({
      code: 'ENTRY_NOT_FOUND',
      requestId: 'batch-request',
    });
  });

  test('rejects a malformed batch success whose confirmed entries do not match the request', async () => {
    const request = { entryIds: ['entry-1', 'entry-2'], command: 'archive' as const };
    readingClient.commandBatch.mockResolvedValueOnce({
      success: true,
      data: {
        items: [
          { ...readState('entry-1', 700), isArchived: true, archivedAtMs: 700 },
          { ...readState('entry-3', 700), isArchived: true, archivedAtMs: 700 },
        ],
        affectedCount: 2,
        counts: { inbox: 1, unread: 1, favorite: 0, later: 0, archive: 2 },
      },
    });

    await expect(commandReadingBatch(request)).rejects.toThrow(
      'Reading batch response entry ids do not match the requested entries',
    );
  });

  test('parses entry and scope positions plus anchor windows after IPC', async () => {
    const scope = { kind: 'feed' as const, feedId: 'feed-1' };
    const entryPosition = { entryId: 'entry-1', progress: 0.4, updatedAtMs: 100 };
    const scopePosition = { scope, anchorEntryId: 'entry-1', updatedAtMs: 200 };
    readingClient.getEntryPosition.mockResolvedValue({ success: true, data: { position: entryPosition } });
    readingClient.saveEntryPosition.mockResolvedValue({ success: true, data: { position: entryPosition } });
    readingClient.getScopePosition.mockResolvedValue({ success: true, data: { position: scopePosition } });
    readingClient.saveScopePosition.mockResolvedValue({ success: true, data: { position: scopePosition } });
    readingClient.getAnchorWindow.mockResolvedValue({
      success: true,
      data: { status: 'unavailable', anchorEntryId: 'entry-1' },
    });

    await expect(getEntryReadingPosition('entry-1')).resolves.toEqual(entryPosition);
    await expect(saveEntryReadingPosition('entry-1', 0.4)).resolves.toEqual(entryPosition);
    await expect(getReadingScopePosition(scope)).resolves.toEqual(scopePosition);
    await expect(saveReadingScopePosition(scope, 'entry-1')).resolves.toEqual(scopePosition);
    await expect(getReadingAnchorWindow({ scope, anchorEntryId: 'entry-1', limit: 25 })).resolves.toEqual({
      status: 'unavailable',
      anchorEntryId: 'entry-1',
    });
    expect(readingClient.saveEntryPosition).toHaveBeenCalledWith({ entryId: 'entry-1', progress: 0.4 });
    expect(readingClient.saveScopePosition).toHaveBeenCalledWith({ scope, anchorEntryId: 'entry-1' });

    readingClient.getEntryPosition.mockResolvedValueOnce({
      success: false,
      error: { code: 'ENTRY_NOT_FOUND', message: 'Missing', requestId: 'position-request' },
    });
    await expect(getEntryReadingPosition('missing')).rejects.toMatchObject({
      code: 'ENTRY_NOT_FOUND',
      requestId: 'position-request',
    });
  });

  test('rejects schema-valid position responses that are bound to another request identity', async () => {
    const scope = { kind: 'feed' as const, feedId: 'feed-1' };
    const otherScope = { kind: 'feed' as const, feedId: 'feed-2' };
    readingClient.getEntryPosition.mockResolvedValue({
      success: true,
      data: { position: { entryId: 'entry-2', progress: 0.4, updatedAtMs: 100 } },
    });
    await expect(getEntryReadingPosition('entry-1')).rejects.toThrow(
      'Entry reading position id mismatch: expected entry-1, received entry-2',
    );

    readingClient.getScopePosition.mockResolvedValue({
      success: true,
      data: { position: { scope: otherScope, anchorEntryId: 'entry-1', updatedAtMs: 200 } },
    });
    await expect(getReadingScopePosition(scope)).rejects.toThrow(
      'Reading scope position response scope does not match the request',
    );

    readingClient.saveScopePosition.mockResolvedValue({
      success: true,
      data: { position: { scope, anchorEntryId: 'entry-2', updatedAtMs: 200 } },
    });
    await expect(saveReadingScopePosition(scope, 'entry-1')).rejects.toThrow(
      'Reading scope position anchor id mismatch: expected entry-1, received entry-2',
    );

    readingClient.getAnchorWindow.mockResolvedValue({
      success: true,
      data: { status: 'unavailable', anchorEntryId: 'entry-2' },
    });
    await expect(getReadingAnchorWindow({ scope, anchorEntryId: 'entry-1', limit: 25 })).rejects.toThrow(
      'Reading anchor window id mismatch: expected entry-1, received entry-2',
    );
  });

  test('serializes writes for the same entry and scope so an older response cannot overwrite newer progress', async () => {
    const firstEntryWrite = deferred<unknown>();
    readingClient.saveEntryPosition.mockReturnValueOnce(firstEntryWrite.promise).mockResolvedValueOnce({
      success: true,
      data: { position: { entryId: 'entry-1', progress: 0.8, updatedAtMs: 200 } },
    });
    const entryWriteOne = saveEntryReadingPosition('entry-1', 0.2);
    const entryWriteTwo = saveEntryReadingPosition('entry-1', 0.8);
    await Promise.resolve();
    expect(readingClient.saveEntryPosition).toHaveBeenCalledTimes(1);
    firstEntryWrite.resolve({
      success: true,
      data: { position: { entryId: 'entry-1', progress: 0.2, updatedAtMs: 100 } },
    });
    await expect(entryWriteOne).resolves.toMatchObject({ progress: 0.2 });
    await expect(entryWriteTwo).resolves.toMatchObject({ progress: 0.8 });
    expect(readingClient.saveEntryPosition.mock.calls).toEqual([
      [{ entryId: 'entry-1', progress: 0.2 }],
      [{ entryId: 'entry-1', progress: 0.8 }],
    ]);

    const scope = { kind: 'folder' as const, folderId: 'folder-1' };
    const firstScopeWrite = deferred<unknown>();
    readingClient.saveScopePosition.mockReturnValueOnce(firstScopeWrite.promise).mockResolvedValueOnce({
      success: true,
      data: { position: { scope, anchorEntryId: 'entry-2', updatedAtMs: 400 } },
    });
    const scopeWriteOne = saveReadingScopePosition(scope, 'entry-1');
    const scopeWriteTwo = saveReadingScopePosition(scope, 'entry-2');
    await Promise.resolve();
    expect(readingClient.saveScopePosition).toHaveBeenCalledTimes(1);
    firstScopeWrite.resolve({
      success: true,
      data: { position: { scope, anchorEntryId: 'entry-1', updatedAtMs: 300 } },
    });
    await expect(scopeWriteOne).resolves.toMatchObject({ anchorEntryId: 'entry-1' });
    await expect(scopeWriteTwo).resolves.toMatchObject({ anchorEntryId: 'entry-2' });
    expect(readingClient.saveScopePosition.mock.calls).toEqual([
      [{ scope, anchorEntryId: 'entry-1' }],
      [{ scope, anchorEntryId: 'entry-2' }],
    ]);
  });
});
