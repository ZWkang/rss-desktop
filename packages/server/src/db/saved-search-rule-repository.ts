import type { Database } from 'bun:sqlite';

import {
  assertEntryQueryAllowedForRule,
  entryQueryV1Schema,
  evaluatedRuleSchema,
  ruleEvaluationItemSchema,
  ruleEvaluationRunSchema,
  ruleEvaluationTargetSchema,
  ruleSchema,
  ruleSetStateSchema,
  savedSearchSchema,
  stableEntryQueryJson,
  type CanonicalEntryQueryV1,
  type CreateRuleRequest,
  type EntryFilterNode,
  type EntryQueryV1,
  type Rule,
  type RuleEvaluationTarget,
  type RuleReorderRequest,
  type RuleSetState,
  type SavedSearch,
  type UpdateRuleRequest,
} from '@agent-collab/contracts';

import { normalizeTagName } from '../tag/normalize';

type SavedSearchRow = {
  id: string;
  name: string;
  normalized_name: string;
  version: number;
  query_version: number;
  query_json: string;
  created_at_ms: number;
  updated_at_ms: number;
};

type RuleRow = {
  id: string;
  name: string;
  normalized_name: string;
  version: number;
  priority: number;
  enabled: number;
  decision: string;
  query_version: number;
  query_json: string;
  created_at_ms: number;
  updated_at_ms: number;
};

type RuleSetRow = {
  version: number;
  updated_at_ms: number;
};

type IntegrityRunRow = {
  id: string;
  trigger: string;
  target_json: string;
  idempotency_key: string;
  input_hash: string;
  retry_of_run_id: string | null;
  rule_set_version: number;
  index_generation: string;
  query_versions_json: string;
  status: string;
  candidate_count: number | null;
  matched_count: number | null;
  keep_count: number | null;
  exclude_count: number | null;
  unmatched_count: number | null;
  error_code: string | null;
  error_message: string | null;
  started_at_ms: number;
  completed_at_ms: number;
};

type IntegrityItemRow = {
  run_id: string;
  entry_id: string;
  evaluated_revision_id: string;
  evaluated_index_generation: string;
  rule_set_version: number;
  status: string;
  evaluated_rules_json: string;
  matched_rule_id: string | null;
  matched_rule_version: number | null;
  matched_rule_name: string | null;
  matched_rule_priority: number | null;
  decision: string | null;
  evaluated_at_ms: number;
};

export type SavedSearchRuleRepositoryErrorCode =
  | 'SAVED_SEARCH_NOT_FOUND'
  | 'SAVED_SEARCH_NAME_CONFLICT'
  | 'SAVED_SEARCH_VERSION_CONFLICT'
  | 'RULE_NOT_FOUND'
  | 'RULE_NAME_CONFLICT'
  | 'RULE_VERSION_CONFLICT'
  | 'RULE_PRIORITY_CONFLICT'
  | 'RULE_SET_VERSION_CONFLICT'
  | 'RULE_REORDER_CONFLICT'
  | 'TAG_NOT_FOUND'
  | 'INVALID_REQUEST'
  | 'SAVED_SEARCH_RULE_INTEGRITY_ERROR';

export class SavedSearchRuleRepositoryError extends Error {
  constructor(
    readonly code: SavedSearchRuleRepositoryErrorCode,
    message: string,
    readonly details: Record<string, unknown> = {},
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'SavedSearchRuleRepositoryError';
  }
}

export type CreateStoredSavedSearch = {
  id: string;
  name: string;
  query: EntryQueryV1;
  nowMs: number;
};

export type UpdateStoredSavedSearch = {
  savedSearchId: string;
  expectedVersion: number;
  name: string;
  query: EntryQueryV1;
  nowMs: number;
};

export type CreateStoredRule = CreateRuleRequest & {
  id: string;
  nowMs: number;
};

export type UpdateStoredRule = UpdateRuleRequest & {
  ruleId: string;
  nowMs: number;
};

export type SavedSearchRuleRepository = {
  createSavedSearch: (request: CreateStoredSavedSearch) => SavedSearch;
  listSavedSearches: () => SavedSearch[];
  getSavedSearch: (savedSearchId: string) => SavedSearch | null;
  updateSavedSearch: (request: UpdateStoredSavedSearch) => SavedSearch;
  deleteSavedSearch: (savedSearchId: string, expectedVersion: number) => void;
  createRule: (request: CreateStoredRule) => { rule: Rule; ruleSet: RuleSetState };
  listRules: () => Rule[];
  getRule: (ruleId: string) => Rule | null;
  getRuleSet: () => RuleSetState;
  updateRule: (request: UpdateStoredRule) => { rule: Rule; ruleSet: RuleSetState };
  deleteRule: (ruleId: string, expectedVersion: number, nowMs: number) => RuleSetState;
  reorderRules: (request: RuleReorderRequest & { nowMs: number }) => { rules: Rule[]; ruleSet: RuleSetState };
};

