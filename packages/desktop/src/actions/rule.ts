import {
  createRuleRequestSchema,
  deleteRuleResponseSchema,
  ruleActionResultSchema,
  ruleDecisionStatusResponseSchema,
  ruleEvaluationActionResultSchema,
  ruleEvaluationApplyRequestSchema,
  ruleEvaluationHistoryQuerySchema,
  ruleEvaluationHistoryResponseSchema,
  ruleEvaluationPreviewCursorPayloadSchema,
  ruleEvaluationPreviewRequestSchema,
  ruleEvaluationPreviewResponseSchema,
  ruleEvaluationRunDetailResponseSchema,
  ruleEvaluationRunResponseSchema,
  ruleListResponseSchema,
  ruleReorderRequestSchema,
  ruleReorderResponseSchema,
  ruleResponseSchema,
  stableEntryQueryJson,
  updateRuleRequestSchema,
  type ApiErrorResponse,
  type CreateRuleRequest,
  type Rule,
  type RuleDecisionStatus,
  type RuleEvaluationApplyRequest,
  type RuleEvaluationHistoryQuery,
  type RuleEvaluationHistoryResponse,
  type RuleEvaluationPreviewRequest,
  type RuleEvaluationPreviewCursorPayload,
  type RuleEvaluationPreviewResponse,
  type RuleEvaluationRunDetailResponse,
  type RuleEvaluationRunResponse,
  type RuleSetState,
  type UpdateRuleRequest,
} from '@agent-collab/contracts';

import { ipc } from '@/ipc/manager';

export class RuleActionError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly requestId: string,
  ) {
    super(message);
    this.name = 'RuleActionError';
  }
}

export async function listRules(): Promise<{ rules: Rule[]; ruleSet: RuleSetState }> {
  const result = await callRule(() => ipc.client.rule.listRules());
  return ruleListResponseSchema.parse(result).data;
}

export async function getRule(ruleId: string): Promise<{ rule: Rule; ruleSet: RuleSetState }> {
  const result = await callRule(() => ipc.client.rule.getRule({ ruleId }));
  const data = ruleResponseSchema.parse(result).data;
  assertRuleId(data.rule.id, ruleId);
  return data;
}

export async function createRule(request: CreateRuleRequest): Promise<{ rule: Rule; ruleSet: RuleSetState }> {
  const parsed = createRuleRequestSchema.parse(request);
  const result = await callRule(() => ipc.client.rule.createRule(parsed));
  const data = ruleResponseSchema.parse(result).data;
  if (data.rule.version !== 1) throw new Error('Rule create response version does not match the request');
  assertRuleMutationIdentity(data.rule, parsed);
  return data;
}

export async function updateRule(
  ruleId: string,
  request: UpdateRuleRequest,
): Promise<{ rule: Rule; ruleSet: RuleSetState }> {
  const parsed = updateRuleRequestSchema.parse(request);
  const result = await callRule(() => ipc.client.rule.updateRule({ ruleId, ...parsed }));
  const data = ruleResponseSchema.parse(result).data;
  assertRuleId(data.rule.id, ruleId);
  if (data.rule.version !== parsed.expectedVersion && data.rule.version !== parsed.expectedVersion + 1) {
    throw new Error('Rule update response version does not match the request');
  }
  assertRuleMutationIdentity(data.rule, parsed);
  return data;
}

export async function deleteRule(ruleId: string, expectedVersion: number): Promise<RuleSetState> {
  const result = await callRule(() => ipc.client.rule.deleteRule({ ruleId, expectedVersion }));
  const data = deleteRuleResponseSchema.parse(result).data;
  if (data.ruleId !== ruleId || data.expectedVersion !== expectedVersion) {
    throw new Error('Rule delete response identity does not match the request');
  }
  return data.ruleSet;
}

export async function reorderRules(
  expectedRuleSetVersion: number,
  ruleIds: string[],
): Promise<{ rules: Rule[]; ruleSet: RuleSetState }> {
  const request = ruleReorderRequestSchema.parse({ expectedRuleSetVersion, ruleIds });
  const result = await callRule(() => ipc.client.rule.reorderRules(request));
  const data = ruleReorderResponseSchema.parse(result).data;
  if (
    !sameOrderedIds(
      data.rules.map((rule) => rule.id),
      request.ruleIds,
    ) ||
    data.rules.some((rule, index) => rule.priority !== index + 1) ||
    (data.ruleSet.version !== request.expectedRuleSetVersion &&
      data.ruleSet.version !== request.expectedRuleSetVersion + 1)
  ) {
    throw new Error('Rule reorder response identity does not match the request');
  }
  return data;
}

export async function previewRuleEvaluation(
  request: RuleEvaluationPreviewRequest,
): Promise<RuleEvaluationPreviewResponse['data']> {
  const parsed = ruleEvaluationPreviewRequestSchema.parse(request);
  const result = await callEvaluation(() => ipc.client.rule.previewRuleEvaluation(parsed));
  const data = ruleEvaluationPreviewResponseSchema.parse(result).data;
  assertTargetIdentity(data.target, parsed.target);
  const expectedEntryIds = parsed.target.kind === 'entry-ids' ? new Set(parsed.target.entryIds) : null;
  if (expectedEntryIds !== null && data.items.some((item) => !expectedEntryIds.has(item.entryId))) {
    throw new Error('Rule preview response contains an Entry outside the requested target');
  }
  if (parsed.cursor !== undefined) {
    assertPreviewCursorSnapshot(parsePreviewCursor(parsed.cursor), data);
  }
  if (data.nextCursor !== null) {
    assertPreviewCursorSnapshot(parsePreviewCursor(data.nextCursor), data);
  }
  return data;
}

