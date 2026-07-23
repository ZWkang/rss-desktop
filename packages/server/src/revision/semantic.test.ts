import type { Entry } from '@agent-collab/contracts';
import { describe, expect, test } from 'bun:test';

import { buildEntryRevisionProjection, createEntryRevisionId, hashEntryRevisionProjection } from './semantic';

const ENTRY: Entry = {
  id: 'entry-1',
  feedId: 'feed-1',
  sourceKey: 'guid:1',
  url: 'https://example.com/posts/1',
  title: 'Ａ\r\n B',
  author: ' Author\tName ',
  summary: null,
  contentHtml: '<p class="lead">Hello&nbsp;世界</p><script>bad()</script><p>😀</p>',
  contentText: 'ignored fallback',
  publishedAtMs: 1_000,
  updatedAtMs: 1_100,
  createdAtMs: 2_000,
};

describe('entry revision semantic identity', () => {
  test('normalizes observable fields and hashes a stable named projection', () => {
    const projection = buildEntryRevisionProjection(ENTRY);
    expect(projection).toEqual({
      url: 'https://example.com/posts/1',
      title: 'A B',
      author: 'Author Name',
      summary: null,
      publishedAtMs: 1_000,
      bodyText: 'Hello 世界 😀',
    });
    expect(hashEntryRevisionProjection(projection)).toBe(
      'd8ff6fb760d15c045b04a141cb165de2593664f6e69b7f13cbfe0eeb30ba5731',
    );
  });

  test('ignores source timestamps, markup, attributes, scripts, and presentational whitespace', () => {
    const original = hashEntryRevisionProjection(buildEntryRevisionProjection(ENTRY));
    const equivalentEntry: Entry = {
      ...ENTRY,
      updatedAtMs: 9_999,
      contentHtml:
        '<section data-version="2">\n Hello 世界 <style>.hidden{}</style><template>ignored</template> 😀 </section>',
      contentText: 'a different fallback remains ignored',
    };
    const equivalent = hashEntryRevisionProjection(buildEntryRevisionProjection(equivalentEntry));
    expect(equivalent).toBe(original);
  });

  test('uses contentText only when HTML is absent and preserves null field identity', () => {
    const fromText = buildEntryRevisionProjection({
      ...ENTRY,
      contentHtml: null,
      contentText: '  Text\r\n fallback  ',
    });
    expect(fromText.bodyText).toBe('Text fallback');
    expect(hashEntryRevisionProjection({ ...fromText, author: null })).not.toBe(
      hashEntryRevisionProjection({ ...fromText, author: 'null' }),
    );
  });

  test('keeps deterministic revision ids stable while A to B to A receives a new sequence identity', () => {
    const hashA = hashEntryRevisionProjection(buildEntryRevisionProjection(ENTRY));
    const hashB = hashEntryRevisionProjection(buildEntryRevisionProjection({ ...ENTRY, title: 'B' }));
    expect(createEntryRevisionId('entry-1', 1, hashA)).toBe(
      '4ab077700c403641ad56b2911b9ca33ec28bc68cf1c82b22eccacce8e4f1944c',
    );
    expect(createEntryRevisionId('entry-1', 1, hashA)).toBe(createEntryRevisionId('entry-1', 1, hashA));
    expect(createEntryRevisionId('entry-1', 2, hashB)).not.toBe(createEntryRevisionId('entry-1', 3, hashA));
    expect(createEntryRevisionId('entry-1', 1, hashA)).not.toBe(createEntryRevisionId('entry-1', 3, hashA));
  });
});