const SAVED_SEARCH_SELECT = `
SELECT id, name, normalized_name, version, query_version, query_json, created_at_ms, updated_at_ms
FROM saved_searches
`;
const RULE_SELECT = `
SELECT
  id, name, normalized_name, version, priority, enabled, decision,
  query_version, query_json, created_at_ms, updated_at_ms
FROM rules
`;

export function createSavedSearchRuleRepository(connection: Database): SavedSearchRuleRepository {
  const createSavedSearchTransaction = connection.transaction((request: CreateStoredSavedSearch): SavedSearch => {
    const name = requireDefinitionName(request.name);
    const queryJson = stableEntryQueryJson(request.query);
    const query = parseCanonicalStoredQuery(queryJson);
    const tagIds = collectEntryQueryTagIds(query);
    requireTags(connection, tagIds);
    try {
      connection
        .query(
          `INSERT INTO saved_searches (
             id, name, normalized_name, version, query_version, query_json, created_at_ms, updated_at_ms
           ) VALUES (?, ?, ?, 1, 1, ?, ?, ?)`,
        )
        .run(request.id, name.name, name.normalizedName, queryJson, request.nowMs, request.nowMs);
    } catch (error) {
      throw mapSavedSearchConstraint(connection, name.normalizedName, error);
    }
    replaceTagRefs(connection, 'saved_search_tag_refs', 'saved_search_id', request.id, tagIds);
    return requireSavedSearch(connection, request.id);
  });

  const updateSavedSearchTransaction = connection.transaction((request: UpdateStoredSavedSearch): SavedSearch => {
    const current = requireSavedSearchRow(connection, request.savedSearchId);
    assertVersion(
      current.version,
      request.expectedVersion,
      'SAVED_SEARCH_VERSION_CONFLICT',
      'Saved Search version no longer matches',
      { savedSearchId: request.savedSearchId },
    );
    const name = requireDefinitionName(request.name);
    const queryJson = stableEntryQueryJson(request.query);
    const query = parseCanonicalStoredQuery(queryJson);
    const tagIds = collectEntryQueryTagIds(query);
    requireTags(connection, tagIds);
    if (
      current.name === name.name &&
      current.normalized_name === name.normalizedName &&
      current.query_json === queryJson
    ) {
      return mapSavedSearchRow(current);
    }
    try {
      const changed = connection
        .query(
          `UPDATE saved_searches
           SET name = ?, normalized_name = ?, query_json = ?, version = version + 1, updated_at_ms = ?
           WHERE id = ? AND version = ?`,
        )
        .run(name.name, name.normalizedName, queryJson, request.nowMs, request.savedSearchId, request.expectedVersion);
      if (changed.changes !== 1) {
        const latest = requireSavedSearchRow(connection, request.savedSearchId);
        throw new SavedSearchRuleRepositoryError(
          'SAVED_SEARCH_VERSION_CONFLICT',
          'Saved Search version no longer matches',
          { savedSearchId: request.savedSearchId, currentVersion: latest.version },
        );
      }
    } catch (error) {
      if (error instanceof SavedSearchRuleRepositoryError) throw error;
      throw mapSavedSearchConstraint(connection, name.normalizedName, error);
    }
    replaceTagRefs(connection, 'saved_search_tag_refs', 'saved_search_id', request.savedSearchId, tagIds);
    return requireSavedSearch(connection, request.savedSearchId);
  });

  const deleteSavedSearchTransaction = connection.transaction(
    (savedSearchId: string, expectedVersion: number): void => {
      const current = requireSavedSearchRow(connection, savedSearchId);
      assertVersion(
        current.version,
        expectedVersion,
        'SAVED_SEARCH_VERSION_CONFLICT',
        'Saved Search version no longer matches',
        { savedSearchId },
      );
      const deleted = connection
        .query<{ id: string }, [string, number]>('DELETE FROM saved_searches WHERE id = ? AND version = ? RETURNING id')
        .get(savedSearchId, expectedVersion);
      if (deleted === null) {
        throw new SavedSearchRuleRepositoryError(
          'SAVED_SEARCH_VERSION_CONFLICT',
          'Saved Search version no longer matches',
          { savedSearchId, currentVersion: requireSavedSearchRow(connection, savedSearchId).version },
        );
      }
    },
  );

  const createRuleTransaction = connection.transaction(
    (request: CreateStoredRule): { rule: Rule; ruleSet: RuleSetState } => {
      const name = requireDefinitionName(request.name);
      const query = requireRuleQuery(request.query);
      const queryJson = stableEntryQueryJson(query);
      const tagIds = collectEntryQueryTagIds(query);
      requireTags(connection, tagIds);
      try {
        connection
          .query(
            `INSERT INTO rules (
               id, name, normalized_name, version, priority, enabled, decision,
               query_version, query_json, created_at_ms, updated_at_ms
             ) VALUES (?, ?, ?, 1, ?, ?, ?, 1, ?, ?, ?)`,
          )
          .run(
            request.id,
            name.name,
            name.normalizedName,
            request.priority,
            request.enabled ? 1 : 0,
            request.decision,
            queryJson,
            request.nowMs,
            request.nowMs,
          );
      } catch (error) {
        throw mapRuleConstraint(connection, name.normalizedName, request.priority, error);
      }
      replaceTagRefs(connection, 'rule_tag_refs', 'rule_id', request.id, tagIds);
      bumpRuleSet(connection, request.nowMs);
      return { rule: requireRule(connection, request.id), ruleSet: readRuleSet(connection) };
    },
  );

  const updateRuleTransaction = connection.transaction(
    (request: UpdateStoredRule): { rule: Rule; ruleSet: RuleSetState } => {
      const current = requireRuleRow(connection, request.ruleId);
      assertVersion(
        current.version,
        request.expectedVersion,
        'RULE_VERSION_CONFLICT',
        'Rule version no longer matches',
        {
          ruleId: request.ruleId,
        },
      );
      const name = requireDefinitionName(request.name);
      const query = requireRuleQuery(request.query);
      const queryJson = stableEntryQueryJson(query);
      const tagIds = collectEntryQueryTagIds(query);
      requireTags(connection, tagIds);
      const semanticChanged =
        current.priority !== request.priority ||
        current.enabled !== (request.enabled ? 1 : 0) ||
        current.decision !== request.decision ||
        current.query_json !== queryJson;
      const changed = semanticChanged || current.name !== name.name || current.normalized_name !== name.normalizedName;
      if (!changed) return { rule: mapRuleRow(current), ruleSet: readRuleSet(connection) };
      try {
        const result = connection
          .query(
            `UPDATE rules
             SET
               name = ?,
               normalized_name = ?,
               priority = ?,
               enabled = ?,
               decision = ?,
               query_json = ?,
               version = version + 1,
               updated_at_ms = ?
             WHERE id = ? AND version = ?`,
          )
          .run(
            name.name,
            name.normalizedName,
            request.priority,
            request.enabled ? 1 : 0,
            request.decision,
            queryJson,
            request.nowMs,
            request.ruleId,
            request.expectedVersion,
          );
        if (result.changes !== 1) {
          const latest = requireRuleRow(connection, request.ruleId);
          throw new SavedSearchRuleRepositoryError('RULE_VERSION_CONFLICT', 'Rule version no longer matches', {
            ruleId: request.ruleId,
            currentVersion: latest.version,
          });
        }
      } catch (error) {
        if (error instanceof SavedSearchRuleRepositoryError) throw error;
        throw mapRuleConstraint(connection, name.normalizedName, request.priority, error);
      }
      replaceTagRefs(connection, 'rule_tag_refs', 'rule_id', request.ruleId, tagIds);
      if (semanticChanged) bumpRuleSet(connection, request.nowMs);
      return { rule: requireRule(connection, request.ruleId), ruleSet: readRuleSet(connection) };
    },
  );

  const deleteRuleTransaction = connection.transaction(
    (ruleId: string, expectedVersion: number, nowMs: number): RuleSetState => {
      const current = requireRuleRow(connection, ruleId);
      assertVersion(current.version, expectedVersion, 'RULE_VERSION_CONFLICT', 'Rule version no longer matches', {
        ruleId,
      });
      const deleted = connection
        .query<{ id: string }, [string, number]>('DELETE FROM rules WHERE id = ? AND version = ? RETURNING id')
        .get(ruleId, expectedVersion);
      if (deleted === null) {
        throw new SavedSearchRuleRepositoryError('RULE_VERSION_CONFLICT', 'Rule version no longer matches', {
          ruleId,
          currentVersion: requireRuleRow(connection, ruleId).version,
        });
      }
      bumpRuleSet(connection, nowMs);
      return readRuleSet(connection);
    },
  );

  const reorderRulesTransaction = connection.transaction(
    (request: RuleReorderRequest & { nowMs: number }): { rules: Rule[]; ruleSet: RuleSetState } => {
      const currentRuleSet = readRuleSet(connection);
      if (currentRuleSet.version !== request.expectedRuleSetVersion) {
        throw new SavedSearchRuleRepositoryError('RULE_SET_VERSION_CONFLICT', 'Rule set version no longer matches', {
          currentVersion: currentRuleSet.version,
        });
      }
      const rows = listRuleRows(connection);
      const currentIds = rows.map((row) => row.id).toSorted(codeUnitCompare);
      const requestedIds = request.ruleIds.toSorted(codeUnitCompare);
      if (currentIds.length !== requestedIds.length || currentIds.some((id, index) => requestedIds[index] !== id)) {
        throw new SavedSearchRuleRepositoryError(
          'RULE_REORDER_CONFLICT',
          'Rule reorder must contain every current Rule exactly once',
        );
      }
      if (rows.every((row, index) => request.ruleIds[index] === row.id && row.priority === index + 1)) {
        return { rules: rows.map(mapRuleRow), ruleSet: currentRuleSet };
      }
      const maximumPriority = rows.reduce((maximum, row) => Math.max(maximum, row.priority), 0);
      const byId = new Map(rows.map((row) => [row.id, row]));
      for (const [index, ruleId] of request.ruleIds.entries()) {
        connection
          .query('UPDATE rules SET priority = ? WHERE id = ?')
          .run(maximumPriority + rows.length + index + 1, ruleId);
      }
      for (const [index, ruleId] of request.ruleIds.entries()) {
        const nextPriority = index + 1;
        const previous = byId.get(ruleId);
        if (previous === undefined) throw new Error(`Rule disappeared during reorder: ${ruleId}`);
        connection
          .query(
            `UPDATE rules
             SET priority = ?, version = version + ?, updated_at_ms = ?
             WHERE id = ?`,
          )
          .run(nextPriority, previous.priority === nextPriority ? 0 : 1, request.nowMs, ruleId);
      }
      bumpRuleSet(connection, request.nowMs);
      return { rules: listRuleRows(connection).map(mapRuleRow), ruleSet: readRuleSet(connection) };
    },
  );

  return {
    createSavedSearch: (request) => createSavedSearchTransaction(request),
    listSavedSearches: () =>
      connection
        .query<SavedSearchRow, []>(`${SAVED_SEARCH_SELECT} ORDER BY normalized_name ASC, id ASC`)
        .all()
        .map(mapSavedSearchRow),
    getSavedSearch: (savedSearchId) => {
      const row = selectSavedSearchRow(connection, savedSearchId);
      return row === null ? null : mapSavedSearchRow(row);
    },
    updateSavedSearch: (request) => updateSavedSearchTransaction(request),
    deleteSavedSearch: (savedSearchId, expectedVersion) => deleteSavedSearchTransaction(savedSearchId, expectedVersion),
    createRule: (request) => createRuleTransaction(request),
    listRules: () => listRuleRows(connection).map(mapRuleRow),
    getRule: (ruleId) => {
      const row = selectRuleRow(connection, ruleId);
      return row === null ? null : mapRuleRow(row);
    },
    getRuleSet: () => readRuleSet(connection),
    updateRule: (request) => updateRuleTransaction(request),
    deleteRule: (ruleId, expectedVersion, nowMs) => deleteRuleTransaction(ruleId, expectedVersion, nowMs),
    reorderRules: (request) => reorderRulesTransaction(request),
  };
}

