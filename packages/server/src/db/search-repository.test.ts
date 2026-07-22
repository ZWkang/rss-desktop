import { describe, expect, test } from 'bun:test';

import type { Entry, Feed } from '@agent-collab/contracts';

import { createDatabase } from './client';
import { createFeedRepository } from './feed-repository';
import { createReadingRepository } from './reading-repository';
import { createSearchRepository, SearchRepositoryError } from './search-repository';

const feed: Feed = {
  id: 'feed-main',
  url: 'https://example.com/main.xml',
  siteUrl: null,
  title: 'Main Feed',
  description: null,
  format: 'rss',
  folderId: null,
  lastCheckedAtMs: 1,
  lastSuccessfulAtMs: 1,
  lastHttpStatus: 200,
  consecutiveFailureCount: 0,
  lastError: null,
  entryCount: 0,
  createdAtMs: 1,
};

function entry(id: string, overrides: Partial<Entry> = {}): Entry {
  return {
    id,
    feedId: feed.id,
    sourceKey: id,
    url: null,
    title: `Entry ${id}`,
    author: null,
    summary: null,
    contentHtml: null,
    contentText: null,
    publishedAtMs: null,
    updatedAtMs: null,
    createdAtMs: 10,
    ...overrides,
  };
}

describe('search repository', () => {
  test('matches each normalized projection column independently without crossing field boundaries', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    try {
      const feedRepository = createFeedRepository(database.connection);
      feedRepository.createFeed(
        feed,
        [
          entry('title', { title: 'ＴＩＴＬＥ-token' }),
          entry('author', { author: 'Author-token' }),
          entry('summary', { summary: 'Summary-token' }),
          entry('content', { contentText: 'Content-token' }),
          entry('html', { contentHtml: '<p>HTML-token</p><script>script-token</script>' }),
          entry('boundary', { title: 'Cross', author: 'Boundary' }),
        ],
        { validators: { etag: null, lastModified: null } },
      );
      const feedOnly: Feed = {
        ...feed,
        id: 'feed-only',
        url: 'https://example.com/feed-only.xml',
        title: 'FEED-token',
      };
      feedRepository.createFeed(feedOnly, [entry('feed-title', { feedId: feedOnly.id })], {
        validators: { etag: null, lastModified: null },
      });
      const repository = createSearchRepository(database.connection);

      for (const [query, expectedId] of [
        ['title-TOKEN', 'title'],
        ['author-token', 'author'],
        ['summary-token', 'summary'],
        ['content-token', 'content'],
        ['html-token', 'html'],
        ['feed-token', 'feed-title'],
      ]) {
        expect(repository.search({ query, limit: 50 }).entries.map((item) => item.entry.id)).toEqual([expectedId]);
      }
      expect(repository.search({ query: 'script-token', limit: 50 }).entries).toEqual([]);
      expect(repository.search({ query: 'cross boundary', limit: 50 }).entries).toEqual([]);
    } finally {
      database.close();
    }
  });

  test('includes archived state and pages by created time then id without relevance reordering', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    try {
      createFeedRepository(database.connection).createFeed(
        feed,
        [
          entry('entry-c', { title: 'Common', createdAtMs: 20 }),
          entry('entry-b', { title: 'Common', createdAtMs: 20 }),
          entry('entry-a', { title: 'Common', createdAtMs: 10 }),
        ],
        { validators: { etag: null, lastModified: null } },
      );
      createReadingRepository(database.connection).setReadState('entry-b', 'archive', 30);
      const repository = createSearchRepository(database.connection);

      const first = repository.search({ query: 'common', limit: 2 });
      expect(first.entries.map((item) => [item.entry.id, item.state.isArchived])).toEqual([
        ['entry-c', false],
        ['entry-b', true],
      ]);
      expect(first.nextCursor).toEqual(expect.any(String));
      expect(repository.search({ query: 'common', limit: 2, cursor: first.nextCursor ?? undefined })).toEqual({
        entries: [expect.objectContaining({ entry: expect.objectContaining({ id: 'entry-a' }) })],
        nextCursor: null,
      });
    } finally {
      database.close();
    }
  });

  test('rejects malformed cursors and missing or corrupted projection rows as explicit integrity failures', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    try {
      createFeedRepository(database.connection).createFeed(feed, [entry('entry-1')], {
        validators: { etag: null, lastModified: null },
      });
      const repository = createSearchRepository(database.connection);
      expect(() => repository.search({ query: 'entry', limit: 1, cursor: 'bad' })).toThrow(SearchRepositoryError);

      database.connection.query('DELETE FROM entry_search_documents WHERE entry_id = ?').run('entry-1');
      expect(() => repository.search({ query: 'entry', limit: 1 })).toThrow(
        'Search document missing for entry: entry-1',
      );

      database.initialize();
      database.connection
        .query('UPDATE entry_search_documents SET title_text = ? WHERE entry_id = ?')
        .run('tampered projection', 'entry-1');
      expect(() => repository.search({ query: 'entry', limit: 1 })).toThrow(
        'Search document corrupted for entry: entry-1',
      );
    } finally {
      database.close();
    }
  });

  test('rejects missing or corrupted reading state even when the affected entry would not match', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    try {
      createFeedRepository(database.connection).createFeed(feed, [entry('entry-1', { title: 'unrelated' })], {
        validators: { etag: null, lastModified: null },
      });
      const repository = createSearchRepository(database.connection);

      database.connection.query('DELETE FROM entry_reading_states WHERE entry_id = ?').run('entry-1');
      expect(() => repository.search({ query: 'no-match', limit: 1 })).toThrow(
        'Reading state missing for entry: entry-1',
      );

      database.connection.run('PRAGMA ignore_check_constraints = ON');
      database.connection
        .query('INSERT INTO entry_reading_states (entry_id, read_at_ms) VALUES (?, ?)')
        .run('entry-1', -1);
      database.connection.run('PRAGMA ignore_check_constraints = OFF');
      expect(() => repository.search({ query: 'no-match', limit: 1 })).toThrow(
        'Reading state corrupted for entry: entry-1',
      );
    } finally {
      database.close();
    }
  });
});
