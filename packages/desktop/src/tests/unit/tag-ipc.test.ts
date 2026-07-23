import { describe, expect, test } from 'vitest';

import {
  entryTagBatchCommandPath,
  entryTagsPath,
  feedDefaultTagBackfillPath,
  feedDefaultTagsPath,
  tagPath,
} from '@/ipc/tag/handlers';
import { readingEntriesPath } from '@/ipc/reading/handlers';

describe('Tag IPC HTTP paths', () => {
  test('encodes ids and repeated canonical tag filters without exposing the service origin', () => {
    expect(tagPath()).toBe('/api/tags');
    expect(tagPath('tag / one')).toBe('/api/tags/tag%20%2F%20one');
    expect(entryTagsPath('entry / one')).toBe('/api/entries/entry%20%2F%20one/tags');
    expect(entryTagsPath('entry / one', true)).toBe('/api/entries/entry%20%2F%20one/tags/commands');
    expect(entryTagBatchCommandPath()).toBe('/api/entries/tags/batch-commands');
    expect(feedDefaultTagsPath('feed / one')).toBe('/api/feeds/feed%20%2F%20one/default-tags');
    expect(feedDefaultTagsPath('feed / one', true)).toBe('/api/feeds/feed%20%2F%20one/default-tags/commands');
    expect(feedDefaultTagBackfillPath('feed / one', true)).toBe(
      '/api/feeds/feed%20%2F%20one/default-tags/backfill/preview',
    );
    expect(feedDefaultTagBackfillPath('feed / one', false)).toBe('/api/feeds/feed%20%2F%20one/default-tags/backfill');
    expect(
      readingEntriesPath({
        scope: { kind: 'inbox' },
        tagIds: ['tag-b', 'tag-a'],
        limit: 25,
      }),
    ).toBe('/api/reading/entries?scope=inbox&limit=25&tagId=tag-a&tagId=tag-b');
  });
});
