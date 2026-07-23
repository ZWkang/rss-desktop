import { describe, expect, test } from 'vitest';

import { entryRevisionDetailPath, entryRevisionListPath } from '@/ipc/revision/handlers';

describe('revision IPC HTTP paths', () => {
  test('encodes entry, revision, cursor, and limit without exposing the local service origin', () => {
    expect(entryRevisionListPath({ entryId: 'entry / one', limit: 20 })).toBe(
      '/api/entries/entry%20%2F%20one/revisions?limit=20',
    );
    expect(
      entryRevisionListPath({
        entryId: 'entry / one',
        limit: 50,
        cursor: 'cursor / one',
      }),
    ).toBe('/api/entries/entry%20%2F%20one/revisions?limit=50&cursor=cursor+%2F+one');
    expect(entryRevisionDetailPath('entry / one', 'revision / two')).toBe(
      '/api/entries/entry%20%2F%20one/revisions/revision%20%2F%20two',
    );
  });
});