export function assertSavedSearchRuleIntegrity(connection: Database): void {
  try {
    checkSavedSearchRuleIntegrity(connection);
  } catch (error) {
    if (error instanceof SavedSearchRuleRepositoryError) throw error;
    throw integrityError('Saved Search and Rule data failed integrity validation', error);
  }
}

function checkSavedSearchRuleIntegrity(connection: Database): void {
  const stateRows = connection
    .query<RuleSetRow, []>('SELECT version, updated_at_ms FROM rule_set_state WHERE singleton_id = 1')
    .all();
  if (stateRows.length !== 1) {
    throw integrityError('Rule set state must contain exactly one singleton row');
  }
  ruleSetStateSchema.parse({
    version: stateRows[0]!.version,
    updatedAtMs: stateRows[0]!.updated_at_ms,
  });
  const priorities = new Set<number>();
  for (const row of listRuleRows(connection)) {
    mapRuleRow(row);
    assertDefinitionName(row.id, row.name, row.normalized_name);
    if (priorities.has(row.priority)) throw integrityError('Rule priorities must be unique');
    priorities.add(row.priority);
    assertDefinitionTagRefs(connection, 'rule_tag_refs', 'rule_id', row.id, parseCanonicalStoredQuery(row.query_json));
  }
  for (const row of connection.query<SavedSearchRow, []>(SAVED_SEARCH_SELECT).all()) {
    mapSavedSearchRow(row);
    assertDefinitionName(row.id, row.name, row.normalized_name);
    assertDefinitionTagRefs(
      connection,
      'saved_search_tag_refs',
      'saved_search_id',
      row.id,
      parseCanonicalStoredQuery(row.query_json),
    );
  }
  assertEvaluationAuditIntegrity(connection);
  const badDecision = connection
    .query<{ entry_id: string }, []>(
      `SELECT decisions.entry_id
       FROM entry_rule_decisions AS decisions
       LEFT JOIN rule_evaluation_items AS items
         ON items.run_id = decisions.run_id AND items.entry_id = decisions.entry_id
       WHERE items.entry_id IS NULL
          OR items.status <> 'matched'
          OR items.evaluated_revision_id <> decisions.evaluated_revision_id
          OR items.evaluated_index_generation <> decisions.evaluated_index_generation
          OR items.rule_set_version <> decisions.evaluated_rule_set_version
          OR items.matched_rule_id <> decisions.rule_id
          OR items.matched_rule_version <> decisions.rule_version
          OR items.decision <> decisions.decision
          OR items.evaluated_at_ms <> decisions.decided_at_ms
       LIMIT 1`,
    )
    .get();
  if (badDecision !== null) {
    throw integrityError(`Rule decision audit identity mismatch: ${badDecision.entry_id}`);
  }
  assertPendingEvaluationIntegrity(connection);
}

