import { describe, expect, test } from 'bun:test';

import {
  createRuleRequestSchema,
  createSavedSearchRequestSchema,
  ruleDecisionStatusSchema,
  ruleEvaluationApplyRequestSchema,
  ruleEvaluationItemSchema,
  ruleEvaluationPreviewCursorPayloadSchema,
  ruleEvaluationPreviewResponseSchema,
  ruleEvaluationRunDetailResponseSchema,
  ruleEvaluationRunSchema,
  ruleReorderRequestSchema,
  ruleSchema,
  savedSearchSchema,
} from './index';

const filterQuery = {
  queryVersion: 1 as const,
  text: null,
  filter: { type: 'tags-all' as const, tagIds: ['tag-a'] },
  sort: { kind: 'created-at' as const, direction: 'desc' as const },
  limit: 50,
};

const lexicalQuery = {
  queryVersion: 1 as const,
  text: { value: '本地 AI', retrieval: 'lexical' as const },
  filter: null,
  sort: { kind: 'relevance' as const },
  limit: 50,
};

const evaluatedRule = {
  ruleId: 'rule-a',
  ruleVersion: 2,
  name: '保留本地 AI',
  priority: 1,
  queryVersion: 1 as const,
  matched: true,
  queryTrace: {
    text: {
      retrieval: 'lexical' as const,
      matched: true,
      bm25: -1.25,
      matchedFields: ['title' as const],
      excerpt: '本地 AI',
    },
    filter: null,
  },
};

