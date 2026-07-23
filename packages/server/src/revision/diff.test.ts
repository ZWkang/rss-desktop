import { describe, expect, test } from 'bun:test';

import { diffEntryRevisionProjections, diffUnicodeText } from './diff';
import type { EntryRevisionProjection } from './semantic';

const BEFORE: EntryRevisionProjection = {
  url: 'https://example.com/old',
  title: '旧标题',
  author: null,
  summary: '摘要',
  publishedAtMs: 1_000,
  bodyText: '你好😀世界',
};

describe('entry revision diff', () => {
  test('produces deterministic code-point segments for Chinese and emoji', () => {
    expect(diffUnicodeText('你好😀世界', '你好🙂世界')).toEqual([
      { kind: 'equal', text: '你好' },
      { kind: 'delete', text: '😀' },
      { kind: 'insert', text: '🙂' },
      { kind: 'equal', text: '世界' },
    ]);
    expect(diffUnicodeText('e\u0301', 'é')).toEqual([
      { kind: 'delete', text: 'e\u0301' },
      { kind: 'insert', text: 'é' },
    ]);
  });

  test('returns only changed fields in stable field order', () => {
    const diff = diffEntryRevisionProjections(BEFORE, {
      ...BEFORE,
      url: null,
      title: '新标题',
      author: '作者',
      publishedAtMs: null,
      bodyText: '你好🙂世界',
    });
    expect(diff.map((field) => field.field)).toEqual(['url', 'title', 'author', 'published-at', 'body']);
    expect(diff[1]?.segments).toEqual([
      { kind: 'delete', text: '旧' },
      { kind: 'insert', text: '新' },
      { kind: 'equal', text: '标题' },
    ]);
  });

  test('returns no noise for equal and empty values', () => {
    expect(diffUnicodeText('', '')).toEqual([]);
    expect(diffEntryRevisionProjections(BEFORE, { ...BEFORE })).toEqual([]);
  });
});
