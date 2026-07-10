export const INITIAL_SCHEMA_MIGRATION_ID = '001_repository_foundation';

export const SCHEMA_MIGRATIONS_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  id TEXT PRIMARY KEY,
  applied_at_ms INTEGER NOT NULL
);
`;

export const INITIAL_SCHEMA_SQL: readonly string[] = [];
