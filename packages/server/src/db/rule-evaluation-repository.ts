import { createHash } from 'node:crypto';

import type { Database } from 'bun:sqlite';

import {
  evaluatedRuleSchema,
  ruleDecisionStatusSchema,
  ruleEvaluationHistoryQuerySchema,
  ruleEvaluationItemSchema,
  ruleEvaluationRunSchema,
  ruleEvaluationTargetSchema,
  stableEntryQueryJson,
  type EvaluatedRule,
  type Rule,
  type RuleDecisionStatus,
  type RuleEvaluationHistoryQuery,
  type RuleEvaluationItem,
  type RuleEvaluationRun,
  type RuleEvaluationTarget,
  type RuleEvaluationTextTrace,
} from '@agent-collab/contracts';

import type { AdvancedSearchEntryEvaluation } from '../advanced-search/query-repository';
import type { EntryChangeSet } from './feed-repository';
import { SavedSearchRuleRepositoryError, type SavedSearchRuleRepository } from './saved-search-rule-repository';

type CandidateRow = {
  entry_id: string;
  revision_id: string;
  created_at_ms: number;
};

type CandidateWithRevisionRow = Omit<CandidateRow, 'revision_id'> & {
  revision_id: string | null;
};

type RunRow = {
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

type ItemRow = {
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

type DecisionRow = {
  entry_id: string;
  evaluated_revision_id: string;
  evaluated_index_generation: string;
  evaluated_rule_set_version: number;
  rule_id: string;
  rule_version: number;
  query_version: number;
  decision: string;
  run_id: string;
  decided_at_ms: number;
};

type PendingRow = {
  entry_id: string;
  current_revision_id: string;
  status: string;
  last_run_id: string | null;
  last_error_code: string | null;
  last_error_message: string | null;
  queued_at_ms: number;
};

export type RuleEvaluationSnapshot = {
  target: RuleEvaluationTarget;
  ruleSetVersion: number;
  indexGeneration: string;
  inputSnapshotHash: string;
  candidates: readonly CandidateRow[];
  items: RuleEvaluationItem[];
  candidateCount: number;
  matchedCount: number;
  keepCount: number;
  excludeCount: number;
  unmatchedCount: number;
};

export type RuleEvaluationRepository = {
  preview: (options: EvaluationOptions) => RuleEvaluationSnapshot;
  apply: (
    options: EvaluationOptions & {
      trigger: 'feed-change' | 'manual-apply' | 'history-replay';
      idempotencyKey: string;
      retryOfRunId?: string;
      createRunId: () => string;
    },
  ) => { run: RuleEvaluationRun; items: RuleEvaluationItem[]; replayed: boolean };
  enqueue: (changeSet: EntryChangeSet, nowMs: number) => { enqueuedEntryIds: string[] };
  pendingTarget: () => RuleEvaluationTarget | null;
  pendingRevisionIdentities: () => { entryId: string; revisionId: string }[];
  listRuns: (query: RuleEvaluationHistoryQuery) => { runs: RuleEvaluationRun[]; nextCursor: string | null };
  getRun: (runId: string) => { run: RuleEvaluationRun; items: RuleEvaluationItem[] } | null;
  getDecisionStatus: (entryId: string, indexGeneration: string) => RuleDecisionStatus;
};

type EvaluationOptions = {
  target: RuleEvaluationTarget;
  nowMs: number;
  getIndexGeneration: () => string;
  evaluateEntry: (input: { entryId: string; query: Rule['query'] }) => AdvancedSearchEntryEvaluation;
};

type AttemptIdentity = {
  runId: string;
  trigger: 'feed-change' | 'manual-apply' | 'history-replay';
  target: RuleEvaluationTarget;
  idempotencyKey: string;
  inputHash: string;
  retryOfRunId: string | null;
  ruleSetVersion: number;
  indexGeneration: string;
  nowMs: number;
  candidateEntryIds: string[];
};

const RUN_SELECT = `
SELECT
  id, trigger, target_json, idempotency_key, input_hash, retry_of_run_id,
  rule_set_version, index_generation, query_versions_json, status,
  candidate_count, matched_count, keep_count, exclude_count, unmatched_count,
  error_code, error_message, started_at_ms, completed_at_ms
FROM rule_evaluation_runs
`;
const ITEM_SELECT = `
SELECT
  run_id, entry_id, evaluated_revision_id, evaluated_index_generation,
  rule_set_version, status, evaluated_rules_json,
  matched_rule_id, matched_rule_version, matched_rule_name, matched_rule_priority,
  decision, evaluated_at_ms
FROM rule_evaluation_items
`;

export function createRuleEvaluationRepository(
  connection: Database,
  definitions: SavedSearchRuleRepository,
): RuleEvaluationRepository {
  const previewTransaction = connection.transaction((options: EvaluationOptions): RuleEvaluationSnapshot =>
    evaluateSnapshot(connection, definitions, options),
  );

  const applyTransaction = connection.transaction(
    (
      options: EvaluationOptions & {
        trigger: 'feed-change' | 'manual-apply' | 'history-replay';
        idempotencyKey: string;
        retryOfRunId?: string;
        createRunId: () => string;
      },
      capture: (identity: AttemptIdentity) => void,
    ): { run: RuleEvaluationRun; items: RuleEvaluationItem[]; replayed: boolean } => {
      const target = normalizeTarget(options.target);
      const indexGeneration = options.getIndexGeneration();
      const ruleSet = definitions.getRuleSet();
      const rules = definitions.listRules();
      const candidates = readCandidates(connection, target);
      const inputHash = createInputSnapshotHash(target, candidates, rules, ruleSet.version, indexGeneration);
      const existing = selectRunByIdempotencyKey(connection, options.idempotencyKey);
      if (existing !== null) {
        if (existing.input_hash !== inputHash) {
          throw new SavedSearchRuleRepositoryError(
            'INVALID_REQUEST',
            'Rule run idempotency key was already used for different current input',
            { conflictCode: 'RULE_RUN_IDEMPOTENCY_CONFLICT' },
          );
        }
        const run = mapRunRow(existing);
        return { run, items: readRunItems(connection, run.id), replayed: true };
      }
      validateRetry(connection, options.retryOfRunId, target);
      const identity: AttemptIdentity = {
        runId: options.createRunId(),
        trigger: options.trigger,
        target,
        idempotencyKey: options.idempotencyKey,
        inputHash,
        retryOfRunId: options.retryOfRunId ?? null,
        ruleSetVersion: ruleSet.version,
        indexGeneration,
        nowMs: options.nowMs,
        candidateEntryIds: candidates.map((candidate) => candidate.entry_id),
      };
      capture(identity);
      const snapshot = evaluatePreparedSnapshot(
        target,
        candidates,
        rules,
        ruleSet.version,
        indexGeneration,
        inputHash,
        options,
      );
      insertSucceededRun(connection, identity, snapshot);
      for (const item of snapshot.items) {
        insertEvaluationItem(connection, identity.runId, item);
        if (item.status === 'matched') {
          upsertDecision(connection, identity.runId, item);
        } else {
          connection.query('DELETE FROM entry_rule_decisions WHERE entry_id = ?').run(item.entryId);
        }
      }
      for (const candidate of candidates) {
        connection
          .query(
            `DELETE FROM pending_rule_evaluations
             WHERE entry_id = ? AND current_revision_id = ?`,
          )
          .run(candidate.entry_id, candidate.revision_id);
      }
      return {
        run: requireRun(connection, identity.runId),
        items: readRunItems(connection, identity.runId),
        replayed: false,
      };
    },
  );

  const enqueueTransaction = connection.transaction(
    (changeSet: EntryChangeSet, nowMs: number): { enqueuedEntryIds: string[] } => {
      const entryIds = [...new Set([...changeSet.insertedEntryIds, ...changeSet.revisedEntryIds])].toSorted(
        codeUnitCompare,
      );
      const upsert = connection.query(
        `INSERT INTO pending_rule_evaluations (
           entry_id, current_revision_id, status, last_run_id,
           last_error_code, last_error_message, queued_at_ms, updated_at_ms
         ) VALUES (?, ?, 'pending', NULL, NULL, NULL, ?, ?)
         ON CONFLICT(entry_id) DO UPDATE SET
           current_revision_id = excluded.current_revision_id,
           status = 'pending',
           last_run_id = NULL,
           last_error_code = NULL,
           last_error_message = NULL,
           queued_at_ms = excluded.queued_at_ms,
           updated_at_ms = excluded.updated_at_ms`,
      );
      for (const entryId of entryIds) {
        const revision = connection
          .query<{ id: string }, string>('SELECT id FROM entry_revisions WHERE entry_id = ? AND is_current = 1')
          .get(entryId);
        if (revision === null) {
          throw new SavedSearchRuleRepositoryError(
            'SAVED_SEARCH_RULE_INTEGRITY_ERROR',
            `Current revision is missing for Rule enqueue: ${entryId}`,
          );
        }
        upsert.run(entryId, revision.id, nowMs, nowMs);
      }
      return { enqueuedEntryIds: entryIds };
    },
  );

  return {
    preview: (options) => previewTransaction({ ...options, target: normalizeTarget(options.target) }),
    apply: (options) => {
      let attempted: AttemptIdentity | undefined;
      try {
        return applyTransaction(options, (identity) => {
          attempted = identity;
        });
      } catch (error) {
        if (error instanceof SavedSearchRuleRepositoryError && error.details.conflictCode !== undefined) throw error;
        if (attempted === undefined) throw error;
        const failed = recordFailedRun(connection, attempted, stableEvaluationError(error));
        if (attempted.trigger === 'feed-change') {
          markPendingFailed(connection, attempted.candidateEntryIds, failed);
        }
        return { run: failed, items: [], replayed: false };
      }
    },
    enqueue: (changeSet, nowMs) => enqueueTransaction(changeSet, nowMs),
    pendingTarget: () => {
      const entryIds = connection
        .query<{ entry_id: string }, []>(
          `SELECT entry_id
           FROM pending_rule_evaluations
           WHERE status = 'pending'
           ORDER BY entry_id ASC`,
        )
        .all()
        .map((row) => row.entry_id);
      return entryIds.length === 0 ? null : { kind: 'entry-ids', entryIds };
    },
    pendingRevisionIdentities: () =>
      connection
        .query<{ entry_id: string; current_revision_id: string }, []>(
          `SELECT entry_id, current_revision_id
           FROM pending_rule_evaluations
           WHERE status = 'pending'
           ORDER BY entry_id ASC`,
        )
        .all()
        .map((row) => ({ entryId: row.entry_id, revisionId: row.current_revision_id })),
    listRuns: (query) => listRuns(connection, query),
    getRun: (runId) => {
      const row = selectRun(connection, runId);
      return row === null ? null : { run: mapRunRow(row), items: readRunItems(connection, runId) };
    },
    getDecisionStatus: (entryId, indexGeneration) =>
      readDecisionStatus(connection, definitions, entryId, indexGeneration),
  };
}

function evaluateSnapshot(
  connection: Database,
  definitions: SavedSearchRuleRepository,
  options: EvaluationOptions,
): RuleEvaluationSnapshot {
  const target = normalizeTarget(options.target);
  const indexGeneration = options.getIndexGeneration();
  const ruleSet = definitions.getRuleSet();
  const rules = definitions.listRules();
  const candidates = readCandidates(connection, target);
  const inputSnapshotHash = createInputSnapshotHash(target, candidates, rules, ruleSet.version, indexGeneration);
  return evaluatePreparedSnapshot(
    target,
    candidates,
    rules,
    ruleSet.version,
    indexGeneration,
    inputSnapshotHash,
    options,
  );
}

function evaluatePreparedSnapshot(
  target: RuleEvaluationTarget,
  candidates: readonly CandidateRow[],
  rules: readonly Rule[],
  ruleSetVersion: number,
  indexGeneration: string,
  inputSnapshotHash: string,
  options: Pick<EvaluationOptions, 'nowMs' | 'evaluateEntry'>,
): RuleEvaluationSnapshot {
  const enabledRules = rules.filter((rule) => rule.enabled);
  const items = candidates.map((candidate) =>
    evaluateCandidate(candidate, enabledRules, ruleSetVersion, indexGeneration, options),
  );
  let matchedCount = 0;
  let keepCount = 0;
  let excludeCount = 0;
  for (const item of items) {
    if (item.status !== 'matched') continue;
    matchedCount += 1;
    if (item.decision === 'keep') keepCount += 1;
    else excludeCount += 1;
  }
  return {
    target,
    ruleSetVersion,
    indexGeneration,
    inputSnapshotHash,
    candidates,
    items,
    candidateCount: candidates.length,
    matchedCount,
    keepCount,
    excludeCount,
    unmatchedCount: candidates.length - matchedCount,
  };
}

function evaluateCandidate(
  candidate: CandidateRow,
  rules: readonly Rule[],
  ruleSetVersion: number,
  indexGeneration: string,
  options: Pick<EvaluationOptions, 'nowMs' | 'evaluateEntry'>,
): RuleEvaluationItem {
  const evaluatedRules: EvaluatedRule[] = [];
  for (const rule of rules) {
    const evaluation = options.evaluateEntry({ entryId: candidate.entry_id, query: rule.query });
    if (
      evaluation.entryId !== candidate.entry_id ||
      evaluation.indexedSource.baseRevisionId !== candidate.revision_id ||
      evaluation.indexedSource.indexGeneration !== indexGeneration
    ) {
      throw new SavedSearchRuleRepositoryError(
        'SAVED_SEARCH_RULE_INTEGRITY_ERROR',
        `Advanced Search evaluation identity mismatch: ${candidate.entry_id}`,
      );
    }
    const evaluated = evaluatedRuleSchema.parse({
      ruleId: rule.id,
      ruleVersion: rule.version,
      name: rule.name,
      priority: rule.priority,
      queryVersion: rule.query.queryVersion,
      matched: evaluation.matched,
      queryTrace: {
        text: mapLexicalTrace(evaluation),
        filter: evaluation.filterTrace,
      },
    });
    evaluatedRules.push(evaluated);
    if (!evaluation.matched) continue;
    return ruleEvaluationItemSchema.parse({
      status: 'matched',
      entryId: candidate.entry_id,
      evaluatedRevisionId: candidate.revision_id,
      evaluatedIndexGeneration: indexGeneration,
      ruleSetVersion,
      evaluatedRules,
      matchedRule: {
        ruleId: rule.id,
        ruleVersion: rule.version,
        name: rule.name,
        priority: rule.priority,
      },
      decision: rule.decision,
      evaluatedAtMs: options.nowMs,
    });
  }
  return ruleEvaluationItemSchema.parse({
    status: 'unmatched',
    entryId: candidate.entry_id,
    evaluatedRevisionId: candidate.revision_id,
    evaluatedIndexGeneration: indexGeneration,
    ruleSetVersion,
    evaluatedRules,
    evaluatedAtMs: options.nowMs,
  });
}

function mapLexicalTrace(evaluation: AdvancedSearchEntryEvaluation): RuleEvaluationTextTrace | null {
  if (evaluation.lexical === null) return null;
  return {
    retrieval: 'lexical',
    matched: evaluation.lexical.matched,
    bm25: evaluation.lexical.bm25,
    matchedFields: evaluation.lexical.matchedFields,
    excerpt: evaluation.lexical.excerpt,
  };
}

function readCandidates(connection: Database, target: RuleEvaluationTarget): CandidateRow[] {
  const rows = connection
    .query<CandidateWithRevisionRow, []>(
      `SELECT entries.id AS entry_id, revisions.id AS revision_id, entries.created_at_ms
       FROM entries
       LEFT JOIN entry_revisions AS revisions
         ON revisions.entry_id = entries.id AND revisions.is_current = 1`,
    )
    .all();
  if (target.kind === 'all-entries') {
    const missingRevision = rows.find((row) => row.revision_id === null);
    if (missingRevision !== undefined) {
      throw new SavedSearchRuleRepositoryError(
        'SAVED_SEARCH_RULE_INTEGRITY_ERROR',
        `Current revision is missing for Rule evaluation: ${missingRevision.entry_id}`,
      );
    }
    return rows
      .map((row) => ({ ...row, revision_id: row.revision_id! }))
      .toSorted(
        (left, right) => right.created_at_ms - left.created_at_ms || codeUnitCompare(right.entry_id, left.entry_id),
      );
  }
  const byId = new Map(rows.map((row) => [row.entry_id, row]));
  const missing = target.entryIds.find((entryId) => !byId.has(entryId));
  if (missing !== undefined) {
    throw new SavedSearchRuleRepositoryError('INVALID_REQUEST', `Entry not found: ${missing}`, {
      conflictCode: 'ENTRY_NOT_FOUND',
      entryId: missing,
    });
  }
  const missingRevision = target.entryIds.find((entryId) => byId.get(entryId)!.revision_id === null);
  if (missingRevision !== undefined) {
    throw new SavedSearchRuleRepositoryError(
      'SAVED_SEARCH_RULE_INTEGRITY_ERROR',
      `Current revision is missing for Rule evaluation: ${missingRevision}`,
    );
  }
  return target.entryIds
    .map((entryId) => {
      const row = byId.get(entryId)!;
      return { ...row, revision_id: row.revision_id! };
    })
    .toSorted(
      (left, right) => right.created_at_ms - left.created_at_ms || codeUnitCompare(right.entry_id, left.entry_id),
    );
}

function createInputSnapshotHash(
  target: RuleEvaluationTarget,
  candidates: readonly CandidateRow[],
  rules: readonly Rule[],
  ruleSetVersion: number,
  indexGeneration: string,
): string {
  return sha256(
    JSON.stringify({
      target,
      candidates: candidates.map((candidate) => ({
        entryId: candidate.entry_id,
        revisionId: candidate.revision_id,
        createdAtMs: candidate.created_at_ms,
      })),
      rules: rules.map((rule) => ({
        id: rule.id,
        version: rule.version,
        priority: rule.priority,
        enabled: rule.enabled,
        decision: rule.decision,
        query: stableEntryQueryJson(rule.query),
      })),
      ruleSetVersion,
      indexGeneration,
      queryVersions: [1],
    }),
  );
}

function insertSucceededRun(connection: Database, identity: AttemptIdentity, snapshot: RuleEvaluationSnapshot): void {
  connection
    .query(
      `INSERT INTO rule_evaluation_runs (
         id, trigger, target_json, idempotency_key, input_hash, retry_of_run_id,
         rule_set_version, index_generation, query_versions_json, status,
         candidate_count, matched_count, keep_count, exclude_count, unmatched_count,
         error_code, error_message, started_at_ms, completed_at_ms
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '[1]', 'succeeded', ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`,
    )
    .run(
      identity.runId,
      identity.trigger,
      JSON.stringify(identity.target),
      identity.idempotencyKey,
      identity.inputHash,
      identity.retryOfRunId,
      identity.ruleSetVersion,
      identity.indexGeneration,
      snapshot.candidateCount,
      snapshot.matchedCount,
      snapshot.keepCount,
      snapshot.excludeCount,
      snapshot.unmatchedCount,
      identity.nowMs,
      identity.nowMs,
    );
}

function insertEvaluationItem(connection: Database, runId: string, item: RuleEvaluationItem): void {
  connection
    .query(
      `INSERT INTO rule_evaluation_items (
         run_id, entry_id, evaluated_revision_id, evaluated_index_generation,
         rule_set_version, status, evaluated_rules_json,
         matched_rule_id, matched_rule_version, matched_rule_name, matched_rule_priority,
         decision, evaluated_at_ms
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      runId,
      item.entryId,
      item.evaluatedRevisionId,
      item.evaluatedIndexGeneration,
      item.ruleSetVersion,
      item.status,
      JSON.stringify(item.evaluatedRules),
      item.status === 'matched' ? item.matchedRule.ruleId : null,
      item.status === 'matched' ? item.matchedRule.ruleVersion : null,
      item.status === 'matched' ? item.matchedRule.name : null,
      item.status === 'matched' ? item.matchedRule.priority : null,
      item.status === 'matched' ? item.decision : null,
      item.evaluatedAtMs,
    );
}

function upsertDecision(
  connection: Database,
  runId: string,
  item: Extract<RuleEvaluationItem, { status: 'matched' }>,
): void {
  connection
    .query(
      `INSERT INTO entry_rule_decisions (
         entry_id, evaluated_revision_id, evaluated_index_generation,
         evaluated_rule_set_version, rule_id, rule_version, query_version,
         decision, run_id, decided_at_ms
       ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
       ON CONFLICT(entry_id) DO UPDATE SET
         evaluated_revision_id = excluded.evaluated_revision_id,
         evaluated_index_generation = excluded.evaluated_index_generation,
         evaluated_rule_set_version = excluded.evaluated_rule_set_version,
         rule_id = excluded.rule_id,
         rule_version = excluded.rule_version,
         query_version = excluded.query_version,
         decision = excluded.decision,
         run_id = excluded.run_id,
         decided_at_ms = excluded.decided_at_ms`,
    )
    .run(
      item.entryId,
      item.evaluatedRevisionId,
      item.evaluatedIndexGeneration,
      item.ruleSetVersion,
      item.matchedRule.ruleId,
      item.matchedRule.ruleVersion,
      item.decision,
      runId,
      item.evaluatedAtMs,
    );
}

function recordFailedRun(
  connection: Database,
  identity: AttemptIdentity,
  error: { code: string; message: string },
): RuleEvaluationRun {
  connection.transaction(() => {
    connection
      .query(
        `INSERT INTO rule_evaluation_runs (
           id, trigger, target_json, idempotency_key, input_hash, retry_of_run_id,
           rule_set_version, index_generation, query_versions_json, status,
           candidate_count, matched_count, keep_count, exclude_count, unmatched_count,
           error_code, error_message, started_at_ms, completed_at_ms
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '[1]', 'failed',
           NULL, NULL, NULL, NULL, NULL, ?, ?, ?, ?)`,
      )
      .run(
        identity.runId,
        identity.trigger,
        JSON.stringify(identity.target),
        identity.idempotencyKey,
        identity.inputHash,
        identity.retryOfRunId,
        identity.ruleSetVersion,
        identity.indexGeneration,
        error.code,
        error.message,
        identity.nowMs,
        identity.nowMs,
      );
  })();
  return requireRun(connection, identity.runId);
}

function markPendingFailed(connection: Database, entryIds: readonly string[], run: RuleEvaluationRun): void {
  if (run.status !== 'failed') return;
  connection.transaction(() => {
    for (const entryId of entryIds) {
      connection
        .query(
          `UPDATE pending_rule_evaluations
           SET
             status = 'failed',
             last_run_id = ?,
             last_error_code = ?,
             last_error_message = ?,
             updated_at_ms = ?
           WHERE entry_id = ?`,
        )
        .run(run.id, run.error.code, run.error.message, run.completedAtMs, entryId);
    }
  })();
}

function validateRetry(connection: Database, retryOfRunId: string | undefined, target: RuleEvaluationTarget): void {
  if (retryOfRunId === undefined) return;
  const previous = selectRun(connection, retryOfRunId);
  if (previous === null || previous.status !== 'failed' || previous.target_json !== JSON.stringify(target)) {
    throw new SavedSearchRuleRepositoryError(
      'INVALID_REQUEST',
      'Rule retry must reference a failed run with the same target',
      { conflictCode: 'RULE_RETRY_CONFLICT', retryOfRunId },
    );
  }
}

function selectRunByIdempotencyKey(connection: Database, key: string): RunRow | null {
  return connection.query<RunRow, string>(`${RUN_SELECT} WHERE idempotency_key = ?`).get(key);
}

function selectRun(connection: Database, runId: string): RunRow | null {
  return connection.query<RunRow, string>(`${RUN_SELECT} WHERE id = ?`).get(runId);
}

function requireRun(connection: Database, runId: string): RuleEvaluationRun {
  const row = selectRun(connection, runId);
  if (row === null) throw new Error(`Rule evaluation run disappeared: ${runId}`);
  return mapRunRow(row);
}

function mapRunRow(row: RunRow): RuleEvaluationRun {
  return ruleEvaluationRunSchema.parse({
    id: row.id,
    trigger: row.trigger,
    target: parseTarget(row.target_json),
    idempotencyKey: row.idempotency_key,
    inputHash: row.input_hash,
    retryOfRunId: row.retry_of_run_id,
    ruleSetVersion: row.rule_set_version,
    indexGeneration: row.index_generation,
    queryVersions: parseQueryVersions(row.query_versions_json),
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
}

function readRunItems(connection: Database, runId: string): RuleEvaluationItem[] {
  return connection
    .query<ItemRow, string>(`${ITEM_SELECT} WHERE run_id = ? ORDER BY evaluated_at_ms ASC, entry_id ASC`)
    .all(runId)
    .map(mapItemRow);
}

function mapItemRow(row: ItemRow): RuleEvaluationItem {
  const evaluatedRules = evaluatedRuleSchema.array().parse(JSON.parse(row.evaluated_rules_json));
  return ruleEvaluationItemSchema.parse({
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
}

function listRuns(
  connection: Database,
  query: RuleEvaluationHistoryQuery,
): { runs: RuleEvaluationRun[]; nextCursor: string | null } {
  const parsed = ruleEvaluationHistoryQuerySchema.parse(query);
  const cursor = parsed.cursor === undefined ? null : decodeHistoryCursor(parsed.cursor);
  const rows =
    cursor === null
      ? connection
          .query<RunRow, number>(`${RUN_SELECT} ORDER BY completed_at_ms DESC, id DESC LIMIT ?`)
          .all(parsed.limit + 1)
      : connection
          .query<RunRow, [number, number, string, number]>(
            `${RUN_SELECT}
             WHERE completed_at_ms < ? OR (completed_at_ms = ? AND id < ?)
             ORDER BY completed_at_ms DESC, id DESC
             LIMIT ?`,
          )
          .all(cursor.completedAtMs, cursor.completedAtMs, cursor.id, parsed.limit + 1);
  const page = rows.slice(0, parsed.limit);
  const last = page.at(-1);
  return {
    runs: page.map(mapRunRow),
    nextCursor:
      rows.length > parsed.limit && last !== undefined
        ? encodeHistoryCursor({ completedAtMs: last.completed_at_ms, id: last.id })
        : null,
  };
}

function readDecisionStatus(
  connection: Database,
  definitions: SavedSearchRuleRepository,
  entryId: string,
  indexGeneration: string,
): RuleDecisionStatus {
  const currentRevision = connection
    .query<{ id: string }, string>('SELECT id FROM entry_revisions WHERE entry_id = ? AND is_current = 1')
    .get(entryId);
  if (currentRevision === null) {
    throw new SavedSearchRuleRepositoryError('INVALID_REQUEST', `Entry not found: ${entryId}`, {
      conflictCode: 'ENTRY_NOT_FOUND',
      entryId,
    });
  }
  const pending = connection
    .query<PendingRow, string>(
      `SELECT
         entry_id, current_revision_id, status, last_run_id,
         last_error_code, last_error_message, queued_at_ms
       FROM pending_rule_evaluations
       WHERE entry_id = ?`,
    )
    .get(entryId);
  if (pending?.status === 'pending') {
    return ruleDecisionStatusSchema.parse({
      status: 'pending',
      entryId,
      revisionId: pending.current_revision_id,
      queuedAtMs: pending.queued_at_ms,
    });
  }
  if (
    pending?.status === 'failed' &&
    pending.last_run_id !== null &&
    pending.last_error_code !== null &&
    pending.last_error_message !== null
  ) {
    return ruleDecisionStatusSchema.parse({
      status: 'failed',
      entryId,
      runId: pending.last_run_id,
      code: pending.last_error_code,
      message: pending.last_error_message,
    });
  }
  const decision = connection
    .query<DecisionRow, string>(
      `SELECT
         entry_id, evaluated_revision_id, evaluated_index_generation,
         evaluated_rule_set_version, rule_id, rule_version, query_version,
         decision, run_id, decided_at_ms
       FROM entry_rule_decisions
       WHERE entry_id = ?`,
    )
    .get(entryId);
  if (decision !== null) {
    const mapped = {
      entryId: decision.entry_id,
      evaluatedRevisionId: decision.evaluated_revision_id,
      evaluatedIndexGeneration: decision.evaluated_index_generation,
      evaluatedRuleSetVersion: decision.evaluated_rule_set_version,
      ruleId: decision.rule_id,
      ruleVersion: decision.rule_version,
      queryVersion: decision.query_version,
      decision: decision.decision,
      runId: decision.run_id,
      decidedAtMs: decision.decided_at_ms,
    };
    const isCurrent =
      decision.evaluated_revision_id === currentRevision.id &&
      decision.evaluated_index_generation === indexGeneration &&
      decision.evaluated_rule_set_version === definitions.getRuleSet().version;
    return ruleDecisionStatusSchema.parse({
      status: isCurrent ? 'current' : 'stale',
      entryId,
      decision: mapped,
    });
  }
  const unmatched = connection
    .query<{ run_id: string; evaluated_at_ms: number }, string>(
      `SELECT items.run_id, items.evaluated_at_ms
       FROM rule_evaluation_items AS items
       JOIN rule_evaluation_runs AS runs ON runs.id = items.run_id
       WHERE items.entry_id = ? AND items.status = 'unmatched' AND runs.status = 'succeeded'
       ORDER BY items.evaluated_at_ms DESC, items.run_id DESC
       LIMIT 1`,
    )
    .get(entryId);
  if (unmatched !== null) {
    return ruleDecisionStatusSchema.parse({
      status: 'unmatched',
      entryId,
      runId: unmatched.run_id,
      evaluatedAtMs: unmatched.evaluated_at_ms,
    });
  }
  return { status: 'unevaluated', entryId };
}

function normalizeTarget(target: RuleEvaluationTarget): RuleEvaluationTarget {
  const parsed = ruleEvaluationTargetSchema.parse(target);
  return parsed.kind === 'all-entries'
    ? parsed
    : { kind: 'entry-ids', entryIds: parsed.entryIds.toSorted(codeUnitCompare) };
}

function parseTarget(value: string): RuleEvaluationTarget {
  return ruleEvaluationTargetSchema.parse(JSON.parse(value));
}

function parseQueryVersions(value: string): [1] {
  const parsed: unknown = JSON.parse(value);
  if (!Array.isArray(parsed) || parsed.length !== 1 || parsed[0] !== 1) {
    throw new Error('Rule evaluation query versions are corrupted');
  }
  return [1];
}

function stableEvaluationError(error: unknown): { code: string; message: string } {
  if (error instanceof SavedSearchRuleRepositoryError) return { code: error.code, message: error.message };
  if (error instanceof Error && 'code' in error && typeof (error as Error & { code?: unknown }).code === 'string') {
    return { code: (error as Error & { code: string }).code, message: error.message };
  }
  return {
    code: 'RULE_EVALUATION_FAILED',
    message: error instanceof Error ? error.message : String(error),
  };
}

function encodeHistoryCursor(value: { completedAtMs: number; id: string }): string {
  return Buffer.from(JSON.stringify({ version: 1, ...value }), 'utf8').toString('base64url');
}

function decodeHistoryCursor(cursor: string): { completedAtMs: number; id: string } {
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (
      typeof value !== 'object' ||
      value === null ||
      (value as { version?: unknown }).version !== 1 ||
      !Number.isSafeInteger((value as { completedAtMs?: unknown }).completedAtMs) ||
      (value as { completedAtMs: number }).completedAtMs < 0 ||
      typeof (value as { id?: unknown }).id !== 'string' ||
      (value as { id: string }).id.length === 0
    ) {
      throw new Error('Invalid Rule history cursor');
    }
    return value as { completedAtMs: number; id: string };
  } catch (error) {
    throw new SavedSearchRuleRepositoryError('INVALID_REQUEST', 'Invalid Rule history cursor', {}, { cause: error });
  }
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function codeUnitCompare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
