import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, test } from 'bun:test';

import { readAdvancedSearchIndexState } from '../advanced-search/generation-state';
import { createDatabase } from './client';
import { createFeedRepository } from './feed-repository';
import { createFolderRepository, FolderRepositoryError, getOrCreateFolderPath } from './folder-repository';

describe('folder repository', () => {
  test('creates nested folder paths and reuses them for the same path', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const repository = createFolderRepository(database.connection);

    try {
      const first = repository.getOrCreateFolderPath(['Tech', 'Nested']);
      const second = repository.getOrCreateFolderPath(['Tech', 'Nested']);
      expect(first).not.toBeNull();
      expect(second).toBe(first);

      const folders = repository.listFolders();
      expect(folders.map((folder) => folder.name).sort()).toEqual(['Nested', 'Tech']);
      const tech = folders.find((folder) => folder.name === 'Tech');
      const nested = folders.find((folder) => folder.name === 'Nested');
      expect(tech?.parentId).toBeNull();
      expect(nested?.parentId).toBe(tech?.id ?? null);
      expect(nested?.id).toBe(first ?? '');
    } finally {
      database.close();
    }
  });

  test('keeps same folder name distinct under different parents', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const repository = createFolderRepository(database.connection);

    try {
      const underTech = repository.getOrCreateFolderPath(['Tech', 'News']);
      const underLife = repository.getOrCreateFolderPath(['Life', 'News']);
      expect(underTech).not.toBe(underLife);
      expect(repository.listFolders().filter((folder) => folder.name === 'News')).toHaveLength(2);
    } finally {
      database.close();
    }
  });

  test('returns null for an empty path and creates no folder', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const repository = createFolderRepository(database.connection);

    try {
      expect(repository.getOrCreateFolderPath([])).toBeNull();
      expect(repository.listFolders()).toEqual([]);
    } finally {
      database.close();
    }
  });

  test('rejects unnormalized folder segments before writing anything', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const repository = createFolderRepository(database.connection);

    try {
      expect(() => repository.getOrCreateFolderPath([' Tech '])).toThrow('leading or trailing whitespace');
      expect(() => repository.getOrCreateFolderPath(['   '])).toThrow();
      expect(repository.listFolders()).toEqual([]);
    } finally {
      database.close();
    }
  });

  test('creates an imported folder path set atomically', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const repository = createFolderRepository(database.connection);

    try {
      expect(() => repository.getOrCreateFolderPaths([['Created'], [' Invalid ']])).toThrow(
        'leading or trailing whitespace',
      );
      expect(repository.listFolders()).toEqual([]);

      repository.getOrCreateFolderPaths([['Created'], ['Created', 'Nested']]);
      expect(
        repository
          .listFolders()
          .map((folder) => folder.name)
          .toSorted(),
      ).toEqual(['Created', 'Nested']);
    } finally {
      database.close();
    }
  });

  test('persists a stable hierarchy after reopening the file', () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-folder-repository-'));
    const databasePath = join(directory, 'folders.sqlite');

    try {
      const first = createDatabase({ path: databasePath });
      first.initialize();
      const firstRepository = createFolderRepository(first.connection);
      firstRepository.getOrCreateFolderPath(['Tech', 'Nested']);
      const before = firstRepository.listFolders();
      first.close();

      const reopened = createDatabase({ path: databasePath });
      reopened.initialize();
      const reopenedRepository = createFolderRepository(reopened.connection);
      expect(reopenedRepository.listFolders()).toEqual(before);
      reopened.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('shares the get-or-create helper across an existing connection transaction', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();

    try {
      const insert = database.connection.transaction((): string | null =>
        getOrCreateFolderPath(database.connection, ['A', 'B'], 1_000),
      );
      const folderId = insert();
      expect(folderId).not.toBeNull();
      const repository = createFolderRepository(database.connection);
      expect(
        repository
          .listFolders()
          .map((folder) => folder.name)
          .sort(),
      ).toEqual(['A', 'B']);
    } finally {
      database.close();
    }
  });

  test('rejects a cyclic hierarchy instead of hiding its folders from consumers', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const repository = createFolderRepository(database.connection);

    try {
      repository.getOrCreateFolderPath(['Parent', 'Child']);
      const folders = repository.listFolders();
      const parent = folders.find((folder) => folder.name === 'Parent');
      const child = folders.find((folder) => folder.name === 'Child');
      database.connection.query('UPDATE folders SET parent_id = ? WHERE id = ?').run(child?.id ?? '', parent?.id ?? '');

      expect(() => repository.listFolders()).toThrow('folder hierarchy contains a cycle');
    } finally {
      database.close();
    }
  });

  test('rejects a missing parent instead of promoting the folder to the root', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const repository = createFolderRepository(database.connection);

    try {
      const folderId = repository.getOrCreateFolderPath(['Orphan']);
      database.connection.run('PRAGMA foreign_keys = OFF');
      database.connection.query('UPDATE folders SET parent_id = ? WHERE id = ?').run('missing-parent', folderId ?? '');
      database.connection.run('PRAGMA foreign_keys = ON');

      expect(() => repository.listFolders()).toThrow('folder references a missing parent');
    } finally {
      database.close();
    }
  });

  test('rejects a corrupted same-parent duplicate name before running mutations', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const repository = createFolderRepository(database.connection);

    try {
      const parentId = repository.getOrCreateFolderPath(['Parent']);
      repository.getOrCreateFolderPath(['Parent', 'Duplicate']);
      database.connection
        .query('INSERT INTO folders (id, parent_id, name, path_key, created_at_ms) VALUES (?, ?, ?, ?, ?)')
        .run('corrupt-duplicate', parentId, 'Duplicate', '["corrupt-path-key"]', 2);

      expect(() => repository.listFolders()).toThrow(
        new FolderRepositoryError(
          'FOLDER_NAME_CONFLICT',
          'Folder hierarchy contains duplicate names under the same parent',
        ),
      );
    } finally {
      database.close();
    }
  });

  test('restricts parent deletion and clears a feed assignment when a leaf folder is deleted', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const repository = createFolderRepository(database.connection);

    try {
      const childId = repository.getOrCreateFolderPath(['Parent', 'Child']);
      const parent = repository.listFolders().find((folder) => folder.name === 'Parent');
      database.connection
        .query(
          `INSERT INTO feeds (
            id, url, site_url, title, description, format, folder_id,
            last_checked_at_ms, last_successful_at_ms,
            last_error_code, last_error_message, last_error_at_ms, created_at_ms
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          'folder-feed',
          'https://folder.example/feed.xml',
          null,
          'Folder Feed',
          null,
          'rss',
          childId,
          1,
          1,
          null,
          null,
          null,
          1,
        );

      expect(() => database.connection.query('DELETE FROM folders WHERE id = ?').run(parent?.id ?? '')).toThrow();
      database.connection.query('DELETE FROM folders WHERE id = ?').run(childId ?? '');
      expect(
        database.connection
          .query<{ folder_id: string | null }, []>("SELECT folder_id FROM feeds WHERE id = 'folder-feed'")
          .get()?.folder_id,
      ).toBeNull();
    } finally {
      database.close();
    }
  });

  test('creates root and child folders and rejects same-parent name conflicts without writing', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const repository = createFolderRepository(database.connection);

    try {
      const root = repository.createFolder({ parentId: null, name: 'Root' }, 10);
      const child = repository.createFolder({ parentId: root.id, name: 'Child' }, 20);
      expect(root).toMatchObject({ parentId: null, name: 'Root', createdAtMs: 10 });
      expect(child).toMatchObject({ parentId: root.id, name: 'Child', createdAtMs: 20 });

      expect(() => repository.createFolder({ parentId: root.id, name: 'Child' }, 30)).toThrow(
        new FolderRepositoryError('FOLDER_NAME_CONFLICT', 'Folder name already exists under the target parent'),
      );
      expect(() => repository.createFolder({ parentId: 'missing', name: 'Orphan' }, 30)).toThrow(
        new FolderRepositoryError('FOLDER_PARENT_NOT_FOUND', 'Parent folder not found: missing'),
      );
      expect(repository.listFolders()).toHaveLength(2);
    } finally {
      database.close();
    }
  });

  test('renames and moves complete subtrees while recalculating every path key', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const repository = createFolderRepository(database.connection);

    try {
      const source = repository.createFolder({ parentId: null, name: 'Source' }, 1);
      const child = repository.createFolder({ parentId: source.id, name: 'Child' }, 2);
      const leaf = repository.createFolder({ parentId: child.id, name: 'Leaf' }, 3);
      const target = repository.createFolder({ parentId: null, name: 'Target' }, 4);

      expect(repository.renameFolder({ folderId: source.id, name: 'Renamed' })).toMatchObject({
        id: source.id,
        name: 'Renamed',
      });
      expect(repository.moveFolder({ folderId: source.id, parentId: target.id })).toMatchObject({
        id: source.id,
        parentId: target.id,
      });

      expect(rawFolderPaths(database.connection)).toEqual({
        [target.id]: ['Target'],
        [source.id]: ['Target', 'Renamed'],
        [child.id]: ['Target', 'Renamed', 'Child'],
        [leaf.id]: ['Target', 'Renamed', 'Child', 'Leaf'],
      });
    } finally {
      database.close();
    }
  });

  test('bumps search facts only when feed or folder membership really changes', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const repository = createFolderRepository(database.connection);

    try {
      const source = repository.createFolder({ parentId: null, name: 'Source' }, 1);
      const child = repository.createFolder({ parentId: source.id, name: 'Child' }, 2);
      const target = repository.createFolder({ parentId: null, name: 'Target' }, 3);
      database.connection
        .query(
          `INSERT INTO feeds (
            id, url, site_url, title, description, format, folder_id,
            last_checked_at_ms, last_successful_at_ms,
            last_error_code, last_error_message, last_error_at_ms, created_at_ms
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          'moving-feed',
          'https://moving.example/feed.xml',
          null,
          'Moving Feed',
          null,
          'rss',
          null,
          1,
          1,
          null,
          null,
          null,
          1,
        );

      expect(readAdvancedSearchIndexState(database.connection).fact_revision).toBe(0);
      repository.moveFolder({ folderId: child.id, parentId: target.id });
      expect(readAdvancedSearchIndexState(database.connection).fact_revision).toBe(1);
      repository.moveFolder({ folderId: child.id, parentId: target.id });
      expect(readAdvancedSearchIndexState(database.connection).fact_revision).toBe(1);

      repository.moveFeedToFolder({ feedId: 'moving-feed', folderId: child.id });
      expect(readAdvancedSearchIndexState(database.connection).fact_revision).toBe(2);
      repository.moveFeedToFolder({ feedId: 'moving-feed', folderId: child.id });
      expect(readAdvancedSearchIndexState(database.connection).fact_revision).toBe(2);
      expect(readAdvancedSearchIndexState(database.connection).document_revision).toBe(0);
    } finally {
      database.close();
    }
  });

  test('rejects cyclic moves and destination conflicts with no database change', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const repository = createFolderRepository(database.connection);

    try {
      const parent = repository.createFolder({ parentId: null, name: 'Parent' }, 1);
      const child = repository.createFolder({ parentId: parent.id, name: 'Child' }, 2);
      const destination = repository.createFolder({ parentId: null, name: 'Destination' }, 3);
      repository.createFolder({ parentId: destination.id, name: 'Parent' }, 4);
      const before = repository.listFolders();

      expect(() => repository.moveFolder({ folderId: parent.id, parentId: child.id })).toThrow(
        new FolderRepositoryError('FOLDER_MOVE_CYCLE', 'Folder cannot be moved into itself or its descendants'),
      );
      expect(() => repository.moveFolder({ folderId: parent.id, parentId: destination.id })).toThrow(
        new FolderRepositoryError('FOLDER_NAME_CONFLICT', 'Folder name already exists under the target parent'),
      );
      expect(repository.listFolders()).toEqual(before);
      expect(rawFolderPaths(database.connection)[child.id]).toEqual(['Parent', 'Child']);
    } finally {
      database.close();
    }
  });

  test('rolls back temporary subtree keys and parent changes when final rekey fails', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const repository = createFolderRepository(database.connection);

    try {
      const source = repository.createFolder({ parentId: null, name: 'Source' }, 1);
      const child = repository.createFolder({ parentId: source.id, name: 'Child' }, 2);
      const target = repository.createFolder({ parentId: null, name: 'Target' }, 3);
      database.connection.run(`
        CREATE TRIGGER reject_final_folder_path
        BEFORE UPDATE OF path_key ON folders
        WHEN NEW.path_key = '["Target","Source","Child"]'
        BEGIN
          SELECT RAISE(ABORT, 'blocked final folder path');
        END
      `);

      expect(() => repository.moveFolder({ folderId: source.id, parentId: target.id })).toThrow(
        'blocked final folder path',
      );
      expect(repository.listFolders().find((folder) => folder.id === source.id)?.parentId).toBeNull();
      expect(rawFolderPaths(database.connection)[source.id]).toEqual(['Source']);
      expect(rawFolderPaths(database.connection)[child.id]).toEqual(['Source', 'Child']);
    } finally {
      database.close();
    }
  });

  test('rejects non-empty deletion with direct blocker counts and deletes only an empty folder', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const repository = createFolderRepository(database.connection);

    try {
      const parent = repository.createFolder({ parentId: null, name: 'Parent' }, 1);
      const child = repository.createFolder({ parentId: parent.id, name: 'Child' }, 2);
      createFeed(database.connection, 'feed-1', parent.id);

      const error = captureFolderError(() => repository.deleteFolder(parent.id));
      expect(error).toMatchObject({
        code: 'FOLDER_NOT_EMPTY',
        directFeedCount: 1,
        directChildFolderCount: 1,
      });
      expect(repository.listFolders().some((folder) => folder.id === parent.id)).toBe(true);

      expect(repository.deleteFolder(child.id)).toEqual({ folderId: child.id });
      expect(captureFolderError(() => repository.deleteFolder(parent.id))).toMatchObject({
        code: 'FOLDER_NOT_EMPTY',
        directFeedCount: 1,
        directChildFolderCount: 0,
      });
      repository.moveFeedToFolder({ feedId: 'feed-1', folderId: null });
      expect(repository.deleteFolder(parent.id)).toEqual({ folderId: parent.id });

      const childOnly = repository.createFolder({ parentId: null, name: 'Child only' }, 3);
      repository.createFolder({ parentId: childOnly.id, name: 'Nested' }, 4);
      expect(captureFolderError(() => repository.deleteFolder(childOnly.id))).toMatchObject({
        code: 'FOLDER_NOT_EMPTY',
        directFeedCount: 0,
        directChildFolderCount: 1,
      });
      repository.deleteFolder(repository.listFolders().find((folder) => folder.name === 'Nested')?.id ?? '');
      repository.deleteFolder(childOnly.id);
      expect(repository.listFolders()).toEqual([]);
    } finally {
      database.close();
    }
  });

  test('moves a feed to a folder and root while rejecting missing feeds and targets', () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const repository = createFolderRepository(database.connection);

    try {
      const folder = repository.createFolder({ parentId: null, name: 'Folder' }, 1);
      createFeed(database.connection, 'feed-1', null);

      expect(repository.moveFeedToFolder({ feedId: 'feed-1', folderId: folder.id })).toEqual({
        feedId: 'feed-1',
        folderId: folder.id,
      });
      expect(repository.moveFeedToFolder({ feedId: 'feed-1', folderId: null })).toEqual({
        feedId: 'feed-1',
        folderId: null,
      });
      expect(() => repository.moveFeedToFolder({ feedId: 'missing', folderId: null })).toThrow(
        new FolderRepositoryError('FEED_NOT_FOUND', 'Feed not found: missing'),
      );
      expect(() => repository.moveFeedToFolder({ feedId: 'feed-1', folderId: 'missing' })).toThrow(
        new FolderRepositoryError('FOLDER_NOT_FOUND', 'Folder not found: missing'),
      );
      expect(repository.moveFeedToFolder({ feedId: 'feed-1', folderId: null })).toEqual({
        feedId: 'feed-1',
        folderId: null,
      });
    } finally {
      database.close();
    }
  });

  test('persists renamed and moved subtrees plus feed placement after reopening', () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-folder-mutations-'));
    const databasePath = join(directory, 'folders.sqlite');

    try {
      const first = createDatabase({ path: databasePath });
      first.initialize();
      const repository = createFolderRepository(first.connection);
      const target = repository.createFolder({ parentId: null, name: 'Target' }, 1);
      const source = repository.createFolder({ parentId: null, name: 'Source' }, 2);
      const child = repository.createFolder({ parentId: source.id, name: 'Child' }, 3);
      createFeed(first.connection, 'feed-1', null);
      repository.renameFolder({ folderId: source.id, name: 'Renamed' });
      repository.moveFolder({ folderId: source.id, parentId: target.id });
      repository.moveFeedToFolder({ feedId: 'feed-1', folderId: child.id });
      first.close();

      const reopened = createDatabase({ path: databasePath });
      reopened.initialize();
      const reopenedRepository = createFolderRepository(reopened.connection);
      expect(rawFolderPaths(reopened.connection)[child.id]).toEqual(['Target', 'Renamed', 'Child']);
      expect(createFeedRepository(reopened.connection).getFeed('feed-1')?.folderId).toBe(child.id);
      expect(reopenedRepository.listFolders()).toHaveLength(3);
      reopened.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

function rawFolderPaths(connection: import('bun:sqlite').Database): Record<string, string[]> {
  return Object.fromEntries(
    connection
      .query<{ id: string; path_key: string }, []>('SELECT id, path_key FROM folders ORDER BY id')
      .all()
      .map((row) => [row.id, JSON.parse(row.path_key) as string[]]),
  );
}

function createFeed(connection: import('bun:sqlite').Database, id: string, folderId: string | null): void {
  createFeedRepository(connection).createFeed(
    {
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
    },
    [],
    { validators: { etag: null, lastModified: null } },
  );
}

function captureFolderError(operation: () => unknown): FolderRepositoryError {
  try {
    operation();
  } catch (error) {
    if (error instanceof FolderRepositoryError) return error;
    throw error;
  }
  throw new Error('Expected folder repository operation to fail');
}
