import { describe, expect, test } from 'vitest';

import {
  advancedSearchRequest,
  entryReadingPositionPath,
  readingAnchorWindowPath,
  readingCommandPath,
  readingEntriesPath,
  readingScopePositionPath,
  readingScopeUnreadCountPath,
  searchEntriesPath,
} from '@/ipc/reading/handlers';

describe('reading IPC HTTP paths', () => {
  test('encodes scopes, cursors, and entry ids without exposing the local service origin', () => {
    expect(readingEntriesPath({ scope: { kind: 'inbox' }, limit: 50 })).toBe(
      '/api/reading/entries?scope=inbox&limit=50',
    );
    expect(
      readingEntriesPath({
        scope: { kind: 'feed', feedId: 'feed / one' },
        limit: 25,
        cursor: 'cursor / one',
      }),
    ).toBe('/api/reading/entries?scope=feed&feedId=feed+%2F+one&limit=25&cursor=cursor+%2F+one');
    expect(readingEntriesPath({ scope: { kind: 'folder', folderId: 'folder / one' }, limit: 50 })).toBe(
      '/api/reading/entries?scope=folder&folderId=folder+%2F+one&limit=50',
    );
    expect(readingScopeUnreadCountPath({ kind: 'folder', folderId: 'folder / one' })).toBe(
      '/api/reading/scope-unread-count?scope=folder&folderId=folder+%2F+one',
    );
    expect(readingCommandPath('entry / one')).toBe('/api/reading/entries/entry%20%2F%20one/commands');
    expect(entryReadingPositionPath('entry / one')).toBe('/api/reading/entries/entry%20%2F%20one/position');
    expect(readingScopePositionPath({ kind: 'feed', feedId: 'feed / one' })).toBe(
      '/api/reading/scope-position?scope=feed&feedId=feed+%2F+one',
    );
    expect(
      readingAnchorWindowPath({
        scope: { kind: 'folder', folderId: 'folder / one' },
        anchorEntryId: 'entry / one',
        limit: 25,
      }),
    ).toBe('/api/reading/anchor-window?scope=folder&folderId=folder+%2F+one&anchorEntryId=entry+%2F+one&limit=25');
    expect(searchEntriesPath({ query: '中文 / search', limit: 25, cursor: 'cursor / one' })).toBe(
      '/api/reading/search?query=%E4%B8%AD%E6%96%87+%2F+search&limit=25&cursor=cursor+%2F+one',
    );
    const advanced = advancedSearchRequest({
      queryVersion: 1,
      text: { value: '  中文  search  ', retrieval: 'hybrid' },
      filter: null,
      sort: { kind: 'relevance' },
      limit: 25,
    });
    expect(advanced.path).toBe('/api/reading/search');
    expect(advanced.init.method).toBe('POST');
    expect(JSON.parse(String(advanced.init.body))).toEqual({
      queryVersion: 1,
      text: { value: '中文 search', retrieval: 'hybrid' },
      filter: null,
      sort: { kind: 'relevance' },
      limit: 25,
    });
  });
});
