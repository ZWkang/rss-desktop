import { createHash, randomUUID } from 'node:crypto';

import {
  ruleEvaluationApplyRequestSchema,
  ruleEvaluationHistoryQuerySchema,
  ruleEvaluationPreviewCursorPayloadSchema,
  ruleEvaluationPreviewRequestSchema,
  type RuleDecisionStatus,
  type RuleEvaluationApplyRequest,
  type RuleEvaluationHistoryQuery,
  type RuleEvaluationItem,
  type RuleEvaluationPreviewRequest,
  type RuleEvaluationPreviewCursorPayload,
  type RuleEvaluationPreviewResponse,
  type RuleEvaluationRun,
} from '@agent-collab/contracts';

import type { AdvancedSearchEntryEvaluator } from '../advanced-search/query-repository';
import type { AdvancedSearchService } from '../advanced-search/service';
import type { EntryChangeSet } from '../db/feed-repository';
import type { RuleEvaluationRepository, RuleEvaluationSnapshot } from '../db/rule-evaluation-repository';
import type { SavedSearchRuleRepository } from '../db/saved-search-rule-repository';

export type RuleEvaluationServiceErrorCode =
  'RULE_PREVIEW_CURSOR_INVALID' | 'RULE_PREVIEW_STALE' | 'RULE_RUN_NOT_FOUND';

export class RuleEvaluationServiceError extends Error {
  constructor(
    readonly code: RuleEvaluationServiceErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'RuleEvaluationServiceError';
  }
}

export type RuleEvaluationService = {
  preview: (request: RuleEvaluationPreviewRequest) => RuleEvaluationPreviewResponse['data'];
  apply: (request: RuleEvaluationApplyRequest) => {
    run: RuleEvaluationRun;
    replayed: boolean;
  };
  listRuns: (query: RuleEvaluationHistoryQuery) => {
    runs: RuleEvaluationRun[];
    nextCursor: string | null;
  };
  getRun: (runId: string) => { run: RuleEvaluationRun; items: RuleEvaluationItem[] };
  getDecisionStatus: (entryId: string) => RuleDecisionStatus;
  enqueue: (changeSet: EntryChangeSet) => { enqueuedEntryIds: string[] };
  evaluatePending: () => { run: RuleEvaluationRun; replayed: boolean } | null;
};

export function createRuleEvaluationService(options: {
  repository: RuleEvaluationRepository;
  definitions: SavedSearchRuleRepository;
  evaluator: AdvancedSearchEntryEvaluator;
  advancedSearchService: AdvancedSearchService;
  createRunId?: () => string;
  now?: () => number;
}): RuleEvaluationService {
  const now = options.now ?? Date.now;
  const createRunId = options.createRunId ?? randomUUID;
  const getIndexGeneration = () => options.advancedSearchService.getStatus().indexGeneration;
  const evaluationOptions = () => ({
    nowMs: now(),
    getIndexGeneration,
    evaluateEntry: options.evaluator.evaluate,
  });

  return {
    preview: (request) => {
      const parsed = ruleEvaluationPreviewRequestSchema.parse(request);
      const snapshot = options.repository.preview({ target: parsed.target, ...evaluationOptions() });
      return paginatePreview(snapshot, parsed);
    },
    apply: (request) => {
      const parsed = ruleEvaluationApplyRequestSchema.parse(request);
      const result = options.repository.apply({
        ...parsed,
        trigger: parsed.target.kind === 'entry-ids' ? 'manual-apply' : 'history-replay',
        createRunId,
        ...evaluationOptions(),
      });
      return { run: result.run, replayed: result.replayed };
    },
    listRuns: (query) => options.repository.listRuns(ruleEvaluationHistoryQuerySchema.parse(query)),
    getRun: (runId) => {
      const detail = options.repository.getRun(runId);
      if (detail === null) {
        throw new RuleEvaluationServiceError('RULE_RUN_NOT_FOUND', `Rule evaluation run not found: ${runId}`);
      }
      return detail;
    },
    getDecisionStatus: (entryId) => options.repository.getDecisionStatus(entryId, getIndexGeneration()),
    enqueue: (changeSet) => options.repository.enqueue(changeSet, now()),
    evaluatePending: () => {
      const target = options.repository.pendingTarget();
      if (target === null) return null;
      const indexGeneration = getIndexGeneration();
      const revisions = options.repository.pendingRevisionIdentities();
      const idempotencyKey = `feed-change:${sha256(
        JSON.stringify({
          revisions,
          indexGeneration,
          ruleSetVersion: options.definitions.getRuleSet().version,
          queryVersions: [1],
        }),
      )}`;
      const result = options.repository.apply({
        target,
        trigger: 'feed-change',
        idempotencyKey,
        createRunId,
        nowMs: now(),
        getIndexGeneration: () => indexGeneration,
        evaluateEntry: options.evaluator.evaluate,
      });
      return { run: result.run, replayed: result.replayed };
    },
  };
}