function assertDefinitionName(id: string, name: string, normalizedName: string): void {
  const expected = normalizeTagName(name);
  if (expected.name !== name || expected.normalizedName !== normalizedName) {
    throw integrityError(`Definition name identity is not normalized: ${id}`);
  }
}

function assertEvaluationAuditIntegrity(connection: Database): void {
  const runs = connection
    .query<IntegrityRunRow, []>(
      `SELECT
         id, trigger, target_json, idempotency_key, input_hash, retry_of_run_id,
         rule_set_version, index_generation, query_versions_json, status,
         candidate_count, matched_count, keep_count, exclude_count, unmatched_count,
         error_code, error_message, started_at_ms, completed_at_ms
       FROM rule_evaluation_runs`,
    )
    .all();
  const runRowsById = new Map(runs.map((run) => [run.id, run]));
  const targetsByRunId = new Map<string, RuleEvaluationTarget>();
  for (const row of runs) {
    const target = parseCanonicalEvaluationTarget(row.id, row.target_json);
    targetsByRunId.set(row.id, target);
    if (
      (target.kind === 'all-entries' && row.trigger !== 'history-replay') ||
      (target.kind === 'entry-ids' && row.trigger === 'history-replay')
    ) {
      throw integrityError(`Rule evaluation trigger does not match target: ${row.id}`);
    }
    ruleEvaluationRunSchema.parse({
      id: row.id,
      trigger: row.trigger,
      target,
      idempotencyKey: row.idempotency_key,
      inputHash: row.input_hash,
      retryOfRunId: row.retry_of_run_id,
      ruleSetVersion: row.rule_set_version,
      indexGeneration: row.index_generation,
      queryVersions: JSON.parse(row.query_versions_json),
      status: row.status,
      candidateCount: row.candidate_count,
      matchedCount: row.matched_count,
      keepCount: row.keep_count,
      excludeCount: row.exclude_count,
      unmatchedCount: row.unmatched_count,
      error:
        row.error_code === null || row.error_message === null
          ? null
          : { code: row.error_code, message: row.error_message },
      startedAtMs: row.started_at_ms,
      completedAtMs: row.completed_at_ms,
    });
    if (target.kind === 'entry-ids' && row.status === 'succeeded' && row.candidate_count !== target.entryIds.length) {
      throw integrityError(`Rule evaluation candidate count does not match explicit target: ${row.id}`);
    }
    if (row.retry_of_run_id !== null) {
      const previous = runRowsById.get(row.retry_of_run_id);
      if (
        row.trigger === 'feed-change' ||
        previous === undefined ||
        previous.id === row.id ||
        previous.status !== 'failed' ||
        previous.target_json !== row.target_json
      ) {
        throw integrityError(`Rule evaluation retry identity is invalid: ${row.id}`);
      }
    }
  }

  const itemRows = connection
    .query<IntegrityItemRow, []>(
      `SELECT
         run_id, entry_id, evaluated_revision_id, evaluated_index_generation,
         rule_set_version, status, evaluated_rules_json,
         matched_rule_id, matched_rule_version, matched_rule_name, matched_rule_priority,
         decision, evaluated_at_ms
       FROM rule_evaluation_items`,
    )
    .all();
  const stats = new Map<
    string,
    { candidateCount: number; matchedCount: number; keepCount: number; excludeCount: number; unmatchedCount: number }
  >();
  for (const row of itemRows) {
    const run = runRowsById.get(row.run_id);
    const target = targetsByRunId.get(row.run_id);
    if (run === undefined || target === undefined || run.status !== 'succeeded') {
      throw integrityError(`Rule evaluation item does not belong to a succeeded run: ${row.run_id}/${row.entry_id}`);
    }
    if (
      row.rule_set_version !== run.rule_set_version ||
      row.evaluated_index_generation !== run.index_generation ||
      row.evaluated_at_ms < run.started_at_ms ||
      row.evaluated_at_ms > run.completed_at_ms ||
      (target.kind === 'entry-ids' && !target.entryIds.includes(row.entry_id))
    ) {
      throw integrityError(`Rule evaluation item snapshot does not match run: ${row.run_id}/${row.entry_id}`);
    }
    const revisionOwner = connection
      .query<{ entry_id: string }, string>('SELECT entry_id FROM entry_revisions WHERE id = ?')
      .get(row.evaluated_revision_id);
    if (revisionOwner?.entry_id !== row.entry_id) {
      throw integrityError(`Rule evaluation item revision identity is invalid: ${row.run_id}/${row.entry_id}`);
    }
    const evaluatedRules = evaluatedRuleSchema.array().parse(JSON.parse(row.evaluated_rules_json));
    const item = ruleEvaluationItemSchema.parse({
      status: row.status,
      entryId: row.entry_id,
      evaluatedRevisionId: row.evaluated_revision_id,
      evaluatedIndexGeneration: row.evaluated_index_generation,
      ruleSetVersion: row.rule_set_version,
      evaluatedRules,
      ...(row.status === 'matched'
        ? {
            matchedRule: {
              ruleId: row.matched_rule_id,
              ruleVersion: row.matched_rule_version,
              name: row.matched_rule_name,
              priority: row.matched_rule_priority,
            },
            decision: row.decision,
          }
        : {}),
      evaluatedAtMs: row.evaluated_at_ms,
    });
    const runStats = stats.get(row.run_id) ?? {
      candidateCount: 0,
      matchedCount: 0,
      keepCount: 0,
      excludeCount: 0,
      unmatchedCount: 0,
    };
    runStats.candidateCount += 1;
    if (item.status === 'matched') {
      runStats.matchedCount += 1;
      if (item.decision === 'keep') runStats.keepCount += 1;
      else runStats.excludeCount += 1;
    } else {
      runStats.unmatchedCount += 1;
    }
    stats.set(row.run_id, runStats);
  }
  for (const run of runs) {
    const actual = stats.get(run.id) ?? {
      candidateCount: 0,
      matchedCount: 0,
      keepCount: 0,
      excludeCount: 0,
      unmatchedCount: 0,
    };
    if (run.status === 'failed') {
      if (actual.candidateCount !== 0) throw integrityError(`Failed Rule evaluation run contains items: ${run.id}`);
      continue;
    }
    if (
      run.candidate_count! < actual.candidateCount ||
      run.matched_count! < actual.matchedCount ||
      run.keep_count! < actual.keepCount ||
      run.exclude_count! < actual.excludeCount ||
      run.unmatched_count! < actual.unmatchedCount
    ) {
      throw integrityError(`Rule evaluation summary is smaller than its surviving audit items: ${run.id}`);
    }
  }
}

