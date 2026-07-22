import { describe, expect, test } from 'vitest';

import { readingCommandPath, readingEntriesPath, readingScopeUnreadCountPath } from '@/ipc/reading/handlers';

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
  });
});
