import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, test } from 'bun:test';

import { createDatabase } from './client';

type SqliteNameRow = { name: string };
type ForeignKeysRow = { foreign_keys: number };
type CountRow = { count: number };

describe('createDatabase', () => {
  test('applies the migration harness and feed schema exactly once', () => {
    const database = createDatabase({ path: ':memory:' });

    try {
      database.initialize();
      database.initialize();

      const tables = database.connection
        .query<SqliteNameRow, []>("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name")
        .all();
      const migrationCount = database.connection
        .query<CountRow, []>('SELECT COUNT(*) AS count FROM schema_migrations')
        .get();

      expect(tables.map((table) => table.name)).toEqual(['entries', 'feeds', 'schema_migrations']);
      expect(migrationCount?.count).toBe(2);
    } finally {
      database.close();
    }
  });

  test('enables SQLite foreign key enforcement', () => {
    const database = createDatabase({ path: ':memory:' });

    try {
      const pragma = database.connection.query<ForeignKeysRow, []>('PRAGMA foreign_keys').get();
      expect(pragma?.foreign_keys).toBe(1);
    } finally {
      database.close();
    }
  });

  test('creates parent directories for file databases', () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-server-path-test-'));
    const databasePath = join(directory, 'nested', 'control-plane.sqlite');
    const database = createDatabase({ path: databasePath });

    try {
      database.initialize();
      expect(existsSync(databasePath)).toBe(true);
    } finally {
      database.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('rejects an empty database path', () => {
    expect(() => createDatabase({ path: '' })).toThrow('Database path is required');
  });
});