describe('saved search and rule contracts', () => {
  test('accepts strict Saved Search and Rule definitions backed by EntryQueryV1', () => {
    expect(
      savedSearchSchema.parse({
        id: 'saved-a',
        name: '本地 AI',
        version: 1,
        query: lexicalQuery,
        createdAtMs: 10,
        updatedAtMs: 10,
      }).query.queryVersion,
    ).toBe(1);
    expect(
      ruleSchema.parse({
        id: 'rule-a',
        name: '保留标签',
        version: 1,
        priority: 1,
        enabled: true,
        decision: 'keep',
        query: filterQuery,
        createdAtMs: 10,
        updatedAtMs: 10,
      }).decision,
    ).toBe('keep');
    expect(() => createSavedSearchRequestSchema.parse({ name: 'A', query: filterQuery, extra: true })).toThrow();
    expect(() =>
      createRuleRequestSchema.parse({
        name: '语义规则',
        priority: 1,
        enabled: true,
        decision: 'keep',
        query: { ...lexicalQuery, text: { value: 'AI', retrieval: 'semantic' } },
      }),
    ).toThrow();
  });

  test('requires unique target and complete reorder identities', () => {
    expect(() =>
      ruleEvaluationApplyRequestSchema.parse({
        target: { kind: 'entry-ids', entryIds: ['entry-a', 'entry-a'] },
        idempotencyKey: 'apply-1',
      }),
    ).toThrow();
    expect(() =>
      ruleReorderRequestSchema.parse({
        expectedRuleSetVersion: 1,
        ruleIds: ['rule-a', 'rule-a'],
      }),
    ).toThrow();
  });

  test('keeps matched and unmatched evaluation items disjoint', () => {
    const matched = ruleEvaluationItemSchema.parse({
      status: 'matched',
      entryId: 'entry-a',
      evaluatedRevisionId: 'revision-a',
      evaluatedIndexGeneration: 'generation-a',
      ruleSetVersion: 2,
      evaluatedRules: [evaluatedRule],
      matchedRule: {
        ruleId: 'rule-a',
        ruleVersion: 2,
        name: '保留本地 AI',
        priority: 1,
      },
      decision: 'keep',
      evaluatedAtMs: 20,
    });
    expect(matched.status).toBe('matched');
    if (matched.status !== 'matched') throw new Error('Expected a matched Rule evaluation item');
    expect(() =>
      ruleEvaluationItemSchema.parse({
        ...matched,
        status: 'unmatched',
        matchedRule: matched.matchedRule,
        decision: matched.decision,
      }),
    ).toThrow();
  });

  test('validates preview summary and successful/failed run invariants', () => {
    expect(
      ruleEvaluationPreviewResponseSchema.parse({
        success: true,
        data: {
          target: { kind: 'entry-ids', entryIds: ['entry-a'] },
          candidateCount: 1,
          matchedCount: 1,
          keepCount: 1,
          excludeCount: 0,
          unmatchedCount: 0,
          ruleSetVersion: 2,
          queryVersions: [1],
          indexGeneration: 'generation-a',
          inputSnapshotHash: 'a'.repeat(64),
          items: [
            {
              status: 'matched',
              entryId: 'entry-a',
              evaluatedRevisionId: 'revision-a',
              evaluatedIndexGeneration: 'generation-a',
              ruleSetVersion: 2,
              evaluatedRules: [evaluatedRule],
              matchedRule: {
                ruleId: 'rule-a',
                ruleVersion: 2,
                name: '保留本地 AI',
                priority: 1,
              },
              decision: 'keep',
              evaluatedAtMs: 20,
            },
          ],
          nextCursor: null,
        },
      }).data.keepCount,
    ).toBe(1);

    expect(
      ruleEvaluationRunSchema.parse({
        id: 'run-a',
        trigger: 'manual-apply',
        target: { kind: 'entry-ids', entryIds: ['entry-a'] },
        idempotencyKey: 'apply-1',
        inputHash: 'b'.repeat(64),
        retryOfRunId: null,
        ruleSetVersion: 2,
        indexGeneration: 'generation-a',
        queryVersions: [1],
        status: 'succeeded',
        candidateCount: 1,
        matchedCount: 1,
        keepCount: 1,
        excludeCount: 0,
        unmatchedCount: 0,
        error: null,
        startedAtMs: 20,
        completedAtMs: 21,
      }).status,
    ).toBe('succeeded');
    expect(() =>
      ruleEvaluationRunSchema.parse({
        id: 'run-b',
        trigger: 'history-replay',
        target: { kind: 'all-entries' },
        idempotencyKey: 'replay-1',
        inputHash: 'c'.repeat(64),
        retryOfRunId: null,
        ruleSetVersion: 2,
        indexGeneration: 'generation-a',
        queryVersions: [1],
        status: 'failed',
        candidateCount: 1,
        matchedCount: 0,
        keepCount: 0,
        excludeCount: 0,
        unmatchedCount: 1,
        error: null,
        startedAtMs: 20,
        completedAtMs: 21,
      }),
    ).toThrow();
    expect(() =>
      ruleEvaluationRunSchema.parse({
        id: 'run-trigger-mismatch',
        trigger: 'history-replay',
        target: { kind: 'entry-ids', entryIds: ['entry-a'] },
        idempotencyKey: 'apply-trigger-mismatch',
        inputHash: 'd'.repeat(64),
        retryOfRunId: null,
        ruleSetVersion: 2,
        indexGeneration: 'generation-a',
        queryVersions: [1],
        status: 'succeeded',
        candidateCount: 1,
        matchedCount: 1,
        keepCount: 1,
        excludeCount: 0,
        unmatchedCount: 0,
        error: null,
        startedAtMs: 20,
        completedAtMs: 21,
      }),
    ).toThrow();
  });

  test('binds preview cursors and detail items to their evaluation snapshot', () => {
    expect(
      ruleEvaluationPreviewCursorPayloadSchema.parse({
        version: 1,
        targetHash: 'a'.repeat(64),
        inputSnapshotHash: 'b'.repeat(64),
        ruleSetVersion: 2,
        indexGeneration: 'generation-a',
        lastCreatedAtMs: 20,
        lastEntryId: 'entry-a',
      }).lastEntryId,
    ).toBe('entry-a');
    expect(() =>
      ruleEvaluationRunDetailResponseSchema.parse({
        success: true,
        data: {
          run: {
            id: 'run-a',
            trigger: 'manual-apply',
            target: { kind: 'entry-ids', entryIds: ['entry-a'] },
            idempotencyKey: 'apply-a',
            inputHash: 'c'.repeat(64),
            retryOfRunId: null,
            ruleSetVersion: 2,
            indexGeneration: 'generation-a',
            queryVersions: [1],
            status: 'succeeded',
            candidateCount: 1,
            matchedCount: 1,
            keepCount: 1,
            excludeCount: 0,
            unmatchedCount: 0,
            error: null,
            startedAtMs: 20,
            completedAtMs: 21,
          },
          items: [
            {
              status: 'matched',
              entryId: 'entry-a',
              evaluatedRevisionId: 'revision-a',
              evaluatedIndexGeneration: 'generation-other',
              ruleSetVersion: 2,
              evaluatedRules: [evaluatedRule],
              matchedRule: {
                ruleId: 'rule-a',
                ruleVersion: 2,
                name: '保留本地 AI',
                priority: 1,
              },
              decision: 'keep',
              evaluatedAtMs: 20,
            },
          ],
        },
      }),
    ).toThrow();
  });

  test('keeps current, stale, pending, failed, unmatched and unevaluated states explicit', () => {
    for (const value of [
      { status: 'unevaluated', entryId: 'entry-a' },
      { status: 'pending', entryId: 'entry-a', revisionId: 'revision-a', queuedAtMs: 10 },
      {
        status: 'failed',
        entryId: 'entry-a',
        runId: 'run-a',
        code: 'SEARCH_INDEX_FAILED',
        message: '索引失败',
      },
      { status: 'unmatched', entryId: 'entry-a', runId: 'run-a', evaluatedAtMs: 10 },
    ] as const) {
      expect(ruleDecisionStatusSchema.parse(value).status).toBe(value.status);
    }
  });
});
