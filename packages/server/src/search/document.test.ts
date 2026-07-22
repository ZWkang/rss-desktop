import { describe, expect, test } from 'bun:test';

import type { Entry } from '@agent-collab/contracts';

import { buildEntrySearchDocument, normalizeSearchText } from './document';

const entry: Entry = {
  id: 'entry-1',
  feedId: 'feed-1',
  sourceKey: 'source-1',
  url: 'https://example.com/entry-1',
  title: '  Ａrticle\nTITLE ',
  author: '  AUThor  ',
  summary: '  摘\t要 ',
  contentText: ' Content\n Text ',
  contentHtml:
    '<article>Visible&nbsp;<strong>HTML</strong><script>script secret</script><style>style secret</style><template>template secret</template><noscript>noscript secret</noscript></article>',
  publishedAtMs: null,
  updatedAtMs: null,
  createdAtMs: 1,
};

describe('entry search document', () => {
  test('normalizes six independent fields and skips non-content HTML subtrees', () => {
    expect(normalizeSearchText('  ＫＥＹ\n\tWord  ')).toBe('key word');
    expect(buildEntrySearchDocument(entry, '  FEED\nTitle  ')).toEqual({
      entryId: 'entry-1',
      titleText: 'article title',
      authorText: 'author',
      feedTitleText: 'feed title',
      summaryText: '摘 要',
      contentText: 'content text',
      htmlText: 'visible html',
    });
  });
});
