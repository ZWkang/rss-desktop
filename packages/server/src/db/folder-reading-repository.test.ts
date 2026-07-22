import type { Entry, Feed, ReadingScope } from '@agent-collab/contracts';
import { describe, expect, test } from 'bun:test';

import { createDatabase, type AgentCollabDatabase } from './client';
import { createFeedRepository } from './feed-repository';
import { createFolderRepository } from './folder-repository';
import { createReadingRepository, ReadingRepositoryError, type ReadingRepository } from './reading-repository';

type FolderReadingFixture = {
  database: AgentCollabDatabase;
  repository: ReadingRepository;
  scope: Extract<ReadingScope, { kind: 'folder' }>;
  emptyScope: Extract<ReadingScope, { kind: 'folder' }>;
};

function entry(id: string, feedId: string, createdAtMs: number): Entry {
  return {
    id,
    feedId,
    sourceKey: `key:${id}`,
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

function feed(id: string, folderId: string): Feed {
  return {
    id,
    url: `https://${id}.example/feed.xml`,
    siteUrl: null,
    title: id,
    description: null,
    format: 'rss',
    folderId,
    lastCheckedAtMs: 1,
    lastSuccessfulAtMs: 1,
    lastHttpStatus: 200,
    consecutiveFailureCount: 0,
    lastError: null,
    entryCount: 0,
    createdAtMs: 1,
  };
}

function seed(): FolderReadingFixture {
  const database = createDatabase({ path: ':memory:' });
  database.initialize();
  const folders = createFolderRepository(database.connection);
  const root = folders.createFolder({ parentId: null, name: 'Root' }, 1);
  const child = folders.createFolder({ parentId: root.id, name: 'Child' }, 2);
  const grandchild = folders.createFolder({ parentId: child.id, name: 'Grandchild' }, 3);
  const outside = folders.createFolder({ parentId: null, name: 'Outside' }, 4);
  const empty = folders.createFolder({ parentId: null, name: 'Empty' }, 5);

  const feeds = createFeedRepository(database.connection);
  feeds.createFeed(
    feed('feed-direct', root.id),
    [entry('direct-new', 'feed-direct', 400), entry('direct-old', 'feed-direct', 100)],
    { validators: { etag: null, lastModified: null } },
  );
  feeds.createFeed(feed('feed-child', child.id), [entry('child', 'feed-child', 300)], {
    validators: { etag: null, lastModified: null },
  });
  feeds.createFeed(feed('feed-grandchild', grandchild.id), [entry('grandchild', 'feed-grandchild', 200)], {
    validators: { etag: null, lastModified: null },
  });
  feeds.createFeed(feed('feed-outside', outside.id), [entry('outside', 'feed-outside', 500)], {
    validators: { etag: null, lastModified: null },
  });

  return {
    database,
    repository: createReadingRepository(database.connection),
    scope: { kind: 'folder', folderId: root.id },
    emptyScope: { kind: 'folder', folderId: empty.id },
  };
}

describe('recursive folder reading scope', () => {
  test('shares the same descendants across stable pages, unread count, preview, and commit', () => {
    const { database, repository, scope, emptyScope } = seed();
    try {
      repository.setReadState('child', 'mark-read', 450);

      const first = repository.listEntries({ scope, limit: 2 });
      expect(first.entries.map((item) => item.entry.id)).toEqual(['direct-new', 'child']);
      expect(first.nextCursor).not.toBeNull();
      const second = repository.listEntries({ scope, limit: 2, cursor: first.nextCursor ?? undefined });
      expect(second.entries.map((item) => item.entry.id)).toEqual(['grandchild', 'direct-old']);
      expect(second.nextCursor).toBeNull();

      expect(repository.getScopeUnreadCount(scope)).toEqual({ unreadCount: 3 });
      expect(repository.previewScopeCommand({ scope, command: 'mark-read' })).toEqual({ candidateCount: 3 });

      repository.setReadState('direct-old', 'mark-read', 500);
      expect(repository.commandScope({ scope, command: 'mark-read' }, 600)).toEqual({
        affectedCount: 2,
        counts: { inbox: 5, unread: 1 },
      });
      expect(
        repository.listEntries({ scope: { kind: 'unread' }, limit: 10 }).entries.map((item) => item.entry.id),
      ).toEqual(['outside']);

      expect(repository.listEntries({ scope: emptyScope, limit: 10 })).toEqual({ entries: [], nextCursor: null });
      expect(repository.getScopeUnreadCount(emptyScope)).toEqual({ unreadCount: 0 });
      expect(repository.previewScopeCommand({ scope: emptyScope, command: 'mark-read' })).toEqual({
        candidateCount: 0,
      });
      expect(repository.commandScope({ scope: emptyScope, command: 'mark-read' }, 700)).toEqual({
        affectedCount: 0,
        counts: { inbox: 5, unread: 1 },
      });
    } finally {
      database.close();
    }
  });

  test('rejects a missing folder consistently for page, count, preview, and commit', () => {
    const { database, repository } = seed();
    const scope = { kind: 'folder' as const, folderId: 'missing' };
    try {
      for (const operation of [
        () => repository.listEntries({ scope, limit: 10 }),
        () => repository.getScopeUnreadCount(scope),
        () => repository.previewScopeCommand({ scope, command: 'mark-read' }),
        () => repository.commandScope({ scope, command: 'mark-read' }, 600),
      ]) {
        expect(operation).toThrow(new ReadingRepositoryError('FOLDER_NOT_FOUND', 'Folder not found: missing'));
      }
    } finally {
      database.close();
    }
  });

  test('does not let a missing descendant reading state disappear from recursive operations', () => {
    const { database, repository, scope } = seed();
    try {
      database.connection.query("DELETE FROM entry_reading_states WHERE entry_id = 'grandchild'").run();
      expect(() => repository.listEntries({ scope, limit: 10 })).toThrow('Reading state missing for entry: grandchild');
      expect(() => repository.getScopeUnreadCount(scope)).toThrow('Reading state missing for entry: grandchild');
      expect(() => repository.previewScopeCommand({ scope, command: 'mark-read' })).toThrow(
        'Reading state missing for entry: grandchild',
      );
      expect(() => repository.commandScope({ scope, command: 'mark-read' }, 600)).toThrow(
        'Reading state missing for entry: grandchild',
      );
    } finally {
      database.close();
    }
  });

  test('uses the same scope primitive to exclude archived descendants when the 006 column is present', () => {
    const { database, scope } = seed();
    try {
      database.connection.run(
        'ALTER TABLE entry_reading_states ADD COLUMN archived_at_ms INTEGER CHECK (archived_at_ms IS NULL OR archived_at_ms >= 0)',
      );
      database.connection
        .query("UPDATE entry_reading_states SET archived_at_ms = 550 WHERE entry_id = 'grandchild'")
        .run();
      const repository = createReadingRepository(database.connection);

      expect(repository.listEntries({ scope, limit: 10 }).entries.map((item) => item.entry.id)).toEqual([
        'direct-new',
        'child',
        'direct-old',
      ]);
      expect(repository.getScopeUnreadCount(scope)).toEqual({ unreadCount: 3 });
      expect(repository.previewScopeCommand({ scope, command: 'mark-read' })).toEqual({ candidateCount: 3 });
      expect(repository.commandScope({ scope, command: 'mark-read' }, 600).affectedCount).toBe(3);
      expect(
        database.connection
          .query<{ read_at_ms: number | null }, []>(
            "SELECT read_at_ms FROM entry_reading_states WHERE entry_id = 'grandchild'",
          )
          .get()?.read_at_ms,
      ).toBeNull();
    } finally {
      database.close();
    }
  });
});
