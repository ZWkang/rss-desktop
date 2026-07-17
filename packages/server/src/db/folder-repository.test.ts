import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, test } from 'bun:test';

import { createDatabase } from './client';
import { createFolderRepository, getOrCreateFolderPath } from './folder-repository';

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
});
