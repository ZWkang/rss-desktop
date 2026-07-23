import { beforeEach, describe, expect, test, vi } from 'vitest';

const savedSearchClient = vi.hoisted(() => ({
  createSavedSearch: vi.fn(),
  deleteSavedSearch: vi.fn(),
  executeSavedSearch: vi.fn(),
  getSavedSearch: vi.fn(),
  listSavedSearches: vi.fn(),
  updateSavedSearch: vi.fn(),
}));
const ruleClient = vi.hoisted(() => ({
  applyRuleEvaluation: vi.fn(),
  createRule: vi.fn(),
  deleteRule: vi.fn(),
  getEntryRuleDecision: vi.fn(),
  getRule: vi.fn(),
  getRuleEvaluationRun: vi.fn(),
  listRuleEvaluationRuns: vi.fn(),
  listRules: vi.fn(),
  previewRuleEvaluation: vi.fn(),
  reorderRules: vi.fn(),
  updateRule: vi.fn(),
}));

vi.mock('@/ipc/manager', () => ({
  ipc: { client: { rule: ruleClient, savedSearch: savedSearchClient } },
}));

import {
  createSavedSearch,
  executeSavedSearch,
  getSavedSearch,
  SavedSearchActionError,
  updateSavedSearch,
} from '@/actions/saved-search';
import {
  applyRuleEvaluation,
  createRule,
  getEntryRuleDecision,
  getRuleEvaluationRun,
  previewRuleEvaluation,
  reorderRules,
  RuleActionError,
  updateRule,
} from '@/actions/rule';

const query = {
  queryVersion: 1 as const,
  text: null,
  filter: { type: 'scope' as const, scope: { kind: 'inbox' as const } },
  sort: { kind: 'created-at' as const, direction: 'desc' as const },
  limit: 50,
};
const savedSearch = {
  id: 'saved-a',
  name: '收件箱',
  version: 1,
  query,
  createdAtMs: 10,
  updatedAtMs: 10,
};
const rule = {
  id: 'rule-a',
  name: '保留收件箱',
  version: 1,
  priority: 1,
  enabled: true,
  decision: 'keep' as const,
  query,
  createdAtMs: 10,
  updatedAtMs: 10,
};

beforeEach(() => vi.clearAllMocks());

