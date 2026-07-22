import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, test } from 'bun:test';

import { createDatabase } from './client';
import { createFeedRepository } from './feed-repository';
import { createFolderRepository } from './folder-repository';
import { FOLDER_EDITING_MIGRATION_ID, SCHEMA_MIGRATIONS, SCHEMA_MIGRATIONS_TABLE_SQL } from './schema';

describe('007 folder editing migration', () => {
  test('adds folder lookup indexes to an existing database without changing assignments and remains idempotent', () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-folder-editing-migration-'));
    const databasePath = join(directory, 'folders.sqlite');

    try {
      const legacy = createDatabase({ path: databasePath });
      legacy.connection.run(SCHEMA_MIGRATIONS_TABLE_SQL);
      for (const migration of SCHEMA_MIGRATIONS) {
        if (migration.id === FOLDER_EDITING_MIGRATION_ID) continue;
        const apply = legacy.connection.transaction(() => {
          for (const statement of migration.statements) legacy.connection.run(statement);
          legacy.connection
            .query('INSERT INTO schema_migrations (id, applied_at_ms) VALUES (?, ?)')
            .run(migration.id, 1);
        });
        apply();
      }
      const folderRepository = createFolderRepository(legacy.connection);
      const folder = folderRepository.createFolder({ parentId: null, name: 'Existing' }, 2);
      createFeedRepository(legacy.connection).createFeed(
        {
          id: 'feed-1',
          url: 'https://migration.example/feed.xml',
          siteUrl: null,
          title: 'Existing feed',
          description: null,
          format: 'rss',
          folderId: folder.id,
          lastCheckedAtMs: 2,
          lastSuccessfulAtMs: 2,
          lastHttpStatus: 200,
          consecutiveFailureCount: 0,
          lastError: null,
          entryCount: 0,
          createdAtMs: 2,
        },
        [],
        { validators: { etag: null, lastModified: null } },
      );
      legacy.close();

      const upgraded = createDatabase({ path: databasePath });
      upgraded.initialize();
      upgraded.initialize();
      const indexes = upgraded.connection
        .query<{ name: string }, []>("SELECT name FROM sqlite_schema WHERE type = 'index'")
        .all()
        .map((row) => row.name);
      expect(indexes).toContain('folders_parent_name_idx');
      expect(indexes).toContain('feeds_folder_idx');
      expect(createFolderRepository(upgraded.connection).listFolders()).toEqual([folder]);
      expect(createFeedRepository(upgraded.connection).getFeed('feed-1')?.folderId).toBe(folder.id);
      expect(
        upgraded.connection
          .query<{ count: number }, [string]>('SELECT COUNT(*) AS count FROM schema_migrations WHERE id = ?')
          .get(FOLDER_EDITING_MIGRATION_ID)?.count,
      ).toBe(1);
      upgraded.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
