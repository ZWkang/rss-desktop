import { describe, expect, test } from 'vitest';

import { feedFolderPath, folderPath } from '@/ipc/folder/handlers';

describe('folder IPC HTTP paths', () => {
  test('encodes folder and feed ids without exposing the local service origin', () => {
    expect(folderPath()).toBe('/api/folders');
    expect(folderPath('folder / one')).toBe('/api/folders/folder%20%2F%20one');
    expect(feedFolderPath('feed / one')).toBe('/api/feeds/feed%20%2F%20one/folder');
  });
});