export async function applyRuleEvaluation(
  request: RuleEvaluationApplyRequest,
): Promise<RuleEvaluationRunResponse['data']> {
  const parsed = ruleEvaluationApplyRequestSchema.parse(request);
  const result = await callEvaluation(() => ipc.client.rule.applyRuleEvaluation(parsed));
  const data = ruleEvaluationRunResponseSchema.parse(result).data;
  if (data.run.idempotencyKey !== parsed.idempotencyKey || data.run.retryOfRunId !== (parsed.retryOfRunId ?? null)) {
    throw new Error('Rule evaluation run identity does not match the request');
  }
  assertTargetIdentity(data.run.target, parsed.target);
  const expectedTrigger = parsed.target.kind === 'entry-ids' ? 'manual-apply' : 'history-replay';
  if (data.run.trigger !== expectedTrigger) {
    throw new Error('Rule evaluation run trigger does not match the request');
  }
  return data;
}

export async function listRuleEvaluationRuns(
  query: RuleEvaluationHistoryQuery,
): Promise<RuleEvaluationHistoryResponse['data']> {
  const parsed = ruleEvaluationHistoryQuerySchema.parse(query);
  const result = await callEvaluation(() => ipc.client.rule.listRuleEvaluationRuns(parsed));
  return ruleEvaluationHistoryResponseSchema.parse(result).data;
}

export async function getRuleEvaluationRun(runId: string): Promise<RuleEvaluationRunDetailResponse['data']> {
  const result = await callEvaluation(() => ipc.client.rule.getRuleEvaluationRun({ runId }));
  const data = ruleEvaluationRunDetailResponseSchema.parse(result).data;
  if (data.run.id !== runId || data.items.some((item) => !targetContains(data.run.target, item.entryId))) {
    throw new Error('Rule evaluation detail identity does not match the request');
  }
  return data;
}

export async function getEntryRuleDecision(entryId: string): Promise<RuleDecisionStatus> {
  const result = await callEvaluation(() => ipc.client.rule.getEntryRuleDecision({ entryId }));
  const data = ruleDecisionStatusResponseSchema.parse(result).data;
  if (data.entryId !== entryId) {
    throw new Error('Rule decision response Entry id does not match the request');
  }
  return data;
}

async function callRule(request: () => Promise<unknown>): Promise<unknown> {
  const result = ruleActionResultSchema.parse(await request());
  if (!result.success) throwActionError(result);
  return result;
}

async function callEvaluation(request: () => Promise<unknown>): Promise<unknown> {
  const result = ruleEvaluationActionResultSchema.parse(await request());
  if (!result.success) throwActionError(result);
  return result;
}

function throwActionError(result: { success: false; error: ApiErrorResponse['error'] }): never {
  throw new RuleActionError(result.error.code, result.error.message, result.error.requestId);
}

function assertRuleId(actual: string, expected: string): void {
  if (actual !== expected) throw new Error('Rule response id does not match the request');
}

function assertRuleMutationIdentity(
  rule: Rule,
  request: Pick<CreateRuleRequest, 'priority' | 'enabled' | 'decision' | 'query'>,
): void {
  if (
    rule.priority !== request.priority ||
    rule.enabled !== request.enabled ||
    rule.decision !== request.decision ||
    stableEntryQueryJson(rule.query) !== stableEntryQueryJson(request.query)
  ) {
    throw new Error('Rule mutation response identity does not match the request');
  }
}

function parsePreviewCursor(cursor: string): RuleEvaluationPreviewCursorPayload {
  try {
    const base64 = cursor.replaceAll('-', '+').replaceAll('_', '/');
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
    return ruleEvaluationPreviewCursorPayloadSchema.parse(JSON.parse(globalThis.atob(padded)));
  } catch (error) {
    throw new Error('Rule preview response cursor is invalid', { cause: error });
  }
}

function assertPreviewCursorSnapshot(
  cursor: RuleEvaluationPreviewCursorPayload,
  preview: RuleEvaluationPreviewResponse['data'],
): void {
  if (
    cursor.inputSnapshotHash !== preview.inputSnapshotHash ||
    cursor.ruleSetVersion !== preview.ruleSetVersion ||
    cursor.indexGeneration !== preview.indexGeneration ||
    (preview.target.kind === 'entry-ids' && !preview.target.entryIds.includes(cursor.lastEntryId))
  ) {
    throw new Error('Rule preview cursor does not match the response snapshot');
  }
}

function assertTargetIdentity(
  actual: RuleEvaluationPreviewResponse['data']['target'],
  expected: RuleEvaluationPreviewRequest['target'],
): void {
  if (actual.kind !== expected.kind) {
    throw new Error('Rule evaluation target kind does not match the request');
  }
  if (actual.kind === 'entry-ids' && expected.kind === 'entry-ids' && !sameIdSet(actual.entryIds, expected.entryIds)) {
    throw new Error('Rule evaluation target Entry ids do not match the request');
  }
}

function targetContains(target: RuleEvaluationRunDetailResponse['data']['run']['target'], entryId: string): boolean {
  return target.kind === 'all-entries' || target.entryIds.includes(entryId);
}

function sameIdSet(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  const expected = new Set(right);
  return left.every((id) => expected.has(id));
}

function sameOrderedIds(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}