function parseCanonicalEvaluationTarget(runId: string, value: string): RuleEvaluationTarget {
  const parsed = ruleEvaluationTargetSchema.parse(JSON.parse(value));
  const canonical =
    parsed.kind === 'all-entries'
      ? parsed
      : { kind: 'entry-ids' as const, entryIds: parsed.entryIds.toSorted(codeUnitCompare) };
  if (JSON.stringify(canonical) !== value) {
    throw integrityError(`Rule evaluation target is not canonical: ${runId}`);
  }
  return canonical;
}

function assertPendingEvaluationIntegrity(connection: Database): void {
  const rows = connection
    .query<
      {
        entry_id: string;
        current_revision_id: string;
        status: string;
        last_run_id: string | null;
        last_error_code: string | null;
        last_error_message: string | null;
      },
      []
    >(
      `SELECT
         entry_id, current_revision_id, status, last_run_id,
         last_error_code, last_error_message
       FROM pending_rule_evaluations`,
    )
    .all();
  for (const row of rows) {
    const currentRevision = connection
      .query<{ id: string }, string>('SELECT id FROM entry_revisions WHERE entry_id = ? AND is_current = 1')
      .get(row.entry_id);
    if (currentRevision?.id !== row.current_revision_id) {
      throw integrityError(`Pending Rule evaluation revision identity is invalid: ${row.entry_id}`);
    }
    if (row.status !== 'failed') continue;
    const failedRun = connection
      .query<IntegrityRunRow, string>(
        `SELECT
           id, trigger, target_json, idempotency_key, input_hash, retry_of_run_id,
           rule_set_version, index_generation, query_versions_json, status,
           candidate_count, matched_count, keep_count, exclude_count, unmatched_count,
           error_code, error_message, started_at_ms, completed_at_ms
         FROM rule_evaluation_runs
         WHERE id = ?`,
      )
      .get(row.last_run_id!);
    if (
      failedRun === null ||
      failedRun.status !== 'failed' ||
      failedRun.error_code !== row.last_error_code ||
      failedRun.error_message !== row.last_error_message
    ) {
      throw integrityError(`Pending Rule evaluation failure does not match its run: ${row.entry_id}`);
    }
    const target = parseCanonicalEvaluationTarget(failedRun.id, failedRun.target_json);
    if (target.kind === 'entry-ids' && !target.entryIds.includes(row.entry_id)) {
      throw integrityError(`Pending Rule evaluation failure target is invalid: ${row.entry_id}`);
    }
  }
}

