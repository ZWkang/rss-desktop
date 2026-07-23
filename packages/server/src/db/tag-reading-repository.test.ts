import type { Entry, Feed } from '@agent-collab/contracts';
import { describe, expect, test } from 'bun:test';

import { createDatabase } from './client';
import { createFeedRepository } from './feed-repository';
import { createFolderRepository } from './folder-repository';
import { createReadingRepository, ReadingRepositoryError } from './reading-repository';
import { createTagRepository } from './tag-repository';

const feed = (id: string, folderId: string | null): Feed => ({
  id,
  url: `https://example.com/${id}.xml`,
  siteUrl: null,
  title: id,
  description: null,
  format: 'rss',
  folderId,
  lastCheckedAtMs: 10,
  lastSuccessfulAtMs: 10,
  lastHttpStatus: 200,
  consecutiveFailureCount: 0,
  lastError: null,
  entryCount: 0,
  createdAtMs: 10,
});

const entry = (id: string, feedId: string, createdAtMs: number): Entry => ({
  id,
  feedId,
  sourceKey: id,
  url: null,
  title: id,
  author: null,
  summary: null,
  contentHtml: null,
  contentText: null,
  publishedAtMs: null,
  updatedAtMs: null,
  createdAtMs,
});

describe('Reading Tag AND filters', () => {
  test('composes with all seven scopes, Folder recursion, archive semantics, and bound cursors', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    try {
      const folders = createFolderRepository(database.connection);
      const root = folders.createFolder({ parentId: null, name: 'Root' }, 1);
      const child = folders.createFolder({ parentId: root.id, name: 'Child' }, 2);
      const feedA = feed('feed-a', child.id);
      const feedB = feed('feed-b', null);
      const entryInbox = entry('entry-inbox', feedA.id, 110);
      const entryArchive = entry('entry-archive', feedA.id, 90);
      const entryLater = entry('entry-later', feedB.id, 110);
      const entriesA = [entryInbox, entryArchive];
      createFeedRepository(database.connection).createFeed({ ...feedA, entryCount: entriesA.length }, entriesA, {
        validators: { etag: null, lastModified: null },
      });
      createFeedRepository(database.connection).createFeed({ ...feedB, entryCount: 1 }, [entryLater], {
        validators: { etag: null, lastModified: null },
      });

      const tags = createTagRepository(database.connection);
      tags.createTag({ id: 'tag-a', name: 'A', normalizedName: 'a', nowMs: 20 });
      tags.createTag({ id: 'tag-b', name: 'B', normalizedName: 'b', nowMs: 20 });
      tags.commandEntryTags({
        entryIds: [entryInbox.id, entryArchive.id, entryLater.id],
        tagIds: ['tag-a', 'tag-b'],
        command: 'add',
        nowMs: 21,
      });

      const reading = createReadingRepository(database.connection);
      reading.setReadState(entryLater.id, 'mark-read', 30);
      reading.setReadState(entryLater.id, 'save-for-later', 31);
      reading.setReadState(entryArchive.id, 'star', 32);
      reading.setReadState(entryArchive.id, 'archive', 33);

      const tagIds = ['tag-a', 'tag-b'];
      const cases = [
        [{ kind: 'inbox' as const }, [entryLater.id, entryInbox.id]],
        [{ kind: 'unread' as const }, [entryInbox.id]],
        [{ kind: 'feed' as const, feedId: feedA.id }, [entryInbox.id]],
        [{ kind: 'folder' as const, folderId: root.id }, [entryInbox.id]],
        [{ kind: 'favorite' as const }, [entryArchive.id]],
        [{ kind: 'later' as const }, [entryLater.id]],
        [{ kind: 'archive' as const }, [entryArchive.id]],
      ] as const;
      for (const [scope, expectedIds] of cases) {
        expect(reading.listEntries({ scope, tagIds, limit: 10 }).entries.map((item) => item.entry.id)).toEqual([
          ...expectedIds,
        ]);
      }

      const first = reading.listEntries({ scope: { kind: 'inbox' }, tagIds, limit: 1 });
      expect(first.entries.map((item) => item.entry.id)).toEqual([entryLater.id]);
      expect(first.nextCursor).not.toBeNull();
      const second = reading.listEntries({
        scope: { kind: 'inbox' },
        tagIds: ['tag-b', 'tag-a'],
        limit: 1,
        cursor: first.nextCursor ?? undefined,
      });
      expect(second.entries.map((item) => item.entry.id)).toEqual([entryInbox.id]);
      expect(second.nextCursor).toBeNull();
      expect(() =>
        reading.listEntries({
          scope: { kind: 'inbox' },
          tagIds: ['tag-a'],
          limit: 1,
          cursor: first.nextCursor ?? undefined,
        }),
      ).toThrow(ReadingRepositoryError);
      expect(() =>
        reading.listEntries({
          scope: { kind: 'inbox' },
          limit: 1,
          cursor: first.nextCursor ?? undefined,
        }),
      ).toThrow(ReadingRepositoryError);
      expect(() => reading.listEntries({ scope: { kind: 'inbox' }, tagIds: ['missing-tag'], limit: 10 })).toThrow(
        'Tag not found: missing-tag',
      );

      expect(reading.listEntries({ scope: { kind: 'inbox' }, limit: 10 }).entries.map((item) => item.entry.id)).toEqual(
        [entryLater.id, entryInbox.id],
      );
      expect(reading.getCounts()).toEqual({ inbox: 2, unread: 1, favorite: 1, later: 1, archive: 1 });
      expect(reading.getReadingScopePosition({ kind: 'inbox' })).toBeNull();
    } finally {
      database.close();
    }
  });
});
