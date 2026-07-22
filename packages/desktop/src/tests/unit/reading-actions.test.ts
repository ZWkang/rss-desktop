import { beforeEach, describe, expect, test, vi } from 'vitest';

const readingClient = vi.hoisted(() => ({
  commandBatch: vi.fn(),
  commandEntry: vi.fn(),
  commandScope: vi.fn(),
  getCounts: vi.fn(),
  getScopeUnreadCount: vi.fn(),
  listEntries: vi.fn(),
  previewScopeCommand: vi.fn(),
}));

vi.mock('@/ipc/manager', () => ({ ipc: { client: { reading: readingClient } } }));

import {
  commandReadingBatch,
  commandReadingEntry,
  commandReadingScope,
  getReadingCounts,
  getReadingScopeUnreadCount,
  listReadingEntries,
  previewReadingScopeCommand,
  ReadingActionError,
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

describe('reading renderer actions', () => {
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
});
