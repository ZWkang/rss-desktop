import {
  createRuleRequestSchema,
  deleteRuleRequestSchema,
  ruleActionResultSchema,
  ruleEvaluationActionResultSchema,
  ruleEvaluationApplyRequestSchema,
  ruleEvaluationHistoryQuerySchema,
  ruleEvaluationPreviewRequestSchema,
  ruleReorderRequestSchema,
  updateRuleRequestSchema,
} from '@agent-collab/contracts';
import { os } from '@orpc/server';
import { z } from 'zod';

import { ipcContext } from '../context';

const ruleIdSchema = z.object({ ruleId: z.string().min(1) }).strict();
const runIdSchema = z.object({ runId: z.string().min(1) }).strict();
const entryIdSchema = z.object({ entryId: z.string().min(1) }).strict();

export const listRules = os.handler(async () => ruleActionResultSchema.parse(await requestJson('/api/rules')));

export const getRule = os
  .input(ruleIdSchema)
  .handler(async ({ input }) => ruleActionResultSchema.parse(await requestJson(rulePath(input.ruleId))));

export const createRule = os
  .input(createRuleRequestSchema)
  .handler(async ({ input }) =>
    ruleActionResultSchema.parse(await requestJson('/api/rules', jsonRequest('POST', input))),
  );

export const updateRule = os.input(updateRuleRequestSchema.extend(ruleIdSchema.shape)).handler(async ({ input }) => {
  const { ruleId, ...request } = input;
  return ruleActionResultSchema.parse(await requestJson(rulePath(ruleId), jsonRequest('PATCH', request)));
});

export const deleteRule = os
  .input(deleteRuleRequestSchema.extend(ruleIdSchema.shape))
  .handler(async ({ input }) =>
    ruleActionResultSchema.parse(
      await requestJson(rulePath(input.ruleId), jsonRequest('DELETE', { expectedVersion: input.expectedVersion })),
    ),
  );

export const reorderRules = os
  .input(ruleReorderRequestSchema)
  .handler(async ({ input }) =>
    ruleActionResultSchema.parse(await requestJson('/api/rules/order', jsonRequest('PUT', input))),
  );

export const previewRuleEvaluation = os
  .input(ruleEvaluationPreviewRequestSchema)
  .handler(async ({ input }) =>
    ruleEvaluationActionResultSchema.parse(
      await requestJson('/api/rules/evaluations/preview', jsonRequest('POST', input)),
    ),
  );

export const applyRuleEvaluation = os
  .input(ruleEvaluationApplyRequestSchema)
  .handler(async ({ input }) =>
    ruleEvaluationActionResultSchema.parse(await requestJson('/api/rules/evaluations', jsonRequest('POST', input))),
  );

export const listRuleEvaluationRuns = os
  .input(ruleEvaluationHistoryQuerySchema)
  .handler(async ({ input }) => ruleEvaluationActionResultSchema.parse(await requestJson(ruleHistoryPath(input))));

export const getRuleEvaluationRun = os
  .input(runIdSchema)
  .handler(async ({ input }) =>
    ruleEvaluationActionResultSchema.parse(
      await requestJson(`/api/rules/evaluations/${encodeURIComponent(input.runId)}`),
    ),
  );

export const getEntryRuleDecision = os
  .input(entryIdSchema)
  .handler(async ({ input }) =>
    ruleEvaluationActionResultSchema.parse(
      await requestJson(`/api/entries/${encodeURIComponent(input.entryId)}/rule-decision`),
    ),
  );

export function rulePath(ruleId: string): string {
  return `/api/rules/${encodeURIComponent(ruleId)}`;
}

export function ruleHistoryPath(input: { limit?: number; cursor?: string }): string {
  const parsed = ruleEvaluationHistoryQuerySchema.parse(input);
  const search = new URLSearchParams({ limit: String(parsed.limit) });
  if (parsed.cursor !== undefined) search.set('cursor', parsed.cursor);
  return `/api/rules/evaluations?${search.toString()}`;
}

function jsonRequest(method: 'DELETE' | 'PATCH' | 'POST' | 'PUT', body: unknown): RequestInit {
  return {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}

async function requestJson(path: string, init?: RequestInit): Promise<unknown> {
  const response = await ipcContext.localService.request(path, init);
  return response.json();
}