export function collectEntryQueryTagIds(query: CanonicalEntryQueryV1): string[] {
  const ids = new Set<string>();
  collectFilterTagIds(query.filter, ids);
  return [...ids].toSorted(codeUnitCompare);
}

function collectFilterTagIds(filter: EntryFilterNode | null, ids: Set<string>): void {
  if (filter === null || filter.type === 'scope') return;
  if (filter.type === 'tags-all') {
    for (const tagId of filter.tagIds) ids.add(tagId);
    return;
  }
  if (filter.type === 'not') {
    collectFilterTagIds(filter.child, ids);
    return;
  }
  for (const child of filter.children) collectFilterTagIds(child, ids);
}

function requireDefinitionName(input: string): { name: string; normalizedName: string } {
  try {
    return normalizeTagName(input);
  } catch (error) {
    throw new SavedSearchRuleRepositoryError(
      'INVALID_REQUEST',
      'Definition name must not be empty',
      {},
      {
        cause: error,
      },
    );
  }
}

function requireRuleQuery(query: EntryQueryV1): CanonicalEntryQueryV1 {
  try {
    return assertEntryQueryAllowedForRule(query);
  } catch (error) {
    throw new SavedSearchRuleRepositoryError(
      'INVALID_REQUEST',
      'Rules only support lexical or filter-only Entry queries',
      {},
      { cause: error },
    );
  }
}

