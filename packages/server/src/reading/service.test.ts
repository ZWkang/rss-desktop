import { describe, expect, test } from 'bun:test';

import { ReadingRepositoryError, type ReadingRepository } from '../db/reading-repository';
import { createReadingService, ReadingServiceError } from './service';

const emptyPage = { entries: [], nextCursor: null };
const counts = { inbox: 1, unread: 1, favorite: 0, later: 0, archive: 0 };
const positionMethods: Pick<
  ReadingRepository,
  | 'getEntryReadingPosition'
  | 'saveEntryReadingPosition'
  | 'getReadingScopePosition'
  | 'saveReadingScopePosition'
  | 'getReadingAnchorWindow'
> = {
  getEntryReadingPosition: () => null,
  saveEntryReadingPosition: (entryId, progress, updatedAtMs) => ({ entryId, progress, updatedAtMs }),
  getReadingScopePosition: () => null,
  saveReadingScopePosition: (scope, anchorEntryId, updatedAtMs) => ({ scope, anchorEntryId, updatedAtMs }),
  getReadingAnchorWindow: (query) => ({ status: 'unavailable', anchorEntryId: query.anchorEntryId }),
};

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
      ...positionMethods,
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

    expect(service.command('entry-1', { command: 'mark-read' }, { requestId: 'service-command' })).toEqual({
      state: readState('entry-1', 321),
      counts: { inbox: 1, unread: 0, favorite: 0, later: 0, archive: 0 },
    });
    expect(calls).toEqual([['entry-1', 'mark-read', 321]]);
    expect(service.getCounts()).toEqual(counts);
    expect(service.listEntries({ scope: { kind: 'inbox' }, limit: 50 })).toEqual(emptyPage);
  });

  test('maps public repository failures and lets integrity failures reach the global boundary', () => {
    const repository: ReadingRepository = {
      ...positionMethods,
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
    expect(() => service.command('missing', { command: 'mark-read' }, { requestId: 'missing-command' })).toThrow(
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
      ...positionMethods,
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
    expect(service.commandScope({ scope, command: 'mark-read' }, { requestId: 'scope-command' })).toEqual({
      affectedCount: 2,
      counts: { inbox: 4, unread: 1, favorite: 0, later: 0, archive: 0 },
    });
    expect(calls).toEqual([
      ['count', scope],
      ['preview', { scope, command: 'mark-read' }],
      ['commit', { scope, command: 'mark-read' }, 654],
    ]);
  });

  test('uses server time for position writes and maps missing entry and scope failures', () => {
    const calls: unknown[][] = [];
    const repository: ReadingRepository = {
      ...positionMethods,
      listEntries: () => emptyPage,
      getCounts: () => counts,
      getScopeUnreadCount: () => ({ unreadCount: 1 }),
      previewScopeCommand: () => ({ candidateCount: 1 }),
      commandScope: () => ({ affectedCount: 0, counts }),
      commandBatch: () => ({ items: [], affectedCount: 0, counts }),
      setReadState: () => ({ state: readState('entry-1', 1), counts }),
      getEntryReadingPosition: (entryId) => {
        calls.push(['get-entry', entryId]);
        return null;
      },
      saveEntryReadingPosition: (entryId, progress, atMs) => {
        calls.push(['save-entry', entryId, progress, atMs]);
        return { entryId, progress, updatedAtMs: atMs };
      },
      getReadingScopePosition: (scope) => {
        calls.push(['get-scope', scope]);
        return null;
      },
      saveReadingScopePosition: (scope, anchorEntryId, atMs) => {
        calls.push(['save-scope', scope, anchorEntryId, atMs]);
        return { scope, anchorEntryId, updatedAtMs: atMs };
      },
      getReadingAnchorWindow: (query) => {
        calls.push(['window', query]);
        return { status: 'unavailable', anchorEntryId: query.anchorEntryId };
      },
    };
    const service = createReadingService({ repository, now: () => 777 });
    const scope = { kind: 'feed' as const, feedId: 'feed-1' };

    expect(service.getEntryReadingPosition('entry-1')).toBeNull();
    expect(service.saveEntryReadingPosition('entry-1', { progress: 0.5 })).toEqual({
      entryId: 'entry-1',
      progress: 0.5,
      updatedAtMs: 777,
    });
    expect(service.getReadingScopePosition(scope)).toBeNull();
    expect(service.saveReadingScopePosition({ scope, anchorEntryId: 'entry-1' })).toEqual({
      scope,
      anchorEntryId: 'entry-1',
      updatedAtMs: 777,
    });
    expect(service.getReadingAnchorWindow({ scope, anchorEntryId: 'entry-1', limit: 10 })).toEqual({
      status: 'unavailable',
      anchorEntryId: 'entry-1',
    });
    expect(calls).toEqual([
      ['get-entry', 'entry-1'],
      ['save-entry', 'entry-1', 0.5, 777],
      ['get-scope', scope],
      ['save-scope', scope, 'entry-1', 777],
      ['window', { scope, anchorEntryId: 'entry-1', limit: 10 }],
    ]);

    repository.getEntryReadingPosition = () => {
      throw new ReadingRepositoryError('ENTRY_NOT_FOUND', 'Entry not found: missing');
    };
    repository.getReadingScopePosition = () => {
      throw new ReadingRepositoryError('FEED_NOT_FOUND', 'Feed not found: missing');
    };
    expect(() => service.getEntryReadingPosition('missing')).toThrow(
      new ReadingServiceError('ENTRY_NOT_FOUND', 'Entry not found: missing'),
    );
    expect(() => service.getReadingScopePosition({ kind: 'feed', feedId: 'missing' })).toThrow(
      new ReadingServiceError('FEED_NOT_FOUND', 'Feed not found: missing'),
    );
  });
});
