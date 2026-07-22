export const INITIAL_SCHEMA_MIGRATION_ID = '001_repository_foundation';

export const SCHEMA_MIGRATIONS_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  id TEXT PRIMARY KEY,
  applied_at_ms INTEGER NOT NULL
);
`;

export const INITIAL_SCHEMA_SQL: readonly string[] = [];

export const FEED_SCHEMA_MIGRATION_ID = '002_feed_subscription';

export const FEED_SCHEMA_SQL: readonly string[] = [
  `
  CREATE TABLE feeds (
    id TEXT PRIMARY KEY,
    url TEXT NOT NULL UNIQUE,
    site_url TEXT,
    title TEXT NOT NULL,
    description TEXT,
    format TEXT NOT NULL CHECK (format IN ('rss', 'atom', 'json-feed')),
    last_checked_at_ms INTEGER NOT NULL,
    last_successful_at_ms INTEGER,
    last_error_code TEXT,
    last_error_message TEXT,
    last_error_at_ms INTEGER,
    created_at_ms INTEGER NOT NULL,
    CHECK (
      (last_error_code IS NULL AND last_error_message IS NULL AND last_error_at_ms IS NULL)
      OR
      (last_error_code IS NOT NULL AND last_error_message IS NOT NULL AND last_error_at_ms IS NOT NULL)
    )
  )
  `,
  `
  CREATE TABLE entries (
    id TEXT PRIMARY KEY,
    feed_id TEXT NOT NULL REFERENCES feeds(id) ON DELETE CASCADE,
    source_key TEXT NOT NULL,
    url TEXT,
    title TEXT NOT NULL,
    author TEXT,
    summary TEXT,
    content_html TEXT,
    content_text TEXT,
    published_at_ms INTEGER,
    updated_at_ms INTEGER,
    created_at_ms INTEGER NOT NULL,
    UNIQUE(feed_id, source_key)
  )
  `,
  'CREATE INDEX entries_feed_order_idx ON entries(feed_id, created_at_ms DESC, id DESC)',
];

export const OPML_FOLDER_SCHEMA_MIGRATION_ID = '003_opml_folders';

export const OPML_FOLDER_SCHEMA_SQL: readonly string[] = [
  `
  CREATE TABLE folders (
    id TEXT PRIMARY KEY,
    parent_id TEXT REFERENCES folders(id) ON DELETE RESTRICT,
    name TEXT NOT NULL,
    path_key TEXT NOT NULL UNIQUE,
    created_at_ms INTEGER NOT NULL
  )
  `,
  'ALTER TABLE feeds ADD COLUMN folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL',
];

export const FEED_FETCH_DIAGNOSTICS_MIGRATION_ID = '004_feed_fetch_diagnostics';

export const FEED_FETCH_DIAGNOSTICS_SQL: readonly string[] = [
  'ALTER TABLE feeds ADD COLUMN etag TEXT',
  'ALTER TABLE feeds ADD COLUMN last_modified TEXT',
  'ALTER TABLE feeds ADD COLUMN last_http_status INTEGER CHECK (last_http_status BETWEEN 100 AND 599)',
  'ALTER TABLE feeds ADD COLUMN consecutive_failure_count INTEGER NOT NULL DEFAULT 0 CHECK (consecutive_failure_count >= 0)',
];

export const ENTRY_READING_STATE_MIGRATION_ID = '005_entry_reading_state';

export const ENTRY_READING_STATE_SQL: readonly string[] = [
  `
  CREATE TABLE entry_reading_states (
    entry_id TEXT PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE,
    read_at_ms INTEGER CHECK (read_at_ms IS NULL OR read_at_ms >= 0)
  )
  `,
  `
  INSERT INTO entry_reading_states (entry_id, read_at_ms)
  SELECT id, created_at_ms FROM entries
  `,
];

export const FOLDER_EDITING_MIGRATION_ID = '007_folder_editing';

export const FOLDER_EDITING_SQL: readonly string[] = [
  'CREATE INDEX folders_parent_name_idx ON folders(parent_id, name)',
  'CREATE INDEX feeds_folder_idx ON feeds(folder_id)',
];

export type SchemaMigration = {
  id: string;
  statements: readonly string[];
};

export const SCHEMA_MIGRATIONS: readonly SchemaMigration[] = [
  { id: INITIAL_SCHEMA_MIGRATION_ID, statements: INITIAL_SCHEMA_SQL },
  { id: FEED_SCHEMA_MIGRATION_ID, statements: FEED_SCHEMA_SQL },
  { id: OPML_FOLDER_SCHEMA_MIGRATION_ID, statements: OPML_FOLDER_SCHEMA_SQL },
  { id: FEED_FETCH_DIAGNOSTICS_MIGRATION_ID, statements: FEED_FETCH_DIAGNOSTICS_SQL },
  { id: ENTRY_READING_STATE_MIGRATION_ID, statements: ENTRY_READING_STATE_SQL },
  { id: FOLDER_EDITING_MIGRATION_ID, statements: FOLDER_EDITING_SQL },
];