function parseCanonicalStoredQuery(queryJson: string): CanonicalEntryQueryV1 {
  try {
    const parsedJson: unknown = JSON.parse(queryJson);
    const parsed = entryQueryV1Schema.parse(parsedJson);
    if (parsed.cursor !== undefined || stableEntryQueryJson(parsed) !== queryJson) {
      throw new Error('Stored Entry query is not canonical');
    }
    const { cursor: _cursor, ...canonical } = parsed;
    return canonical;
  } catch (error) {
    throw integrityError('Stored Entry query is invalid or noncanonical', error);
  }
}

function requireTags(connection: Database, tagIds: readonly string[]): void {
  for (const tagId of tagIds) {
    if (connection.query<{ id: string }, string>('SELECT id FROM tags WHERE id = ?').get(tagId) === null) {
      throw new SavedSearchRuleRepositoryError('TAG_NOT_FOUND', `Tag not found: ${tagId}`, { tagId });
    }
  }
}

function replaceTagRefs(
  connection: Database,
  table: 'saved_search_tag_refs' | 'rule_tag_refs',
  ownerColumn: 'saved_search_id' | 'rule_id',
  ownerId: string,
  tagIds: readonly string[],
): void {
  connection.query(`DELETE FROM ${table} WHERE ${ownerColumn} = ?`).run(ownerId);
  for (const tagId of tagIds) {
    connection.query(`INSERT INTO ${table} (${ownerColumn}, tag_id) VALUES (?, ?)`).run(ownerId, tagId);
  }
}

function assertDefinitionTagRefs(
  connection: Database,
  table: 'saved_search_tag_refs' | 'rule_tag_refs',
  ownerColumn: 'saved_search_id' | 'rule_id',
  ownerId: string,
  query: CanonicalEntryQueryV1,
): void {
  const expected = collectEntryQueryTagIds(query);
  const actual = connection
    .query<{ tag_id: string }, string>(`SELECT tag_id FROM ${table} WHERE ${ownerColumn} = ? ORDER BY tag_id ASC`)
    .all(ownerId)
    .map((row) => row.tag_id);
  if (expected.length !== actual.length || expected.some((tagId, index) => actual[index] !== tagId)) {
    throw integrityError(`Definition Tag references do not match query: ${ownerId}`);
  }
}

function mapSavedSearchRow(row: SavedSearchRow): SavedSearch {
  if (row.query_version !== 1) throw integrityError(`Unsupported Saved Search query version: ${row.id}`);
  return savedSearchSchema.parse({
    id: row.id,
    name: row.name,
    version: row.version,
    query: parseCanonicalStoredQuery(row.query_json),
    createdAtMs: row.created_at_ms,
    updatedAtMs: row.updated_at_ms,
  });
}