describe('Saved Search and Rule renderer actions', () => {
  test('binds Saved Search ids and versions after IPC parsing', async () => {
    savedSearchClient.getSavedSearch.mockResolvedValue({
      success: true,
      data: { savedSearch },
    });
    await expect(getSavedSearch('saved-a')).resolves.toEqual(savedSearch);

    savedSearchClient.createSavedSearch.mockResolvedValueOnce({
      success: true,
      data: {
        savedSearch: {
          ...savedSearch,
          query: { ...query, filter: { type: 'scope', scope: { kind: 'unread' } } },
        },
      },
    });
    await expect(createSavedSearch({ name: '收件箱', query })).rejects.toThrow(/create response identity/);

    savedSearchClient.updateSavedSearch.mockResolvedValueOnce({
      success: true,
      data: { savedSearch: { ...savedSearch, id: 'saved-other', version: 2 } },
    });
    await expect(
      updateSavedSearch('saved-a', {
        expectedVersion: 1,
        name: '收件箱更新',
        query,
      }),
    ).rejects.toThrow(/id does not match/);

    savedSearchClient.updateSavedSearch.mockResolvedValueOnce({
      success: true,
      data: {
        savedSearch: {
          ...savedSearch,
          version: 2,
          query: { ...query, filter: { type: 'scope', scope: { kind: 'unread' } } },
        },
      },
    });
    await expect(
      updateSavedSearch('saved-a', {
        expectedVersion: 1,
        name: '收件箱更新',
        query,
      }),
    ).rejects.toThrow(/response query/);

    savedSearchClient.executeSavedSearch.mockResolvedValueOnce({
      success: true,
      data: {
        savedSearchId: 'saved-other',
        savedSearchVersion: 1,
        queryVersion: 1,
        queryHash: 'a'.repeat(64),
        filterHash: 'b'.repeat(64),
        indexGeneration: 'generation-a',
        hits: [],
        nextCursor: null,
      },
    });
    await expect(executeSavedSearch(savedSearch, { limit: 20 })).rejects.toThrow(/id does not match/);

    savedSearchClient.executeSavedSearch.mockResolvedValueOnce({
      success: true,
      data: {
        savedSearchId: savedSearch.id,
        savedSearchVersion: 2,
        queryVersion: 1,
        queryHash: 'a'.repeat(64),
        filterHash: 'b'.repeat(64),
        indexGeneration: 'generation-a',
        hits: [],
        nextCursor: null,
      },
    });
    await expect(executeSavedSearch(savedSearch, { limit: 20 })).rejects.toThrow(/version does not match/);

    savedSearchClient.executeSavedSearch.mockResolvedValueOnce({
      success: true,
      data: {
        savedSearchId: savedSearch.id,
        savedSearchVersion: savedSearch.version,
        queryVersion: query.queryVersion,
        queryHash: 'a'.repeat(64),
        filterHash: 'b'.repeat(64),
        indexGeneration: 'generation-a',
        hits: [],
        nextCursor: null,
      },
    });
    await expect(executeSavedSearch(savedSearch, { limit: 20 })).rejects.toThrow(/query hash does not match/);
  });

  test('binds complete reorder, preview target, run idempotency and decision Entry identities', async () => {
    ruleClient.createRule.mockResolvedValueOnce({
      success: true,
      data: {
        rule: { ...rule, decision: 'exclude' },
        ruleSet: { version: 2, updatedAtMs: 20 },
      },
    });
    await expect(
      createRule({
        name: rule.name,
        priority: rule.priority,
        enabled: rule.enabled,
        decision: rule.decision,
        query,
      }),
    ).rejects.toThrow(/mutation response identity/);

    ruleClient.updateRule.mockResolvedValueOnce({
      success: true,
      data: {
        rule: { ...rule, version: 2, priority: 2 },
        ruleSet: { version: 2, updatedAtMs: 20 },
      },
    });
    await expect(
      updateRule(rule.id, {
        expectedVersion: 1,
        name: rule.name,
        priority: 1,
        enabled: true,
        decision: 'keep',
        query,
      }),
    ).rejects.toThrow(/mutation response identity/);

    ruleClient.reorderRules.mockResolvedValue({
      success: true,
      data: {
        rules: [rule, { ...rule, id: 'rule-b', name: 'B', priority: 2 }],
        ruleSet: { version: 3, updatedAtMs: 20 },
      },
    });
    await expect(reorderRules(2, ['rule-b', 'rule-a'])).rejects.toThrow(/reorder response identity/);

    ruleClient.previewRuleEvaluation.mockResolvedValue({
      success: true,
      data: {
        target: { kind: 'entry-ids', entryIds: ['entry-other'] },
        candidateCount: 1,
        matchedCount: 0,
        keepCount: 0,
        excludeCount: 0,
        unmatchedCount: 1,
        ruleSetVersion: 2,
        queryVersions: [1],
        indexGeneration: 'generation-a',
        inputSnapshotHash: 'a'.repeat(64),
        items: [],
        nextCursor: null,
      },
    });
    await expect(
      previewRuleEvaluation({ target: { kind: 'entry-ids', entryIds: ['entry-a'] }, limit: 20 }),
    ).rejects.toThrow(/target Entry ids/);

    const cursor = globalThis.btoa(
      JSON.stringify({
        version: 1,
        targetHash: 'c'.repeat(64),
        inputSnapshotHash: 'd'.repeat(64),
        ruleSetVersion: 2,
        indexGeneration: 'generation-a',
        lastCreatedAtMs: 20,
        lastEntryId: 'entry-a',
      }),
    );
    ruleClient.previewRuleEvaluation.mockResolvedValueOnce({
      success: true,
      data: {
        target: { kind: 'entry-ids', entryIds: ['entry-a'] },
        candidateCount: 1,
        matchedCount: 0,
        keepCount: 0,
        excludeCount: 0,
        unmatchedCount: 1,
        ruleSetVersion: 2,
        queryVersions: [1],
        indexGeneration: 'generation-a',
        inputSnapshotHash: 'a'.repeat(64),
        items: [],
        nextCursor: null,
      },
    });
    await expect(
      previewRuleEvaluation({ target: { kind: 'entry-ids', entryIds: ['entry-a'] }, limit: 20, cursor }),
    ).rejects.toThrow(/cursor does not match/);

    ruleClient.applyRuleEvaluation.mockResolvedValue({
      success: true,
      data: {
        run: {
          id: 'run-a',
          trigger: 'manual-apply',
          target: { kind: 'entry-ids', entryIds: ['entry-a'] },
          idempotencyKey: 'different-key',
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
          completedAtMs: 20,
        },
      },
    });
    await expect(
      applyRuleEvaluation({
        target: { kind: 'entry-ids', entryIds: ['entry-a'] },
        idempotencyKey: 'apply-a',
      }),
    ).rejects.toThrow(/run identity/);

    ruleClient.getRuleEvaluationRun.mockResolvedValueOnce({
      success: true,
      data: {
        run: {
          id: 'run-a',
          trigger: 'manual-apply',
          target: { kind: 'entry-ids', entryIds: ['entry-a'] },
          idempotencyKey: 'apply-a',
          inputHash: 'a'.repeat(64),
          retryOfRunId: null,
          ruleSetVersion: 2,
          indexGeneration: 'generation-a',
          queryVersions: [1],
          status: 'succeeded',
          candidateCount: 1,
          matchedCount: 0,
          keepCount: 0,
          excludeCount: 0,
          unmatchedCount: 1,
          error: null,
          startedAtMs: 20,
          completedAtMs: 21,
        },
        items: [
          {
            status: 'unmatched',
            entryId: 'entry-a',
            evaluatedRevisionId: 'revision-a',
            evaluatedIndexGeneration: 'generation-other',
            ruleSetVersion: 2,
            evaluatedRules: [],
            evaluatedAtMs: 20,
          },
        ],
      },
    });
    await expect(getRuleEvaluationRun('run-a')).rejects.toThrow(/run snapshot/);

    ruleClient.getEntryRuleDecision.mockResolvedValue({
      success: true,
      data: { status: 'unevaluated', entryId: 'entry-other' },
    });
    await expect(getEntryRuleDecision('entry-a')).rejects.toThrow(/Entry id/);
  });

  test('preserves request-scoped action errors', async () => {
    savedSearchClient.getSavedSearch.mockResolvedValue({
      success: false,
      error: { code: 'SAVED_SEARCH_NOT_FOUND', message: 'Missing', requestId: 'saved-request' },
    });
    const savedError = await getSavedSearch('missing').catch((reason: unknown) => reason);
    expect(savedError).toBeInstanceOf(SavedSearchActionError);
    expect(savedError).toMatchObject({ code: 'SAVED_SEARCH_NOT_FOUND', requestId: 'saved-request' });

    ruleClient.getEntryRuleDecision.mockResolvedValue({
      success: false,
      error: { code: 'SEARCH_INDEX_FAILED', message: 'Failed', requestId: 'rule-request' },
    });
    const ruleError = await getEntryRuleDecision('entry-a').catch((reason: unknown) => reason);
    expect(ruleError).toBeInstanceOf(RuleActionError);
    expect(ruleError).toMatchObject({ code: 'SEARCH_INDEX_FAILED', requestId: 'rule-request' });
  });
});
