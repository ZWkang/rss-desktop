import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

import { Database } from 'bun:sqlite';

import { INITIAL_SCHEMA_MIGRATION_ID, INITIAL_SCHEMA_SQL, SCHEMA_MIGRATIONS_TABLE_SQL } from './schema';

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

  const appliedMigration = connection
    .query<MigrationRow, string>('SELECT id FROM schema_migrations WHERE id = ?')
    .get(INITIAL_SCHEMA_MIGRATION_ID);
  if (appliedMigration !== null) {
    return;
  }

  const applyMigration = connection.transaction((migrationId: string, appliedAtMs: number): void => {
    for (const statement of INITIAL_SCHEMA_SQL) {
      connection.run(statement);
    }

    connection
      .query<unknown, [string, number]>('INSERT INTO schema_migrations (id, applied_at_ms) VALUES (?, ?)')
      .run(migrationId, appliedAtMs);
  });

  applyMigration(INITIAL_SCHEMA_MIGRATION_ID, Date.now());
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
