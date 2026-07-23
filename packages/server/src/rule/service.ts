import { randomUUID } from 'node:crypto';

import {
  createRuleRequestSchema,
  deleteRuleRequestSchema,
  ruleReorderRequestSchema,
  updateRuleRequestSchema,
  type CreateRuleRequest,
  type DeleteRuleRequest,
  type Rule,
  type RuleReorderRequest,
  type RuleSetState,
  type UpdateRuleRequest,
} from '@agent-collab/contracts';

import { SavedSearchRuleRepositoryError, type SavedSearchRuleRepository } from '../db/saved-search-rule-repository';

export type RuleService = {
  list: () => { rules: Rule[]; ruleSet: RuleSetState };
  get: (ruleId: string) => { rule: Rule; ruleSet: RuleSetState };
  create: (request: CreateRuleRequest) => { rule: Rule; ruleSet: RuleSetState };
  update: (ruleId: string, request: UpdateRuleRequest) => { rule: Rule; ruleSet: RuleSetState };
  delete: (
    ruleId: string,
    request: DeleteRuleRequest,
  ) => {
    ruleId: string;
    expectedVersion: number;
    ruleSet: RuleSetState;
  };
  reorder: (request: RuleReorderRequest) => { rules: Rule[]; ruleSet: RuleSetState };
};

export function createRuleService(options: {
  repository: SavedSearchRuleRepository;
  createId?: () => string;
  now?: () => number;
}): RuleService {
  const createId = options.createId ?? randomUUID;
  const now = options.now ?? Date.now;
  return {
    list: () => ({ rules: options.repository.listRules(), ruleSet: options.repository.getRuleSet() }),
    get: (ruleId) => ({
      rule: requireRule(options.repository, ruleId),
      ruleSet: options.repository.getRuleSet(),
    }),
    create: (request) => {
      const parsed = createRuleRequestSchema.parse(request);
      return options.repository.createRule({ id: createId(), ...parsed, nowMs: now() });
    },
    update: (ruleId, request) => {
      const parsed = updateRuleRequestSchema.parse(request);
      return options.repository.updateRule({ ruleId, ...parsed, nowMs: now() });
    },
    delete: (ruleId, request) => {
      const parsed = deleteRuleRequestSchema.parse(request);
      return {
        ruleId,
        expectedVersion: parsed.expectedVersion,
        ruleSet: options.repository.deleteRule(ruleId, parsed.expectedVersion, now()),
      };
    },
    reorder: (request) => {
      const parsed = ruleReorderRequestSchema.parse(request);
      return options.repository.reorderRules({ ...parsed, nowMs: now() });
    },
  };
}

function requireRule(repository: SavedSearchRuleRepository, ruleId: string): Rule {
  const rule = repository.getRule(ruleId);
  if (rule === null) {
    throw new SavedSearchRuleRepositoryError('RULE_NOT_FOUND', `Rule not found: ${ruleId}`, { ruleId });
  }
  return rule;
}
