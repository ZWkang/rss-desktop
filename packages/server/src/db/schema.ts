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

export const READING_COLLECTIONS_MIGRATION_ID = '006_reading_collections';

export const READING_COLLECTIONS_SQL: readonly string[] = [
  'ALTER TABLE entry_reading_states ADD COLUMN starred_at_ms INTEGER CHECK (starred_at_ms IS NULL OR starred_at_ms >= 0)',
  'ALTER TABLE entry_reading_states ADD COLUMN saved_for_later_at_ms INTEGER CHECK (saved_for_later_at_ms IS NULL OR saved_for_later_at_ms >= 0)',
  'ALTER TABLE entry_reading_states ADD COLUMN archived_at_ms INTEGER CHECK (archived_at_ms IS NULL OR archived_at_ms >= 0)',
  `CREATE INDEX entry_reading_states_starred_order_idx
   ON entry_reading_states(starred_at_ms DESC, entry_id DESC)
   WHERE starred_at_ms IS NOT NULL`,
  `CREATE INDEX entry_reading_states_later_order_idx
   ON entry_reading_states(saved_for_later_at_ms DESC, entry_id DESC)
   WHERE saved_for_later_at_ms IS NOT NULL`,
  `CREATE INDEX entry_reading_states_archived_order_idx
   ON entry_reading_states(archived_at_ms DESC, entry_id DESC)
   WHERE archived_at_ms IS NOT NULL`,
  `CREATE INDEX entry_reading_states_unarchived_read_idx
   ON entry_reading_states(read_at_ms, entry_id)
   WHERE archived_at_ms IS NULL`,
];

export const FOLDER_EDITING_MIGRATION_ID = '007_folder_editing';

export const FOLDER_EDITING_SQL: readonly string[] = [
  'CREATE INDEX folders_parent_name_idx ON folders(parent_id, name)',
  'CREATE INDEX feeds_folder_idx ON feeds(folder_id)',
];

export const READING_POSITION_MIGRATION_ID = '008_reading_positions';

export const READING_POSITION_SQL: readonly string[] = [
  `
  CREATE TABLE entry_reading_positions (
    entry_id TEXT PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE,
    progress REAL NOT NULL CHECK (progress >= 0 AND progress <= 1),
    updated_at_ms INTEGER NOT NULL CHECK (updated_at_ms >= 0)
  )
  `,
  `
  CREATE TABLE reading_scope_positions (
    scope_key TEXT PRIMARY KEY,
    scope_kind TEXT NOT NULL CHECK (scope_kind IN ('inbox', 'unread', 'favorite', 'later', 'archive', 'feed', 'folder')),
    scope_ref_id TEXT,
    anchor_entry_id TEXT REFERENCES entries(id) ON DELETE SET NULL,
    updated_at_ms INTEGER NOT NULL CHECK (updated_at_ms >= 0),
    CHECK (
      (scope_kind IN ('feed', 'folder') AND scope_ref_id IS NOT NULL AND length(scope_ref_id) > 0)
      OR
      (scope_kind NOT IN ('feed', 'folder') AND scope_ref_id IS NULL)
    )
  )
  `,
];

export const ENTRY_SEARCH_DOCUMENT_MIGRATION_ID = '009_entry_search_documents';

export const ENTRY_SEARCH_DOCUMENT_SQL: readonly string[] = [
  `
  CREATE TABLE entry_search_documents (
    entry_id TEXT PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE,
    title_text TEXT NOT NULL,
    author_text TEXT NOT NULL,
    feed_title_text TEXT NOT NULL,
    summary_text TEXT NOT NULL,
    content_text TEXT NOT NULL,
    html_text TEXT NOT NULL
  )
  `,
];

export const ENTRY_REVISION_MIGRATION_ID = '010_entry_revisions';

