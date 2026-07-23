import { describe, expect, test } from 'bun:test';

import { normalizeTagName } from './normalize';

describe('normalizeTagName', () => {
  test('applies NFKC, trims boundaries, collapses Unicode whitespace, and lowercases without locale', () => {
    expect(normalizeTagName('  Ｔｅｃｈ\u3000  News\t\n')).toEqual({
      name: 'Tech News',
      normalizedName: 'tech news',
    });
    expect(normalizeTagName('Straße')).toEqual({
      name: 'Straße',
      normalizedName: 'straße',
    });
  });

  test('rejects names that are empty after normalization', () => {
    expect(() => normalizeTagName(' \t\u3000\n')).toThrow('Tag name must not be empty');
  });
});
