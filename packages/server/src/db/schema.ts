import { ADVANCED_SEARCH_CONFIG_HASH } from '../advanced-search/constants';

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

export const ADVANCED_SEARCH_MIGRATION_ID = '013_advanced_search';

export const ADVANCED_SEARCH_SQL: readonly string[] = [
  `
  CREATE TABLE entry_search_index_state (
    singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
    fact_revision INTEGER NOT NULL CHECK (fact_revision >= 0),
    document_revision INTEGER NOT NULL CHECK (document_revision >= 0),
    next_build_number INTEGER NOT NULL CHECK (next_build_number >= 1),
    active_lexical_build_generation TEXT,
    active_lexical_document_revision INTEGER CHECK (
      active_lexical_document_revision IS NULL OR active_lexical_document_revision >= 0
    ),
    target_lexical_build_generation TEXT,
    lexical_status TEXT NOT NULL CHECK (lexical_status IN ('building', 'ready', 'failed', 'unavailable')),
    lexical_error_code TEXT,
    lexical_error_message TEXT,
    lexical_error_request_id TEXT,
    active_semantic_build_generation TEXT,
    active_semantic_document_revision INTEGER CHECK (
      active_semantic_document_revision IS NULL OR active_semantic_document_revision >= 0
    ),
    target_semantic_build_generation TEXT,
    semantic_status TEXT NOT NULL CHECK (semantic_status IN ('building', 'ready', 'failed', 'unavailable')),
    semantic_error_code TEXT,
    semantic_error_message TEXT,
    semantic_error_request_id TEXT,
    config_hash TEXT NOT NULL CHECK (
      length(config_hash) = 64
      AND config_hash NOT GLOB '*[^0-9a-f]*'
    ),
    updated_at_ms INTEGER NOT NULL CHECK (updated_at_ms >= 0),
    CHECK (
      (lexical_status IN ('building', 'ready')
        AND lexical_error_code IS NULL
        AND lexical_error_message IS NULL
        AND lexical_error_request_id IS NULL)
      OR
      (lexical_status IN ('failed', 'unavailable')
        AND lexical_error_code IS NOT NULL
        AND length(lexical_error_code) > 0
        AND lexical_error_message IS NOT NULL
        AND length(lexical_error_message) > 0
        AND lexical_error_request_id IS NOT NULL
        AND length(lexical_error_request_id) > 0)
    ),
    CHECK (
      (semantic_status IN ('building', 'ready')
        AND semantic_error_code IS NULL
        AND semantic_error_message IS NULL
        AND semantic_error_request_id IS NULL)
      OR
      (semantic_status IN ('failed', 'unavailable')
        AND semantic_error_code IS NOT NULL
        AND length(semantic_error_code) > 0
        AND semantic_error_message IS NOT NULL
        AND length(semantic_error_message) > 0
        AND semantic_error_request_id IS NOT NULL
        AND length(semantic_error_request_id) > 0)
    ),
    CHECK (
      (lexical_status = 'ready'
        AND active_lexical_build_generation IS NOT NULL
        AND active_lexical_document_revision IS NOT NULL
        AND target_lexical_build_generation IS NULL)
      OR lexical_status <> 'ready'
    ),
    CHECK (
      (semantic_status = 'ready'
        AND active_semantic_build_generation IS NOT NULL
        AND active_semantic_document_revision IS NOT NULL
        AND target_semantic_build_generation IS NULL)
      OR semantic_status <> 'ready'
    )
  )
  `,
  `
  CREATE TABLE entry_search_dirty_entries (
    entry_id TEXT PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE,
    target_document_revision INTEGER NOT NULL CHECK (target_document_revision >= 1),
    reason TEXT NOT NULL CHECK (
      reason IN (
        'entry-created',
        'entry-revised',
        'effective-content-changed',
        'feed-title-changed',
        'tag-renamed',
        'tag-assignment-changed',
        'config-changed',
        'integrity-rebuild'
      )
    ),
    queued_at_ms INTEGER NOT NULL CHECK (queued_at_ms >= 0)
  )
  `,
  `
  CREATE TABLE entry_search_index_documents (
    build_generation TEXT NOT NULL,
    entry_id TEXT NOT NULL,
    base_revision_id TEXT NOT NULL,
    content_snapshot_id TEXT,
    content_kind TEXT NOT NULL CHECK (
      content_kind IN ('web', 'feed-html', 'feed-text', 'summary', 'metadata-only')
    ),
    source_hash TEXT NOT NULL CHECK (
      length(source_hash) = 64
      AND source_hash NOT GLOB '*[^0-9a-f]*'
    ),
    tag_ids_json TEXT NOT NULL CHECK (json_valid(tag_ids_json)),
    title_text TEXT NOT NULL,
    author_text TEXT NOT NULL,
    feed_title_text TEXT NOT NULL,
    summary_text TEXT NOT NULL,
    body_text TEXT NOT NULL,
    tags_text TEXT NOT NULL,
    title_tokens TEXT NOT NULL,
    author_tokens TEXT NOT NULL,
    feed_title_tokens TEXT NOT NULL,
    summary_tokens TEXT NOT NULL,
    body_tokens TEXT NOT NULL,
    tags_tokens TEXT NOT NULL,
    PRIMARY KEY (build_generation, entry_id)
  )
  `,
  `
  CREATE INDEX entry_search_index_documents_entry_idx
    ON entry_search_index_documents(entry_id, build_generation)
  `,
  `
  CREATE VIRTUAL TABLE entry_search_lexical_fts USING fts5(
    build_generation UNINDEXED,
    entry_id UNINDEXED,
    title,
    author,
    feed_title,
    summary,
    body,
    tags,
    tokenize = 'unicode61 remove_diacritics 2'
  )
  `,
  `
  CREATE TABLE entry_search_embedding_chunks (
    build_generation TEXT NOT NULL,
    chunk_id TEXT NOT NULL,
    entry_id TEXT NOT NULL,
    ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
    base_revision_id TEXT NOT NULL,
    content_snapshot_id TEXT,
    body_token_start INTEGER NOT NULL CHECK (body_token_start >= 0),
    body_token_end INTEGER NOT NULL CHECK (body_token_end >= body_token_start),
    text_hash TEXT NOT NULL CHECK (
      length(text_hash) = 64
      AND text_hash NOT GLOB '*[^0-9a-f]*'
    ),
    excerpt_text TEXT NOT NULL,
    model_id TEXT NOT NULL,
    model_revision TEXT NOT NULL,
    config_hash TEXT NOT NULL CHECK (
      length(config_hash) = 64
      AND config_hash NOT GLOB '*[^0-9a-f]*'
    ),
    embedding BLOB NOT NULL CHECK (length(embedding) = 2048),
    PRIMARY KEY (build_generation, chunk_id),
    UNIQUE (build_generation, entry_id, ordinal),
    FOREIGN KEY (build_generation, entry_id)
      REFERENCES entry_search_index_documents(build_generation, entry_id)
      ON DELETE CASCADE
  )
  `,
  `
  CREATE INDEX entry_search_embedding_chunks_entry_idx
    ON entry_search_embedding_chunks(build_generation, entry_id, ordinal)
  `,
  `
  INSERT INTO entry_search_index_state (
    singleton_id,
    fact_revision,
    document_revision,
    next_build_number,
    lexical_status,
    semantic_status,
    config_hash,
    updated_at_ms
  )
  SELECT
    1,
    CASE WHEN EXISTS (SELECT 1 FROM entries) THEN 1 ELSE 0 END,
    CASE WHEN EXISTS (SELECT 1 FROM entries) THEN 1 ELSE 0 END,
    1,
    'building',
    'building',
    '${ADVANCED_SEARCH_CONFIG_HASH}',
    CAST(unixepoch('subsec') * 1000 AS INTEGER)
  `,
  `
  INSERT INTO entry_search_dirty_entries (
    entry_id,
    target_document_revision,
    reason,
    queued_at_ms
  )
  SELECT
    entries.id,
    state.document_revision,
    'config-changed',
    state.updated_at_ms
  FROM entries
  CROSS JOIN entry_search_index_state AS state
  `,
  `
  CREATE TRIGGER entry_search_entries_delete_revision
  AFTER DELETE ON entries
  BEGIN
    UPDATE entry_search_index_state
    SET fact_revision = fact_revision + 1,
        document_revision = document_revision + 1,
        lexical_status = CASE WHEN lexical_status = 'ready' THEN 'building' ELSE lexical_status END,
        semantic_status = CASE WHEN semantic_status = 'ready' THEN 'building' ELSE semantic_status END,
        updated_at_ms = CAST(unixepoch('subsec') * 1000 AS INTEGER)
    WHERE singleton_id = 1;
  END
  `,
];

