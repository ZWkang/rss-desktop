import { randomUUID } from 'node:crypto';

import type { Database } from 'bun:sqlite';

export const ADVANCED_SEARCH_DIRTY_REASONS = [
  'entry-created',
  'entry-revised',
  'effective-content-changed',
  'feed-title-changed',
  'tag-renamed',
  'tag-assignment-changed',
  'config-changed',
  'integrity-rebuild',
] as const;

export type AdvancedSearchDirtyReason = (typeof ADVANCED_SEARCH_DIRTY_REASONS)[number];
export type AdvancedSearchCapabilityState = 'building' | 'ready' | 'failed' | 'unavailable';

export type AdvancedSearchIndexStateRow = {
  singleton_id: number;
  fact_revision: number;
  document_revision: number;
  next_build_number: number;
  active_lexical_build_generation: string | null;
  active_lexical_document_revision: number | null;
  target_lexical_build_generation: string | null;
  lexical_status: AdvancedSearchCapabilityState;
  lexical_error_code: string | null;
  lexical_error_message: string | null;
  lexical_error_request_id: string | null;
  active_semantic_build_generation: string | null;
  active_semantic_document_revision: number | null;
  target_semantic_build_generation: string | null;
  semantic_status: AdvancedSearchCapabilityState;
  semantic_error_code: string | null;
  semantic_error_message: string | null;
  semantic_error_request_id: string | null;
  config_hash: string;
  updated_at_ms: number;
};

export type AdvancedSearchBuildClaim = {
  buildGeneration: string;
  targetDocumentRevision: number;
  previousLexicalGeneration: string | null;
  previousSemanticGeneration: string | null;
  buildLexical: boolean;
  buildSemantic: boolean;
};

export type AdvancedSearchStableError = {
  code: string;
  message: string;
  requestId: string;
};

export function readAdvancedSearchIndexState(connection: Database): AdvancedSearchIndexStateRow {
  const rows = connection.query<AdvancedSearchIndexStateRow, []>('SELECT * FROM entry_search_index_state').all();
  if (rows.length !== 1 || rows[0]?.singleton_id !== 1) {
    throw new Error('Advanced search index state singleton is missing or duplicated');
  }
  return rows[0];
}

export function claimAdvancedSearchBuild(
  connection: Database,
  nowMs: number,
  options: { retryTerminal: boolean },
): AdvancedSearchBuildClaim {
  return connection.transaction(() => {
    const state = readAdvancedSearchIndexState(connection);
    const buildLexical = options.retryTerminal || state.lexical_status === 'building';
    const buildSemantic = options.retryTerminal || state.semantic_status === 'building';
    if (!buildLexical && !buildSemantic) {
      throw new Error('Advanced search build claim has no pending capability');
    }
    const buildGeneration = `build-${String(state.next_build_number).padStart(12, '0')}`;
    connection
      .query(
        `UPDATE entry_search_index_state
         SET next_build_number = next_build_number + 1,
             updated_at_ms = ?
         WHERE singleton_id = 1`,
      )
      .run(nowMs);
    if (buildLexical) {
      connection
        .query(
          `UPDATE entry_search_index_state
           SET target_lexical_build_generation = ?,
               lexical_status = 'building',
               lexical_error_code = NULL,
               lexical_error_message = NULL,
               lexical_error_request_id = NULL
           WHERE singleton_id = 1`,
        )
        .run(buildGeneration);
    }
    if (buildSemantic) {
      connection
        .query(
          `UPDATE entry_search_index_state
           SET target_semantic_build_generation = ?,
               semantic_status = 'building',
               semantic_error_code = NULL,
               semantic_error_message = NULL,
               semantic_error_request_id = NULL
           WHERE singleton_id = 1`,
        )
        .run(buildGeneration);
    }
    return {
      buildGeneration,
      targetDocumentRevision: state.document_revision,
      previousLexicalGeneration: state.active_lexical_build_generation,
      previousSemanticGeneration: state.active_semantic_build_generation,
      buildLexical,
      buildSemantic,
    };
  })();
}

export function publishAdvancedSearchLexicalBuild(
  connection: Database,
  claim: AdvancedSearchBuildClaim,
  nowMs: number,
): boolean {
  return connection.transaction(() => {
    const result = connection
      .query(
        `UPDATE entry_search_index_state
         SET active_lexical_build_generation = ?,
             active_lexical_document_revision = ?,
             target_lexical_build_generation = NULL,
             lexical_status = 'ready',
             lexical_error_code = NULL,
             lexical_error_message = NULL,
             lexical_error_request_id = NULL,
             updated_at_ms = ?
         WHERE singleton_id = 1
           AND document_revision = ?
           AND target_lexical_build_generation = ?`,
      )
      .run(
        claim.buildGeneration,
        claim.targetDocumentRevision,
        nowMs,
        claim.targetDocumentRevision,
        claim.buildGeneration,
      );
    return result.changes === 1;
  })();
}

export function publishAdvancedSearchSemanticBuild(
  connection: Database,
  claim: AdvancedSearchBuildClaim,
  nowMs: number,
): boolean {
  return connection.transaction(() => {
    const result = connection
      .query(
        `UPDATE entry_search_index_state
         SET active_semantic_build_generation = ?,
             active_semantic_document_revision = ?,
             target_semantic_build_generation = NULL,
             semantic_status = 'ready',
             semantic_error_code = NULL,
             semantic_error_message = NULL,
             semantic_error_request_id = NULL,
             updated_at_ms = ?
         WHERE singleton_id = 1
           AND document_revision = ?
           AND target_semantic_build_generation = ?`,
      )
      .run(
        claim.buildGeneration,
        claim.targetDocumentRevision,
        nowMs,
        claim.targetDocumentRevision,
        claim.buildGeneration,
      );
    if (result.changes !== 1) return false;
    connection
      .query(
        `DELETE FROM entry_search_dirty_entries
         WHERE target_document_revision <= ?`,
      )
      .run(claim.targetDocumentRevision);
    return true;
  })();
}

