import { beforeEach, describe, expect, test, vi } from 'vitest';

const readingClient = vi.hoisted(() => ({
  commandEntry: vi.fn(),
  commandScope: vi.fn(),
  getCounts: vi.fn(),
  getScopeUnreadCount: vi.fn(),
  listEntries: vi.fn(),
  previewScopeCommand: vi.fn(),
}));

vi.mock('@/ipc/manager', () => ({ ipc: { client: { reading: readingClient } } }));

import {
  commandReadingEntry,
  commandReadingScope,
  getReadingCounts,
  getReadingScopeUnreadCount,
  listReadingEntries,
  previewReadingScopeCommand,
  ReadingActionError,
} from '@/actions/reading';

beforeEach(() => vi.clearAllMocks());

describe('reading renderer actions', () => {
  test('parses pages, counts, and committed command results after IPC', async () => {
    readingClient.listEntries.mockResolvedValue({ success: true, data: { entries: [], nextCursor: null } });
    readingClient.getCounts.mockResolvedValue({ success: true, data: { inbox: 3, unread: 2 } });
    readingClient.commandEntry.mockResolvedValue({
      success: true,
      data: {
        state: { entryId: 'entry/1', isRead: true, readAtMs: 500 },
        counts: { inbox: 3, unread: 1 },
      },
    });
    readingClient.getScopeUnreadCount.mockResolvedValue({ success: true, data: { unreadCount: 4 } });
    readingClient.previewScopeCommand.mockResolvedValue({ success: true, data: { candidateCount: 4 } });
    readingClient.commandScope.mockResolvedValue({
      success: true,
      data: { affectedCount: 4, counts: { inbox: 3, unread: 0 } },
    });

    await expect(listReadingEntries({ scope: { kind: 'unread' }, limit: 25 })).resolves.toEqual({
      entries: [],
      nextCursor: null,
    });
    await expect(getReadingCounts()).resolves.toEqual({ inbox: 3, unread: 2 });
    await expect(commandReadingEntry('entry/1', { command: 'mark-read' })).resolves.toEqual({
      state: { entryId: 'entry/1', isRead: true, readAtMs: 500 },
      counts: { inbox: 3, unread: 1 },
    });
    expect(readingClient.commandEntry).toHaveBeenCalledWith({ entryId: 'entry/1', command: 'mark-read' });
    const request = { scope: { kind: 'folder' as const, folderId: 'folder-1' }, command: 'mark-read' as const };
    await expect(getReadingScopeUnreadCount(request.scope)).resolves.toBe(4);
    await expect(previewReadingScopeCommand(request)).resolves.toBe(4);
    await expect(commandReadingScope(request)).resolves.toEqual({
      affectedCount: 4,
      counts: { inbox: 3, unread: 0 },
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
        state: { entryId: 'entry-1', isRead: true, readAtMs: null },
        counts: { inbox: 1, unread: 0 },
      },
    });
    await expect(commandReadingEntry('entry-1', { command: 'mark-read' })).rejects.toThrow();

    readingClient.commandEntry.mockResolvedValueOnce({
      success: true,
      data: {
        state: { entryId: 'another-entry', isRead: true, readAtMs: 100 },
        counts: { inbox: 1, unread: 0 },
      },
    });
    await expect(commandReadingEntry('entry-1', { command: 'mark-read' })).rejects.toThrow(
      'Reading command response entry id mismatch: expected entry-1, received another-entry',
    );
  });
});