export const SAVED_SEARCH_RULE_MIGRATION_ID = '014_saved_search_rules';

export const SAVED_SEARCH_RULE_SQL: readonly string[] = [
  `
  CREATE TABLE saved_searches (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL CHECK (length(name) > 0),
    normalized_name TEXT NOT NULL UNIQUE CHECK (length(normalized_name) > 0),
    version INTEGER NOT NULL CHECK (version >= 1),
    query_version INTEGER NOT NULL CHECK (query_version = 1),
    query_json TEXT NOT NULL CHECK (json_valid(query_json)),
    created_at_ms INTEGER NOT NULL CHECK (created_at_ms >= 0),
    updated_at_ms INTEGER NOT NULL CHECK (updated_at_ms >= 0)
  )
  `,
  `
  CREATE TABLE rules (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL CHECK (length(name) > 0),
    normalized_name TEXT NOT NULL UNIQUE CHECK (length(normalized_name) > 0),
    version INTEGER NOT NULL CHECK (version >= 1),
    priority INTEGER NOT NULL UNIQUE CHECK (priority >= 1),
    enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
    decision TEXT NOT NULL CHECK (decision IN ('keep', 'exclude')),
    query_version INTEGER NOT NULL CHECK (query_version = 1),
    query_json TEXT NOT NULL CHECK (json_valid(query_json)),
    created_at_ms INTEGER NOT NULL CHECK (created_at_ms >= 0),
    updated_at_ms INTEGER NOT NULL CHECK (updated_at_ms >= 0)
  )
  `,
  `
  CREATE TABLE rule_set_state (
    singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
    version INTEGER NOT NULL CHECK (version >= 1),
    updated_at_ms INTEGER NOT NULL CHECK (updated_at_ms >= 0)
  )
  `,
  `
  INSERT INTO rule_set_state (singleton_id, version, updated_at_ms)
  VALUES (1, 1, CAST(unixepoch('subsec') * 1000 AS INTEGER))
  `,
  `
  CREATE TABLE saved_search_tag_refs (
    saved_search_id TEXT NOT NULL REFERENCES saved_searches(id) ON DELETE CASCADE,
    tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE RESTRICT,
    PRIMARY KEY (saved_search_id, tag_id)
  )
  `,
  `
  CREATE TABLE rule_tag_refs (
    rule_id TEXT NOT NULL REFERENCES rules(id) ON DELETE CASCADE,
    tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE RESTRICT,
    PRIMARY KEY (rule_id, tag_id)
  )
  `,
  `
  CREATE INDEX saved_search_tag_refs_tag_idx
    ON saved_search_tag_refs(tag_id, saved_search_id)
  `,
  `
  CREATE INDEX rule_tag_refs_tag_idx
    ON rule_tag_refs(tag_id, rule_id)
  `,
  `
  CREATE TABLE rule_evaluation_runs (
    id TEXT PRIMARY KEY,
    trigger TEXT NOT NULL CHECK (trigger IN ('feed-change', 'manual-apply', 'history-replay')),
    target_json TEXT NOT NULL CHECK (json_valid(target_json)),
    idempotency_key TEXT NOT NULL UNIQUE CHECK (length(idempotency_key) > 0),
    input_hash TEXT NOT NULL CHECK (
      length(input_hash) = 64
      AND input_hash NOT GLOB '*[^0-9a-f]*'
    ),
    retry_of_run_id TEXT REFERENCES rule_evaluation_runs(id) ON DELETE RESTRICT,
    rule_set_version INTEGER NOT NULL CHECK (rule_set_version >= 1),
    index_generation TEXT NOT NULL CHECK (length(index_generation) > 0),
    query_versions_json TEXT NOT NULL CHECK (query_versions_json = '[1]'),
    status TEXT NOT NULL CHECK (status IN ('succeeded', 'failed')),
    candidate_count INTEGER CHECK (candidate_count IS NULL OR candidate_count >= 0),
    matched_count INTEGER CHECK (matched_count IS NULL OR matched_count >= 0),
    keep_count INTEGER CHECK (keep_count IS NULL OR keep_count >= 0),
    exclude_count INTEGER CHECK (exclude_count IS NULL OR exclude_count >= 0),
    unmatched_count INTEGER CHECK (unmatched_count IS NULL OR unmatched_count >= 0),
    error_code TEXT,
    error_message TEXT,
    started_at_ms INTEGER NOT NULL CHECK (started_at_ms >= 0),
    completed_at_ms INTEGER NOT NULL CHECK (completed_at_ms >= started_at_ms),
    CHECK (
      (
        status = 'succeeded'
        AND candidate_count IS NOT NULL
        AND matched_count IS NOT NULL
        AND keep_count IS NOT NULL
        AND exclude_count IS NOT NULL
        AND unmatched_count IS NOT NULL
        AND matched_count = keep_count + exclude_count
        AND candidate_count = matched_count + unmatched_count
        AND error_code IS NULL
        AND error_message IS NULL
      )
      OR
      (
        status = 'failed'
        AND candidate_count IS NULL
        AND matched_count IS NULL
        AND keep_count IS NULL
        AND exclude_count IS NULL
        AND unmatched_count IS NULL
        AND error_code IS NOT NULL
        AND length(error_code) > 0
        AND error_message IS NOT NULL
        AND length(error_message) > 0
      )
    )
  )
  `,
  `
  CREATE INDEX rule_evaluation_runs_history_idx
    ON rule_evaluation_runs(completed_at_ms DESC, id DESC)
  `,
  `
  CREATE TABLE rule_evaluation_items (
    run_id TEXT NOT NULL REFERENCES rule_evaluation_runs(id) ON DELETE CASCADE,
    entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
    evaluated_revision_id TEXT NOT NULL REFERENCES entry_revisions(id) ON DELETE CASCADE,
    evaluated_index_generation TEXT NOT NULL CHECK (length(evaluated_index_generation) > 0),
    rule_set_version INTEGER NOT NULL CHECK (rule_set_version >= 1),
    status TEXT NOT NULL CHECK (status IN ('matched', 'unmatched')),
    evaluated_rules_json TEXT NOT NULL CHECK (json_valid(evaluated_rules_json)),
    matched_rule_id TEXT,
    matched_rule_version INTEGER CHECK (matched_rule_version IS NULL OR matched_rule_version >= 1),
    matched_rule_name TEXT,
    matched_rule_priority INTEGER CHECK (matched_rule_priority IS NULL OR matched_rule_priority >= 1),
    decision TEXT CHECK (decision IS NULL OR decision IN ('keep', 'exclude')),
    evaluated_at_ms INTEGER NOT NULL CHECK (evaluated_at_ms >= 0),
    PRIMARY KEY (run_id, entry_id),
    CHECK (
      (
        status = 'matched'
        AND matched_rule_id IS NOT NULL
        AND length(matched_rule_id) > 0
        AND matched_rule_version IS NOT NULL
        AND matched_rule_name IS NOT NULL
        AND length(matched_rule_name) > 0
        AND matched_rule_priority IS NOT NULL
        AND decision IS NOT NULL
      )
      OR
      (
        status = 'unmatched'
        AND matched_rule_id IS NULL
        AND matched_rule_version IS NULL
        AND matched_rule_name IS NULL
        AND matched_rule_priority IS NULL
        AND decision IS NULL
      )
    )
  )
  `,
  `
  CREATE INDEX rule_evaluation_items_entry_history_idx
    ON rule_evaluation_items(entry_id, evaluated_at_ms DESC, run_id DESC)
  `,
  `
  CREATE TABLE entry_rule_decisions (
    entry_id TEXT PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE,
    evaluated_revision_id TEXT NOT NULL REFERENCES entry_revisions(id) ON DELETE CASCADE,
    evaluated_index_generation TEXT NOT NULL CHECK (length(evaluated_index_generation) > 0),
    evaluated_rule_set_version INTEGER NOT NULL CHECK (evaluated_rule_set_version >= 1),
    rule_id TEXT NOT NULL CHECK (length(rule_id) > 0),
    rule_version INTEGER NOT NULL CHECK (rule_version >= 1),
    query_version INTEGER NOT NULL CHECK (query_version = 1),
    decision TEXT NOT NULL CHECK (decision IN ('keep', 'exclude')),
    run_id TEXT NOT NULL,
    decided_at_ms INTEGER NOT NULL CHECK (decided_at_ms >= 0),
    FOREIGN KEY (run_id, entry_id)
      REFERENCES rule_evaluation_items(run_id, entry_id)
      ON DELETE CASCADE
  )
  `,
  `
  CREATE TABLE pending_rule_evaluations (
    entry_id TEXT PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE,
    current_revision_id TEXT NOT NULL REFERENCES entry_revisions(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('pending', 'failed')),
    last_run_id TEXT REFERENCES rule_evaluation_runs(id) ON DELETE SET NULL,
    last_error_code TEXT,
    last_error_message TEXT,
    queued_at_ms INTEGER NOT NULL CHECK (queued_at_ms >= 0),
    updated_at_ms INTEGER NOT NULL CHECK (updated_at_ms >= queued_at_ms),
    CHECK (
      (
        status = 'pending'
        AND last_run_id IS NULL
        AND last_error_code IS NULL
        AND last_error_message IS NULL
      )
      OR
      (
        status = 'failed'
        AND last_run_id IS NOT NULL
        AND last_error_code IS NOT NULL
        AND length(last_error_code) > 0
        AND last_error_message IS NOT NULL
        AND length(last_error_message) > 0
      )
    )
  )
  `,
  `
  CREATE INDEX pending_rule_evaluations_status_idx
    ON pending_rule_evaluations(status, queued_at_ms, entry_id)
  `,
  `
  CREATE TRIGGER rule_evaluation_items_succeeded_run_insert
  BEFORE INSERT ON rule_evaluation_items
  WHEN NOT EXISTS (
    SELECT 1 FROM rule_evaluation_runs
    WHERE id = NEW.run_id AND status = 'succeeded'
  )
  BEGIN
    SELECT RAISE(ABORT, 'rule evaluation items require a succeeded run');
  END
  `,
  `
  CREATE TRIGGER rule_evaluation_items_revision_owner_insert
  BEFORE INSERT ON rule_evaluation_items
  WHEN NOT EXISTS (
    SELECT 1 FROM entry_revisions
    WHERE id = NEW.evaluated_revision_id AND entry_id = NEW.entry_id
  )
  BEGIN
    SELECT RAISE(ABORT, 'rule evaluation item revision owner mismatch');
  END
  `,
  `
  CREATE TRIGGER entry_rule_decisions_matched_item_insert
  BEFORE INSERT ON entry_rule_decisions
  WHEN NOT EXISTS (
    SELECT 1
    FROM rule_evaluation_items
    WHERE run_id = NEW.run_id
      AND entry_id = NEW.entry_id
      AND status = 'matched'
      AND evaluated_revision_id = NEW.evaluated_revision_id
      AND evaluated_index_generation = NEW.evaluated_index_generation
      AND rule_set_version = NEW.evaluated_rule_set_version
      AND matched_rule_id = NEW.rule_id
      AND matched_rule_version = NEW.rule_version
      AND decision = NEW.decision
      AND evaluated_at_ms = NEW.decided_at_ms
  )
  BEGIN
    SELECT RAISE(ABORT, 'rule decision audit identity mismatch');
  END
  `,
  `
  CREATE TRIGGER entry_rule_decisions_matched_item_update
  BEFORE UPDATE ON entry_rule_decisions
  WHEN NOT EXISTS (
    SELECT 1
    FROM rule_evaluation_items
    WHERE run_id = NEW.run_id
      AND entry_id = NEW.entry_id
      AND status = 'matched'
      AND evaluated_revision_id = NEW.evaluated_revision_id
      AND evaluated_index_generation = NEW.evaluated_index_generation
      AND rule_set_version = NEW.evaluated_rule_set_version
      AND matched_rule_id = NEW.rule_id
      AND matched_rule_version = NEW.rule_version
      AND decision = NEW.decision
      AND evaluated_at_ms = NEW.decided_at_ms
  )
  BEGIN
    SELECT RAISE(ABORT, 'rule decision audit identity mismatch');
  END
  `,
  `
  CREATE TRIGGER pending_rule_evaluations_revision_owner_insert
  BEFORE INSERT ON pending_rule_evaluations
  WHEN NOT EXISTS (
    SELECT 1 FROM entry_revisions
    WHERE id = NEW.current_revision_id AND entry_id = NEW.entry_id AND is_current = 1
  )
  BEGIN
    SELECT RAISE(ABORT, 'pending rule evaluation current revision mismatch');
  END
  `,
  `
  CREATE TRIGGER pending_rule_evaluations_revision_owner_update
  BEFORE UPDATE OF entry_id, current_revision_id ON pending_rule_evaluations
  WHEN NOT EXISTS (
    SELECT 1 FROM entry_revisions
    WHERE id = NEW.current_revision_id AND entry_id = NEW.entry_id AND is_current = 1
  )
  BEGIN
    SELECT RAISE(ABORT, 'pending rule evaluation current revision mismatch');
  END
  `,
];