export function failAdvancedSearchBuild(
  connection: Database,
  capability: 'lexical' | 'semantic',
  claim: AdvancedSearchBuildClaim,
  error: AdvancedSearchStableError,
  nowMs: number,
): void {
  const targetColumn =
    capability === 'lexical' ? 'target_lexical_build_generation' : 'target_semantic_build_generation';
  connection
    .query(
      `UPDATE entry_search_index_state
       SET ${capability}_status = 'failed',
           ${capability}_error_code = ?,
           ${capability}_error_message = ?,
           ${capability}_error_request_id = ?,
           ${targetColumn} = NULL,
           updated_at_ms = ?
       WHERE singleton_id = 1
         AND ${targetColumn} = ?`,
    )
    .run(error.code, error.message, error.requestId, nowMs, claim.buildGeneration);
}

export function markAdvancedSearchCapabilityUnavailable(
  connection: Database,
  capability: 'lexical' | 'semantic',
  error: AdvancedSearchStableError,
  nowMs: number,
): void {
  const targetColumn =
    capability === 'lexical' ? 'target_lexical_build_generation' : 'target_semantic_build_generation';
  connection
    .query(
      `UPDATE entry_search_index_state
       SET ${capability}_status = 'unavailable',
           ${capability}_error_code = ?,
           ${capability}_error_message = ?,
           ${capability}_error_request_id = ?,
           ${targetColumn} = NULL,
           updated_at_ms = ?
       WHERE singleton_id = 1`,
    )
    .run(error.code, error.message, error.requestId, nowMs);
}

export function markAdvancedSearchBuildUnavailable(
  connection: Database,
  capability: 'lexical' | 'semantic',
  claim: AdvancedSearchBuildClaim,
  error: AdvancedSearchStableError,
  nowMs: number,
): void {
  const targetColumn =
    capability === 'lexical' ? 'target_lexical_build_generation' : 'target_semantic_build_generation';
  connection
    .query(
      `UPDATE entry_search_index_state
       SET ${capability}_status = 'unavailable',
           ${capability}_error_code = ?,
           ${capability}_error_message = ?,
           ${capability}_error_request_id = ?,
           ${targetColumn} = NULL,
           updated_at_ms = ?
       WHERE singleton_id = 1
         AND ${targetColumn} = ?`,
    )
    .run(error.code, error.message, error.requestId, nowMs, claim.buildGeneration);
}

export function markAdvancedSearchDocumentsDirty(
  connection: Database,
  entryIds: readonly string[],
  reason: AdvancedSearchDirtyReason,
  nowMs: number,
): number {
  return markAdvancedSearchDirtyEntries(
    connection,
    entryIds.map((entryId) => ({ entryId, reason })),
    nowMs,
  );
}

export function markAdvancedSearchDirtyEntries(
  connection: Database,
  entries: readonly { entryId: string; reason: AdvancedSearchDirtyReason }[],
  nowMs: number,
): number {
  const uniqueEntries = new Map<string, AdvancedSearchDirtyReason>();
  for (const entry of entries) uniqueEntries.set(entry.entryId, entry.reason);
  const orderedEntries = [...uniqueEntries.entries()].toSorted(([left], [right]) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
  if (orderedEntries.length === 0) return readAdvancedSearchIndexState(connection).document_revision;
  return connection.transaction(() => {
    const state = readAdvancedSearchIndexState(connection);
    const targetDocumentRevision = state.document_revision + 1;
    connection
      .query(
        `UPDATE entry_search_index_state
         SET fact_revision = fact_revision + 1,
             document_revision = ?,
             lexical_status = CASE WHEN lexical_status = 'ready' THEN 'building' ELSE lexical_status END,
             semantic_status = CASE WHEN semantic_status = 'ready' THEN 'building' ELSE semantic_status END,
             updated_at_ms = ?
         WHERE singleton_id = 1`,
      )
      .run(targetDocumentRevision, nowMs);
    const enqueue = connection.query(
      `INSERT INTO entry_search_dirty_entries (
         entry_id, target_document_revision, reason, queued_at_ms
       ) VALUES (?, ?, ?, ?)
       ON CONFLICT(entry_id) DO UPDATE SET
         target_document_revision = excluded.target_document_revision,
         reason = excluded.reason,
         queued_at_ms = excluded.queued_at_ms`,
    );
    for (const [entryId, reason] of orderedEntries) {
      enqueue.run(entryId, targetDocumentRevision, reason, nowMs);
    }
    return targetDocumentRevision;
  })();
}

export function bumpAdvancedSearchFactRevision(connection: Database, nowMs: number): number {
  return connection.transaction(() => {
    connection
      .query(
        `UPDATE entry_search_index_state
         SET fact_revision = fact_revision + 1,
             updated_at_ms = ?
         WHERE singleton_id = 1`,
      )
      .run(nowMs);
    return readAdvancedSearchIndexState(connection).fact_revision;
  })();
}

export function createAdvancedSearchStableError(code: string, message: string): AdvancedSearchStableError {
  return { code, message, requestId: randomUUID() };
}