function mapRuleRow(row: RuleRow): Rule {
  if (row.query_version !== 1) throw integrityError(`Unsupported Rule query version: ${row.id}`);
  return ruleSchema.parse({
    id: row.id,
    name: row.name,
    version: row.version,
    priority: row.priority,
    enabled: row.enabled === 1,
    decision: row.decision,
    query: requireRuleQuery(parseCanonicalStoredQuery(row.query_json)),
    createdAtMs: row.created_at_ms,
    updatedAtMs: row.updated_at_ms,
  });
}

function selectSavedSearchRow(connection: Database, savedSearchId: string): SavedSearchRow | null {
  return connection.query<SavedSearchRow, string>(`${SAVED_SEARCH_SELECT} WHERE id = ?`).get(savedSearchId);
}

function requireSavedSearchRow(connection: Database, savedSearchId: string): SavedSearchRow {
  const row = selectSavedSearchRow(connection, savedSearchId);
  if (row === null) {
    throw new SavedSearchRuleRepositoryError('SAVED_SEARCH_NOT_FOUND', `Saved Search not found: ${savedSearchId}`, {
      savedSearchId,
    });
  }
  return row;
}

function requireSavedSearch(connection: Database, savedSearchId: string): SavedSearch {
  return mapSavedSearchRow(requireSavedSearchRow(connection, savedSearchId));
}

function selectRuleRow(connection: Database, ruleId: string): RuleRow | null {
  return connection.query<RuleRow, string>(`${RULE_SELECT} WHERE id = ?`).get(ruleId);
}

function requireRuleRow(connection: Database, ruleId: string): RuleRow {
  const row = selectRuleRow(connection, ruleId);
  if (row === null) {
    throw new SavedSearchRuleRepositoryError('RULE_NOT_FOUND', `Rule not found: ${ruleId}`, { ruleId });
  }
  return row;
}

function requireRule(connection: Database, ruleId: string): Rule {
  return mapRuleRow(requireRuleRow(connection, ruleId));
}

function listRuleRows(connection: Database): RuleRow[] {
  return connection.query<RuleRow, []>(`${RULE_SELECT} ORDER BY priority ASC, id ASC`).all();
}

function readRuleSet(connection: Database): RuleSetState {
  const row = connection
    .query<RuleSetRow, []>('SELECT version, updated_at_ms FROM rule_set_state WHERE singleton_id = 1')
    .get();
  if (row === null) throw integrityError('Rule set singleton is missing');
  return ruleSetStateSchema.parse({ version: row.version, updatedAtMs: row.updated_at_ms });
}

function bumpRuleSet(connection: Database, nowMs: number): void {
  const result = connection
    .query('UPDATE rule_set_state SET version = version + 1, updated_at_ms = ? WHERE singleton_id = 1')
    .run(nowMs);
  if (result.changes !== 1) throw integrityError('Rule set singleton is missing');
}

function mapSavedSearchConstraint(connection: Database, normalizedName: string, error: unknown): Error {
  const existing = connection
    .query<{ id: string }, string>('SELECT id FROM saved_searches WHERE normalized_name = ?')
    .get(normalizedName);
  if (existing !== null) {
    return new SavedSearchRuleRepositoryError('SAVED_SEARCH_NAME_CONFLICT', 'Saved Search name already exists', {
      existingSavedSearchId: existing.id,
    });
  }
  return integrityError('Failed to write Saved Search', error);
}

function mapRuleConstraint(connection: Database, normalizedName: string, priority: number, error: unknown): Error {
  const named = connection
    .query<{ id: string }, string>('SELECT id FROM rules WHERE normalized_name = ?')
    .get(normalizedName);
  if (named !== null) {
    return new SavedSearchRuleRepositoryError('RULE_NAME_CONFLICT', 'Rule name already exists', {
      existingRuleId: named.id,
    });
  }
  const prioritized = connection.query<{ id: string }, number>('SELECT id FROM rules WHERE priority = ?').get(priority);
  if (prioritized !== null) {
    return new SavedSearchRuleRepositoryError('RULE_PRIORITY_CONFLICT', 'Rule priority already exists', {
      existingRuleId: prioritized.id,
      priority,
    });
  }
  return integrityError('Failed to write Rule', error);
}

function assertVersion(
  currentVersion: number,
  expectedVersion: number,
  code: 'SAVED_SEARCH_VERSION_CONFLICT' | 'RULE_VERSION_CONFLICT',
  message: string,
  details: Record<string, unknown>,
): void {
  if (currentVersion !== expectedVersion) {
    throw new SavedSearchRuleRepositoryError(code, message, { ...details, currentVersion });
  }
}

function integrityError(message: string, cause?: unknown): SavedSearchRuleRepositoryError {
  return new SavedSearchRuleRepositoryError(
    'SAVED_SEARCH_RULE_INTEGRITY_ERROR',
    message,
    {},
    cause === undefined ? undefined : { cause },
  );
}

function codeUnitCompare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