export const DUPLICATE_GROUP_MIGRATION_ID = '015_near_duplicate_groups';

export const DUPLICATE_GROUP_SQL: readonly string[] = [
  `
  CREATE TABLE entry_duplicate_features (
    entry_revision_id TEXT NOT NULL REFERENCES entry_revisions(id) ON DELETE CASCADE,
    feature_version TEXT NOT NULL CHECK (length(feature_version) > 0),
    entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
    normalization_version TEXT NOT NULL CHECK (length(normalization_version) > 0),
    content_source TEXT NOT NULL CHECK (content_source IN ('web-snapshot', 'feed-text', 'feed-html')),
    content_snapshot_id TEXT REFERENCES entry_content_snapshots(id) ON DELETE CASCADE,
    normalized_length INTEGER NOT NULL CHECK (normalized_length >= 0),
    exact_digest TEXT CHECK (
      exact_digest IS NULL
      OR (
        length(exact_digest) = 64
        AND exact_digest NOT GLOB '*[^0-9a-f]*'
      )
    ),
    shingles_json TEXT NOT NULL CHECK (json_valid(shingles_json) AND json_type(shingles_json) = 'array'),
    signature_json TEXT NOT NULL CHECK (json_valid(signature_json) AND json_type(signature_json) = 'array'),
    source_hash TEXT NOT NULL CHECK (
      length(source_hash) = 64
      AND source_hash NOT GLOB '*[^0-9a-f]*'
    ),
    PRIMARY KEY (entry_revision_id, feature_version),
    CHECK (
      (content_source = 'web-snapshot' AND content_snapshot_id IS NOT NULL)
      OR
      (content_source != 'web-snapshot' AND content_snapshot_id IS NULL)
    )
  )
  `,
  `
  CREATE TABLE entry_duplicate_feature_bands (
    entry_revision_id TEXT NOT NULL,
    feature_version TEXT NOT NULL,
    band_index INTEGER NOT NULL CHECK (band_index >= 0 AND band_index < 32),
    band_digest TEXT NOT NULL CHECK (
      length(band_digest) = 64
      AND band_digest NOT GLOB '*[^0-9a-f]*'
    ),
    PRIMARY KEY (entry_revision_id, feature_version, band_index),
    FOREIGN KEY (entry_revision_id, feature_version)
      REFERENCES entry_duplicate_features(entry_revision_id, feature_version)
      ON DELETE CASCADE
  )
  `,
  `
  CREATE INDEX entry_duplicate_feature_bands_lookup_idx
    ON entry_duplicate_feature_bands(feature_version, band_index, band_digest, entry_revision_id)
  `,
  `
  CREATE TABLE duplicate_group_generations (
    id TEXT PRIMARY KEY,
    build_number INTEGER NOT NULL UNIQUE CHECK (build_number >= 1),
    normalization_version TEXT NOT NULL CHECK (length(normalization_version) > 0),
    feature_version TEXT NOT NULL CHECK (length(feature_version) > 0),
    clustering_version TEXT NOT NULL CHECK (length(clustering_version) > 0),
    algorithm_version TEXT NOT NULL CHECK (length(algorithm_version) > 0),
    candidate_sources_json TEXT NOT NULL CHECK (
      candidate_sources_json IN ('["deterministic"]', '["deterministic","vector"]')
    ),
    input_manifest_json TEXT CHECK (
      input_manifest_json IS NULL
      OR (json_valid(input_manifest_json) AND json_type(input_manifest_json) = 'object')
    ),
    status TEXT NOT NULL CHECK (status IN ('staging', 'succeeded', 'failed')),
    started_at_ms INTEGER NOT NULL CHECK (started_at_ms >= 0),
    completed_at_ms INTEGER CHECK (completed_at_ms IS NULL OR completed_at_ms >= started_at_ms),
    group_count INTEGER CHECK (group_count IS NULL OR group_count >= 0),
    is_active INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0, 1)),
    failure_code TEXT,
    failure_message TEXT,
    CHECK (
      (
        status = 'staging'
        AND completed_at_ms IS NULL
        AND group_count IS NULL
        AND is_active = 0
        AND input_manifest_json IS NULL
        AND failure_code IS NULL
        AND failure_message IS NULL
      )
      OR
      (
        status = 'succeeded'
        AND completed_at_ms IS NOT NULL
        AND group_count IS NOT NULL
        AND input_manifest_json IS NOT NULL
        AND failure_code IS NULL
        AND failure_message IS NULL
      )
      OR
      (
        status = 'failed'
        AND completed_at_ms IS NOT NULL
        AND group_count IS NULL
        AND is_active = 0
        AND input_manifest_json IS NULL
        AND failure_code IS NOT NULL
        AND length(failure_code) > 0
        AND failure_message IS NOT NULL
        AND length(failure_message) > 0
      )
    )
  )
  `,
  `
  CREATE UNIQUE INDEX duplicate_group_generations_one_active_idx
    ON duplicate_group_generations(is_active)
    WHERE is_active = 1
  `,
  `
  CREATE TABLE duplicate_groups (
    generation_id TEXT NOT NULL REFERENCES duplicate_group_generations(id) ON DELETE CASCADE,
    group_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('exact', 'near')),
    representative_revision_id TEXT NOT NULL REFERENCES entry_revisions(id) ON DELETE RESTRICT,
    score REAL NOT NULL CHECK (score >= 0 AND score <= 1),
    representative_time_ms INTEGER NOT NULL CHECK (representative_time_ms >= 0),
    PRIMARY KEY (generation_id, group_id),
    CHECK (kind != 'exact' OR score = 1)
  )
  `,
  `
  CREATE INDEX duplicate_groups_page_idx
    ON duplicate_groups(generation_id, representative_time_ms DESC, group_id DESC)
  `,
  `
  CREATE TABLE duplicate_group_members (
    generation_id TEXT NOT NULL,
    group_id TEXT NOT NULL,
    entry_revision_id TEXT NOT NULL REFERENCES entry_revisions(id) ON DELETE RESTRICT,
    entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE RESTRICT,
    score REAL NOT NULL CHECK (score >= 0 AND score <= 1),
    reasons_json TEXT NOT NULL CHECK (
      json_valid(reasons_json)
      AND json_type(reasons_json) = 'array'
      AND json_array_length(reasons_json) >= 1
    ),
    PRIMARY KEY (generation_id, group_id, entry_revision_id),
    UNIQUE (generation_id, entry_revision_id),
    FOREIGN KEY (generation_id, group_id)
      REFERENCES duplicate_groups(generation_id, group_id)
      ON DELETE CASCADE
  )
  `,
  `
  CREATE INDEX duplicate_group_members_group_idx
    ON duplicate_group_members(generation_id, group_id, entry_revision_id)
  `,
  `
  CREATE TABLE duplicate_group_state (
    singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
    active_generation_id TEXT REFERENCES duplicate_group_generations(id) ON DELETE RESTRICT,
    last_failure_generation_id TEXT REFERENCES duplicate_group_generations(id) ON DELETE RESTRICT,
    dirty INTEGER NOT NULL CHECK (dirty IN (0, 1)),
    dirty_at_ms INTEGER CHECK (dirty_at_ms IS NULL OR dirty_at_ms >= 0),
    next_generation_number INTEGER NOT NULL CHECK (next_generation_number >= 1),
    CHECK (
      (dirty = 1 AND dirty_at_ms IS NOT NULL)
      OR
      (dirty = 0 AND dirty_at_ms IS NULL)
    )
  )
  `,
  `
  INSERT INTO duplicate_group_state (
    singleton_id, active_generation_id, last_failure_generation_id,
    dirty, dirty_at_ms, next_generation_number
  ) VALUES (1, NULL, NULL, 1, CAST(unixepoch('subsec') * 1000 AS INTEGER), 1)
  `,
  `
  CREATE TRIGGER entry_duplicate_features_revision_owner_insert
  BEFORE INSERT ON entry_duplicate_features
  WHEN NOT EXISTS (
    SELECT 1 FROM entry_revisions
    WHERE id = NEW.entry_revision_id AND entry_id = NEW.entry_id
  )
  BEGIN
    SELECT RAISE(ABORT, 'duplicate feature revision owner mismatch');
  END
  `,
  `
  CREATE TRIGGER entry_duplicate_features_revision_owner_update
  BEFORE UPDATE OF entry_revision_id, entry_id ON entry_duplicate_features
  WHEN NOT EXISTS (
    SELECT 1 FROM entry_revisions
    WHERE id = NEW.entry_revision_id AND entry_id = NEW.entry_id
  )
  BEGIN
    SELECT RAISE(ABORT, 'duplicate feature revision owner mismatch');
  END
  `,
  `
  CREATE TRIGGER duplicate_group_members_revision_owner_insert
  BEFORE INSERT ON duplicate_group_members
  WHEN NOT EXISTS (
    SELECT 1 FROM entry_revisions
    WHERE id = NEW.entry_revision_id AND entry_id = NEW.entry_id
  )
  BEGIN
    SELECT RAISE(ABORT, 'duplicate member revision owner mismatch');
  END
  `,
  `
  CREATE TRIGGER duplicate_group_members_revision_owner_update
  BEFORE UPDATE OF entry_revision_id, entry_id ON duplicate_group_members
  WHEN NOT EXISTS (
    SELECT 1 FROM entry_revisions
    WHERE id = NEW.entry_revision_id AND entry_id = NEW.entry_id
  )
  BEGIN
    SELECT RAISE(ABORT, 'duplicate member revision owner mismatch');
  END
  `,
  `
  CREATE TRIGGER duplicate_group_generation_success_integrity
  BEFORE UPDATE OF status, group_count ON duplicate_group_generations
  WHEN NEW.status = 'succeeded' AND (
    NEW.group_count != (
      SELECT COUNT(*) FROM duplicate_groups WHERE generation_id = NEW.id
    )
    OR EXISTS (
      SELECT 1
      FROM duplicate_groups AS groups
      LEFT JOIN duplicate_group_members AS representative
        ON representative.generation_id = groups.generation_id
       AND representative.group_id = groups.group_id
       AND representative.entry_revision_id = groups.representative_revision_id
      WHERE groups.generation_id = NEW.id
        AND representative.entry_revision_id IS NULL
    )
    OR EXISTS (
      SELECT 1
      FROM duplicate_groups AS groups
      LEFT JOIN duplicate_group_members AS members
        ON members.generation_id = groups.generation_id
       AND members.group_id = groups.group_id
      WHERE groups.generation_id = NEW.id
      GROUP BY groups.generation_id, groups.group_id
      HAVING COUNT(members.entry_revision_id) < 2
    )
    OR EXISTS (
      SELECT 1
      FROM duplicate_group_members AS members
      JOIN entry_revisions AS revisions ON revisions.id = members.entry_revision_id
      WHERE members.generation_id = NEW.id
        AND revisions.is_current != 1
    )
  )
  BEGIN
    SELECT RAISE(ABORT, 'duplicate generation integrity mismatch');
  END
  `,
];

export const FEED_DELETION_RECEIPT_MIGRATION_ID = '016_feed_deletion_receipts';

export const FEED_DELETION_RECEIPT_SQL: readonly string[] = [
  `
  CREATE TABLE feed_deletion_receipts (
    request_id TEXT PRIMARY KEY CHECK (length(request_id) > 0),
    feed_id TEXT NOT NULL CHECK (length(feed_id) > 0),
    deleted_entry_count INTEGER NOT NULL CHECK (deleted_entry_count >= 0),
    deleted_at_ms INTEGER NOT NULL CHECK (deleted_at_ms >= 0)
  )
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
  { id: ADVANCED_SEARCH_MIGRATION_ID, statements: ADVANCED_SEARCH_SQL },
  { id: SAVED_SEARCH_RULE_MIGRATION_ID, statements: SAVED_SEARCH_RULE_SQL },
  { id: DUPLICATE_GROUP_MIGRATION_ID, statements: DUPLICATE_GROUP_SQL },
  { id: FEED_DELETION_RECEIPT_MIGRATION_ID, statements: FEED_DELETION_RECEIPT_SQL },
];
