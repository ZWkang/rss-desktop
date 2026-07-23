import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

import { Database } from 'bun:sqlite';

import { SCHEMA_MIGRATIONS, SCHEMA_MIGRATIONS_TABLE_SQL, type SchemaMigration } from './schema';
import { materializeEntryRevisions } from '../revision/materializer';
import { materializeEntrySearchDocuments } from '../search/materializer';

export type CreateDatabaseOptions = {
  path: string;
};

export type AgentCollabDatabase = {
  path: string;
  connection: Database;
  initialize: () => void;
  close: () => void;
};

type MigrationRow = {
  id: string;
};

export function createDatabase(options: CreateDatabaseOptions): AgentCollabDatabase {
  if (options.path.length === 0) {
    throw new Error('Database path is required');
  }

  ensureParentDirectory(options.path);

  const connection = new Database(options.path, { create: true, readwrite: true });
  connection.run('PRAGMA foreign_keys = ON');

  return {
    path: options.path,
    connection,
    initialize: () => initializeDatabase(connection),
    close: () => connection.close(),
  };
}

export function initializeDatabase(connection: Database): void {
  connection.run('PRAGMA foreign_keys = ON');
  connection.run(SCHEMA_MIGRATIONS_TABLE_SQL);

  const applyMigration = connection.transaction((migration: SchemaMigration, appliedAtMs: number): void => {
    for (const statement of migration.statements) {
      connection.run(statement);
    }

    connection
      .query<unknown, [string, number]>('INSERT INTO schema_migrations (id, applied_at_ms) VALUES (?, ?)')
      .run(migration.id, appliedAtMs);
  });

  for (const migration of SCHEMA_MIGRATIONS) {
    const appliedMigration = connection
      .query<MigrationRow, string>('SELECT id FROM schema_migrations WHERE id = ?')
      .get(migration.id);
    if (appliedMigration === null) {
      applyMigration(migration, Date.now());
    }
  }
  materializeEntryRevisions(connection);
  materializeEntrySearchDocuments(connection);
}

function ensureParentDirectory(databasePath: string): void {
  if (databasePath === ':memory:') {
    return;
  }

  const parentDirectory = dirname(databasePath);
  if (parentDirectory === '.' || parentDirectory.length === 0) {
    return;
  }

  mkdirSync(parentDirectory, { recursive: true });
}