export const ENTRY_REVISION_SQL: readonly string[] = [
  `
  CREATE TABLE entry_revisions (
    id TEXT PRIMARY KEY,
    entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
    sequence_no INTEGER NOT NULL CHECK (sequence_no >= 1),
    content_hash TEXT NOT NULL CHECK (
      length(content_hash) = 64
      AND content_hash NOT GLOB '*[^0-9a-f]*'
    ),
    source_kind TEXT NOT NULL CHECK (source_kind = 'feed'),
    source_updated_at_ms INTEGER CHECK (source_updated_at_ms IS NULL OR source_updated_at_ms >= 0),
    discovered_at_ms INTEGER NOT NULL CHECK (discovered_at_ms >= 0),
    is_current INTEGER NOT NULL CHECK (is_current IN (0, 1)),
    url TEXT,
    title TEXT NOT NULL,
    author TEXT,
    summary TEXT,
    content_html TEXT,
    content_text TEXT,
    published_at_ms INTEGER,
    updated_at_ms INTEGER,
    UNIQUE(entry_id, sequence_no)
  )
  `,
  `
  CREATE UNIQUE INDEX entry_revisions_one_current_idx
    ON entry_revisions(entry_id)
    WHERE is_current = 1
  `,
  `
  CREATE INDEX entry_revisions_entry_order_idx
    ON entry_revisions(entry_id, sequence_no DESC, id DESC)
  `,
];

export const ENTRY_WEB_CONTENT_MIGRATION_ID = '011_entry_web_content';

export const ENTRY_WEB_CONTENT_SQL: readonly string[] = [
  `
  CREATE TABLE entry_content_snapshots (
    id TEXT PRIMARY KEY,
    entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
    base_revision_id TEXT NOT NULL REFERENCES entry_revisions(id) ON DELETE CASCADE,
    extractor_version TEXT NOT NULL CHECK (length(extractor_version) > 0),
    source_url TEXT NOT NULL CHECK (length(source_url) > 0),
    final_url TEXT NOT NULL CHECK (length(final_url) > 0),
    title TEXT,
    byline TEXT,
    excerpt TEXT,
    content_html TEXT NOT NULL CHECK (length(content_html) > 0),
    content_text TEXT NOT NULL CHECK (length(content_text) > 0),
    content_hash TEXT NOT NULL CHECK (
      length(content_hash) = 64
      AND content_hash NOT GLOB '*[^0-9a-f]*'
    ),
    extracted_at_ms INTEGER NOT NULL CHECK (extracted_at_ms >= 0),
    UNIQUE(base_revision_id, extractor_version, content_hash),
    UNIQUE(id, entry_id, base_revision_id)
  )
  `,
  `
  CREATE TABLE entry_content_extraction_states (
    base_revision_id TEXT PRIMARY KEY REFERENCES entry_revisions(id) ON DELETE CASCADE,
    entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('succeeded', 'failed')),
    last_extractor_version TEXT NOT NULL CHECK (length(last_extractor_version) > 0),
    last_attempted_at_ms INTEGER NOT NULL CHECK (last_attempted_at_ms >= 0),
    last_http_status INTEGER CHECK (last_http_status BETWEEN 100 AND 599),
    last_error_code TEXT,
    last_error_message TEXT,
    latest_snapshot_id TEXT,
    FOREIGN KEY (latest_snapshot_id, entry_id, base_revision_id)
      REFERENCES entry_content_snapshots(id, entry_id, base_revision_id),
    CHECK (
      (status = 'succeeded'
        AND last_error_code IS NULL
        AND last_error_message IS NULL
        AND latest_snapshot_id IS NOT NULL)
      OR
      (status = 'failed'
        AND last_error_code IS NOT NULL
        AND length(last_error_code) > 0
        AND last_error_message IS NOT NULL
        AND length(last_error_message) > 0)
    )
  )
  `,
  `
  CREATE INDEX entry_content_snapshots_entry_order_idx
    ON entry_content_snapshots(entry_id, extracted_at_ms DESC, id DESC)
  `,
  `
  CREATE INDEX entry_content_snapshots_revision_order_idx
    ON entry_content_snapshots(base_revision_id, extracted_at_ms DESC, id DESC)
  `,
  `
  CREATE TRIGGER entry_content_snapshots_revision_owner_insert
  BEFORE INSERT ON entry_content_snapshots
  WHEN NOT EXISTS (
    SELECT 1 FROM entry_revisions
    WHERE id = NEW.base_revision_id AND entry_id = NEW.entry_id
  )
  BEGIN
    SELECT RAISE(ABORT, 'entry content snapshot revision owner mismatch');
  END
  `,
  `
  CREATE TRIGGER entry_content_snapshots_revision_owner_update
  BEFORE UPDATE OF entry_id, base_revision_id ON entry_content_snapshots
  WHEN NOT EXISTS (
    SELECT 1 FROM entry_revisions
    WHERE id = NEW.base_revision_id AND entry_id = NEW.entry_id
  )
  BEGIN
    SELECT RAISE(ABORT, 'entry content snapshot revision owner mismatch');
  END
  `,
  `
  CREATE TRIGGER entry_content_states_revision_owner_insert
  BEFORE INSERT ON entry_content_extraction_states
  WHEN NOT EXISTS (
    SELECT 1 FROM entry_revisions
    WHERE id = NEW.base_revision_id AND entry_id = NEW.entry_id
  )
  BEGIN
    SELECT RAISE(ABORT, 'entry content state revision owner mismatch');
  END
  `,
  `
  CREATE TRIGGER entry_content_states_revision_owner_update
  BEFORE UPDATE OF entry_id, base_revision_id ON entry_content_extraction_states
  WHEN NOT EXISTS (
    SELECT 1 FROM entry_revisions
    WHERE id = NEW.base_revision_id AND entry_id = NEW.entry_id
  )
  BEGIN
    SELECT RAISE(ABORT, 'entry content state revision owner mismatch');
  END
  `,
];

