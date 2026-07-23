import { describe, expect, test } from 'bun:test';

import type { RuleEvaluationRun } from '@agent-collab/contracts';

import type { AdvancedSearchEntryEvaluator } from '../advanced-search/query-repository';
import type { AdvancedSearchService } from '../advanced-search/service';
import type { RuleEvaluationRepository } from '../db/rule-evaluation-repository';
import type { SavedSearchRuleRepository } from '../db/saved-search-rule-repository';
import { createRuleEvaluationService } from './evaluation-service';

describe('Rule evaluation service', () => {
  test('keeps explicit entry retries classified as manual apply runs', () => {
    let trigger: RuleEvaluationRun['trigger'] | undefined;
    const repository = {
      apply: (options: Parameters<RuleEvaluationRepository['apply']>[0]) => {
        trigger = options.trigger;
        return {
          run: {
            id: 'retry-run',
            trigger: options.trigger,
            target: options.target,
            idempotencyKey: options.idempotencyKey,
            inputHash: 'a'.repeat(64),
            retryOfRunId: options.retryOfRunId ?? null,
            ruleSetVersion: 1,
            indexGeneration: 'generation-a',
            queryVersions: [1],
            status: 'failed',
            candidateCount: null,
            matchedCount: null,
            keepCount: null,
            excludeCount: null,
            unmatchedCount: null,
            error: { code: 'SEARCH_INDEX_FAILED', message: 'failed' },
            startedAtMs: 1,
            completedAtMs: 1,
          },
          items: [],
          replayed: false,
        };
      },
    } as unknown as RuleEvaluationRepository;
    const service = createRuleEvaluationService({
      repository,
      definitions: {} as SavedSearchRuleRepository,
      evaluator: {} as AdvancedSearchEntryEvaluator,
      advancedSearchService: {} as AdvancedSearchService,
      createRunId: () => 'retry-run',
      now: () => 1,
    });

    service.apply({
      target: { kind: 'entry-ids', entryIds: ['entry-a'] },
      idempotencyKey: 'retry-key',
      retryOfRunId: 'failed-run',
    });

    expect(trigger).toBe('manual-apply');
  });
});