function paginatePreview(
  snapshot: RuleEvaluationSnapshot,
  request: RuleEvaluationPreviewRequest,
): RuleEvaluationPreviewResponse['data'] {
  const targetHash = sha256(JSON.stringify(snapshot.target));
  const cursor = request.cursor === undefined ? null : decodePreviewCursor(request.cursor);
  let startIndex = 0;
  if (cursor !== null) {
    if (
      cursor.targetHash !== targetHash ||
      cursor.inputSnapshotHash !== snapshot.inputSnapshotHash ||
      cursor.ruleSetVersion !== snapshot.ruleSetVersion ||
      cursor.indexGeneration !== snapshot.indexGeneration
    ) {
      throw new RuleEvaluationServiceError(
        'RULE_PREVIEW_STALE',
        'Rule preview inputs changed after the cursor was issued',
      );
    }
    const index = snapshot.candidates.findIndex(
      (candidate) => candidate.created_at_ms === cursor.lastCreatedAtMs && candidate.entry_id === cursor.lastEntryId,
    );
    if (index < 0) {
      throw new RuleEvaluationServiceError(
        'RULE_PREVIEW_STALE',
        'Rule preview cursor no longer identifies a candidate',
      );
    }
    startIndex = index + 1;
  }
  const items = snapshot.items.slice(startIndex, startIndex + request.limit);
  const lastCandidate = snapshot.candidates[startIndex + items.length - 1];
  const hasMore = startIndex + items.length < snapshot.items.length;
  return {
    target: snapshot.target,
    ruleSetVersion: snapshot.ruleSetVersion,
    queryVersions: [1],
    indexGeneration: snapshot.indexGeneration,
    inputSnapshotHash: snapshot.inputSnapshotHash,
    candidateCount: snapshot.candidateCount,
    matchedCount: snapshot.matchedCount,
    keepCount: snapshot.keepCount,
    excludeCount: snapshot.excludeCount,
    unmatchedCount: snapshot.unmatchedCount,
    items,
    nextCursor:
      hasMore && lastCandidate !== undefined
        ? encodePreviewCursor({
            version: 1,
            targetHash,
            inputSnapshotHash: snapshot.inputSnapshotHash,
            ruleSetVersion: snapshot.ruleSetVersion,
            indexGeneration: snapshot.indexGeneration,
            lastCreatedAtMs: lastCandidate.created_at_ms,
            lastEntryId: lastCandidate.entry_id,
          })
        : null,
  };
}

function encodePreviewCursor(cursor: RuleEvaluationPreviewCursorPayload): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

function decodePreviewCursor(cursor: string): RuleEvaluationPreviewCursorPayload {
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    return ruleEvaluationPreviewCursorPayloadSchema.parse(value);
  } catch (error) {
    throw new RuleEvaluationServiceError('RULE_PREVIEW_CURSOR_INVALID', 'Rule preview cursor is invalid', {
      cause: error,
    });
  }
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}
