import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Entry, Feed, ReadingScope } from '@agent-collab/contracts';
import { describe, expect, test } from 'bun:test';

import { createDatabase } from './client';
import { createFeedRepository } from './feed-repository';
import { createReadingRepository, ReadingRepositoryError } from './reading-repository';

const FEED: Feed = {
  id: 'feed-1',
  url: 'https://example.com/feed.xml',
  siteUrl: null,
  title: 'Feed',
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
const SECOND_FEED: Feed = {
  ...FEED,
  id: 'feed-2',
  url: 'https://second.example.com/feed.xml',
  title: 'Second Feed',
};

function entry(id: string, createdAtMs: number): Entry {
  return {
    id,
    feedId: FEED.id,
    sourceKey: id,
    url: null,
    title: id,
    author: null,
    summary: null,
    contentHtml: null,
    contentText: id,
    publishedAtMs: null,
    updatedAtMs: null,
    createdAtMs,
  };
}

describe('reading position repository', () => {
  test('persists isolated entry and scope positions across a real SQLite reopen', () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-reading-position-'));
    const path = join(directory, 'reader.sqlite');
    const scopes: ReadingScope[] = [
      { kind: 'inbox' },
      { kind: 'unread' },
      { kind: 'favorite' },
      { kind: 'later' },
      { kind: 'archive' },
      { kind: 'feed', feedId: FEED.id },
      { kind: 'folder', folderId: 'folder-1' },
    ];

    try {
      const first = createDatabase({ path });
      first.initialize();
      first.connection
        .query('INSERT INTO folders (id, parent_id, name, path_key, created_at_ms) VALUES (?, ?, ?, ?, ?)')
        .run('folder-1', null, 'Folder', '["Folder"]', 1);
      first.connection
        .query('INSERT INTO folders (id, parent_id, name, path_key, created_at_ms) VALUES (?, ?, ?, ?, ?)')
        .run('folder-2', null, 'Second Folder', '["Second Folder"]', 2);
      createFeedRepository(first.connection).createFeed(
        { ...FEED, folderId: 'folder-1' },
        [entry('entry-2', 20), entry('entry-1', 10)],
        { validators: { etag: null, lastModified: null } },
      );
      createFeedRepository(first.connection).createFeed(
        { ...SECOND_FEED, folderId: 'folder-2' },
        [{ ...entry('entry-3', 30), feedId: SECOND_FEED.id }],
        { validators: { etag: null, lastModified: null } },
      );
      const positions = createReadingRepository(first.connection);

      expect(positions.getEntryReadingPosition('entry-1')).toBeNull();
      expect(positions.saveEntryReadingPosition('entry-1', 0.4, 100)).toEqual({
        entryId: 'entry-1',
        progress: 0.4,
        updatedAtMs: 100,
      });
      expect(positions.saveEntryReadingPosition('entry-1', 0.4, 200).updatedAtMs).toBe(100);
      expect(positions.saveEntryReadingPosition('entry-1', 0.75, 300).updatedAtMs).toBe(300);

      for (const [index, scope] of scopes.entries()) {
        expect(positions.saveReadingScopePosition(scope, 'entry-1', 400 + index)).toMatchObject({
          scope,
          anchorEntryId: 'entry-1',
        });
      }
      expect(positions.saveReadingScopePosition({ kind: 'inbox' }, 'entry-1', 999).updatedAtMs).toBe(400);
      positions.saveReadingScopePosition({ kind: 'feed', feedId: SECOND_FEED.id }, 'entry-3', 500);
      positions.saveReadingScopePosition({ kind: 'folder', folderId: 'folder-2' }, 'entry-3', 501);
      first.close();

      const reopened = createDatabase({ path });
      reopened.initialize();
      const restored = createReadingRepository(reopened.connection);
      expect(restored.getEntryReadingPosition('entry-1')).toEqual({
        entryId: 'entry-1',
        progress: 0.75,
        updatedAtMs: 300,
      });
      for (const [index, scope] of scopes.entries()) {
        expect(restored.getReadingScopePosition(scope)).toEqual({
          scope,
          anchorEntryId: 'entry-1',
          updatedAtMs: 400 + index,
        });
      }
      expect(restored.getReadingScopePosition({ kind: 'feed', feedId: SECOND_FEED.id })).toMatchObject({
        anchorEntryId: 'entry-3',
        updatedAtMs: 500,
      });
      expect(restored.getReadingScopePosition({ kind: 'folder', folderId: 'folder-2' })).toMatchObject({
        anchorEntryId: 'entry-3',
        updatedAtMs: 501,
      });

      expect(() => restored.saveEntryReadingPosition('missing', 0.5, 1)).toThrow(
        new ReadingRepositoryError('ENTRY_NOT_FOUND', 'Entry not found: missing'),
      );
      expect(() => restored.getReadingScopePosition({ kind: 'feed', feedId: 'missing' })).toThrow(
        new ReadingRepositoryError('FEED_NOT_FOUND', 'Feed not found: missing'),
      );
      reopened.connection.query('DELETE FROM entries WHERE id = ?').run('entry-1');
      expect(
        reopened.connection
          .query<{ count: number }, []>(
            "SELECT COUNT(*) AS count FROM entry_reading_positions WHERE entry_id = 'entry-1'",
          )
          .get()?.count,
      ).toBe(0);
      expect(restored.getReadingScopePosition({ kind: 'inbox' })).toBeNull();
      reopened.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('returns a stable older window around an anchor and explicit unavailable after it leaves a filter', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    database.connection
      .query('INSERT INTO folders (id, parent_id, name, path_key, created_at_ms) VALUES (?, ?, ?, ?, ?)')
      .run('folder-1', null, 'Folder', '["Folder"]', 1);
    const feed = { ...FEED, folderId: 'folder-1' };
    const feeds = createFeedRepository(database.connection);
    feeds.createFeed(
      feed,
      [entry('entry-anchor-b', 20), entry('entry-anchor-a', 20), entry('entry-old', 10), entry('entry-oldest', 5)],
      { validators: { etag: null, lastModified: null } },
    );
    const repository = createReadingRepository(database.connection);

    try {
      repository.saveEntryReadingPosition('entry-anchor-b', 0.5, 100);
      repository.saveReadingScopePosition({ kind: 'inbox' }, 'entry-anchor-b', 101);
      repository.setReadState('entry-anchor-b', 'star', 30);
      repository.setReadState('entry-anchor-a', 'save-for-later', 31);
      repository.setReadState('entry-old', 'archive', 32);
      feeds.recordSuccessfulFetch({ ...feed, lastCheckedAtMs: 40, lastSuccessfulAtMs: 40 }, [entry('entry-new', 30)], {
        etag: null,
        lastModified: null,
      });

      expect(repository.getEntryReadingPosition('entry-anchor-b')).toMatchObject({ progress: 0.5, updatedAtMs: 100 });
      expect(repository.getReadingScopePosition({ kind: 'inbox' })).toMatchObject({
        anchorEntryId: 'entry-anchor-b',
        updatedAtMs: 101,
      });
      const window = repository.getReadingAnchorWindow({
        scope: { kind: 'inbox' },
        anchorEntryId: 'entry-anchor-b',
        limit: 2,
      });
      expect(window).toMatchObject({
        status: 'available',
        anchorEntryId: 'entry-anchor-b',
        hasNewerEntries: true,
      });
      if (window.status !== 'available') throw new Error('Expected an available window');
      expect(window.entries.map((item) => item.entry.id)).toEqual(['entry-anchor-b', 'entry-anchor-a']);
      expect(window.nextCursor).not.toBeNull();

      for (const [scope, anchorEntryId] of [
        [{ kind: 'inbox' }, 'entry-anchor-b'],
        [{ kind: 'unread' }, 'entry-anchor-b'],
        [{ kind: 'favorite' }, 'entry-anchor-b'],
        [{ kind: 'later' }, 'entry-anchor-a'],
        [{ kind: 'archive' }, 'entry-old'],
        [{ kind: 'feed', feedId: FEED.id }, 'entry-anchor-b'],
        [{ kind: 'folder', folderId: 'folder-1' }, 'entry-anchor-b'],
      ] satisfies [ReadingScope, string][]) {
        expect(repository.getReadingAnchorWindow({ scope, anchorEntryId, limit: 10 })).toMatchObject({
          status: 'available',
          anchorEntryId,
        });
      }

      repository.setReadState('entry-anchor-b', 'mark-read', 40);
      expect(
        repository.getReadingAnchorWindow({
          scope: { kind: 'unread' },
          anchorEntryId: 'entry-anchor-b',
          limit: 2,
        }),
      ).toEqual({ status: 'unavailable', anchorEntryId: 'entry-anchor-b' });
      expect(() =>
        repository.getReadingAnchorWindow({
          scope: { kind: 'inbox' },
          anchorEntryId: 'missing',
          limit: 2,
        }),
      ).toThrow(new ReadingRepositoryError('ENTRY_NOT_FOUND', 'Entry not found: missing'));
    } finally {
      database.close();
    }
  });
});
