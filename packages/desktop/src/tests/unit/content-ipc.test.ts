import { describe, expect, test } from 'vitest';

import { entryContentExtractionPath, entryContentPath } from '@/ipc/content/handlers';

describe('content IPC HTTP paths', () => {
  test('encodes the Entry id without exposing URL, token, port, or database path capabilities', () => {
    expect(entryContentPath('entry / one')).toBe('/api/entries/entry%20%2F%20one/content');
    expect(entryContentExtractionPath('entry / one')).toBe('/api/entries/entry%20%2F%20one/content/extraction');
    expect(entryContentPath('entry / one')).not.toMatch(/token|database|https?:/i);
  });
});