export const TAG_ORGANIZATION_MIGRATION_ID = '012_tags_organization';

export const TAG_ORGANIZATION_SQL: readonly string[] = [
  `
  CREATE TABLE tags (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL CHECK (length(name) > 0),
    normalized_name TEXT NOT NULL UNIQUE CHECK (length(normalized_name) > 0),
    version INTEGER NOT NULL CHECK (version >= 1),
    created_at_ms INTEGER NOT NULL CHECK (created_at_ms >= 0),
    updated_at_ms INTEGER NOT NULL CHECK (updated_at_ms >= 0)
  )
  `,
  `
  CREATE TABLE entry_tag_assignments (
    entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
    tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE RESTRICT,
    assigned_at_ms INTEGER NOT NULL CHECK (assigned_at_ms >= 0),
    PRIMARY KEY (entry_id, tag_id)
  )
  `,
  `
  CREATE TABLE feed_default_tags (
    feed_id TEXT NOT NULL REFERENCES feeds(id) ON DELETE CASCADE,
    tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE RESTRICT,
    created_at_ms INTEGER NOT NULL CHECK (created_at_ms >= 0),
    PRIMARY KEY (feed_id, tag_id)
  )
  `,
  `
  CREATE INDEX entry_tag_assignments_tag_entry_idx
    ON entry_tag_assignments(tag_id, entry_id)
  `,
  `
  CREATE INDEX feed_default_tags_tag_feed_idx
    ON feed_default_tags(tag_id, feed_id)
  `,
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
  { id: READING_COLLECTIONS_MIGRATION_ID, statements: READING_COLLECTIONS_SQL },
  { id: FOLDER_EDITING_MIGRATION_ID, statements: FOLDER_EDITING_SQL },
  { id: READING_POSITION_MIGRATION_ID, statements: READING_POSITION_SQL },
  { id: ENTRY_SEARCH_DOCUMENT_MIGRATION_ID, statements: ENTRY_SEARCH_DOCUMENT_SQL },
  { id: ENTRY_REVISION_MIGRATION_ID, statements: ENTRY_REVISION_SQL },
  { id: ENTRY_WEB_CONTENT_MIGRATION_ID, statements: ENTRY_WEB_CONTENT_SQL },
  { id: TAG_ORGANIZATION_MIGRATION_ID, statements: TAG_ORGANIZATION_SQL },
];
