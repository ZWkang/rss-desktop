import { describe, expect, test } from 'bun:test';

import { ReadingRepositoryError, type ReadingRepository } from '../db/reading-repository';
import { createReadingService, ReadingServiceError } from './service';

const emptyPage = { entries: [], nextCursor: null };
const counts = { inbox: 1, unread: 1, favorite: 0, later: 0, archive: 0 };

function readState(entryId: string, readAtMs: number) {
  return {
    entryId,
    isRead: true,
    readAtMs,
    isStarred: false,
    starredAtMs: null,
    isSavedForLater: false,
    savedForLaterAtMs: null,
    isArchived: false,
    archivedAtMs: null,
  } as const;
}

describe('reading service', () => {
  test('uses server time for commands and returns repository-confirmed state and counts', () => {
    const calls: unknown[][] = [];
    const repository: ReadingRepository = {
      listEntries: () => emptyPage,
      getCounts: () => counts,
      getScopeUnreadCount: () => ({ unreadCount: 1 }),
      previewScopeCommand: () => ({ candidateCount: 1 }),
      commandScope: () => ({ affectedCount: 1, counts }),
      commandBatch: () => ({ items: [], affectedCount: 0, counts }),
      setReadState: (...args) => {
        calls.push(args);
        return {
          state: readState(args[0], args[2]),
          counts: { inbox: 1, unread: 0, favorite: 0, later: 0, archive: 0 },
        };
      },
    };
    const service = createReadingService({ repository, now: () => 321 });

    expect(service.command('entry-1', { command: 'mark-read' })).toEqual({
      state: readState('entry-1', 321),
      counts: { inbox: 1, unread: 0, favorite: 0, later: 0, archive: 0 },
    });
    expect(calls).toEqual([['entry-1', 'mark-read', 321]]);
    expect(service.getCounts()).toEqual(counts);
    expect(service.listEntries({ scope: { kind: 'inbox' }, limit: 50 })).toEqual(emptyPage);
  });

  test('maps public repository failures and lets integrity failures reach the global boundary', () => {
    const repository: ReadingRepository = {
      listEntries: () => {
        throw new ReadingRepositoryError('INVALID_READING_CURSOR', 'Invalid reading cursor');
      },
      getCounts: () => counts,
      getScopeUnreadCount: () => ({ unreadCount: 1 }),
      previewScopeCommand: () => ({ candidateCount: 1 }),
      commandScope: () => ({ affectedCount: 1, counts }),
      commandBatch: () => ({ items: [], affectedCount: 0, counts }),
      setReadState: () => {
        throw new ReadingRepositoryError('ENTRY_NOT_FOUND', 'Entry not found: missing');
      },
    };
    const service = createReadingService({ repository });

    expect(() => service.listEntries({ scope: { kind: 'inbox' }, limit: 50 })).toThrow(
      new ReadingServiceError('INVALID_REQUEST', 'Invalid reading cursor'),
    );
    expect(() => service.command('missing', { command: 'mark-read' })).toThrow(
      new ReadingServiceError('ENTRY_NOT_FOUND', 'Entry not found: missing'),
    );

    repository.getCounts = () => {
      throw new ReadingRepositoryError('READING_STATE_MISSING', 'Reading state missing for entry: corrupt');
    };
    expect(() => service.getCounts()).toThrow('Reading state missing for entry: corrupt');
  });

  test('forwards recursive scope reads and uses server time for scope mark-read commit', () => {
    const calls: unknown[][] = [];
    const scope = { kind: 'folder' as const, folderId: 'folder-1' };
    const repository: ReadingRepository = {
      listEntries: () => emptyPage,
      getCounts: () => counts,
      commandBatch: () => ({ items: [], affectedCount: 0, counts }),
      setReadState: () => ({
        state: readState('entry-1', 1),
        counts,
      }),
      getScopeUnreadCount: (receivedScope) => {
        calls.push(['count', receivedScope]);
        return { unreadCount: 3 };
      },
      previewScopeCommand: (request) => {
        calls.push(['preview', request]);
        return { candidateCount: 3 };
      },
      commandScope: (request, atMs) => {
        calls.push(['commit', request, atMs]);
        return { affectedCount: 2, counts: { inbox: 4, unread: 1, favorite: 0, later: 0, archive: 0 } };
      },
    };
    const service = createReadingService({ repository, now: () => 654 });

    expect(service.getScopeUnreadCount(scope)).toEqual({ unreadCount: 3 });
    expect(service.previewScopeCommand({ scope, command: 'mark-read' })).toEqual({ candidateCount: 3 });
    expect(service.commandScope({ scope, command: 'mark-read' })).toEqual({
      affectedCount: 2,
      counts: { inbox: 4, unread: 1, favorite: 0, later: 0, archive: 0 },
    });
    expect(calls).toEqual([
      ['count', scope],
      ['preview', { scope, command: 'mark-read' }],
      ['commit', { scope, command: 'mark-read' }, 654],
    ]);
  });
});
