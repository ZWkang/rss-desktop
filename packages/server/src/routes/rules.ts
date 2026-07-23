import {
  createRuleRequestSchema,
  deleteRuleRequestSchema,
  deleteRuleResponseSchema,
  ruleDecisionStatusResponseSchema,
  ruleEvaluationApplyRequestSchema,
  ruleEvaluationHistoryQuerySchema,
  ruleEvaluationHistoryResponseSchema,
  ruleEvaluationPreviewRequestSchema,
  ruleEvaluationPreviewResponseSchema,
  ruleEvaluationRunDetailResponseSchema,
  ruleEvaluationRunResponseSchema,
  ruleListResponseSchema,
  ruleReorderRequestSchema,
  ruleReorderResponseSchema,
  ruleResponseSchema,
  updateRuleRequestSchema,
  type DeleteRuleResponse,
  type RuleDecisionStatusResponse,
  type RuleEvaluationHistoryResponse,
  type RuleEvaluationPreviewResponse,
  type RuleEvaluationRunDetailResponse,
  type RuleEvaluationRunResponse,
  type RuleListResponse,
  type RuleReorderResponse,
  type RuleResponse,
} from '@agent-collab/contracts';
import { Hono, type Context } from 'hono';
import { ZodError } from 'zod';

import { SavedSearchRuleRepositoryError } from '../db/saved-search-rule-repository';
import { hasUnsupportedEntryQueryVersion, readRequestEntryQuery } from '../http/entry-query-version';
import { createErrorResponse } from '../http/responses';
import { RuleEvaluationServiceError, type RuleEvaluationService } from '../rule/evaluation-service';
import type { RuleService } from '../rule/service';
import type { AppBindings } from '../types';

export function createRuleRoutes(service: RuleService, evaluationService: RuleEvaluationService): Hono<AppBindings> {
  const routes = new Hono<AppBindings>();

  routes.get('/rules', (context) => {
    const response: RuleListResponse = { success: true, data: service.list() };
    return context.json(ruleListResponseSchema.parse(response));
  });
  routes.post('/rules', async (context) => {
    const body = await readJsonBody(context);
    if (!body.success) return invalidRequest(context, 'Request body must be valid JSON');
    const request = createRuleRequestSchema.safeParse(body.data);
    if (!request.success) {
      return hasUnsupportedEntryQueryVersion(readRequestEntryQuery(body.data))
        ? unsupportedEntryQueryVersion(context)
        : invalidRequest(context, request.error.issues[0]?.message ?? 'Invalid Rule');
    }
    try {
      const response: RuleResponse = { success: true, data: service.create(request.data) };
      return context.json(ruleResponseSchema.parse(response), 201);
    } catch (error) {
      return handleRuleError(context, error);
    }
  });
  routes.put('/rules/order', async (context) => {
    const body = await readJsonBody(context);
    if (!body.success) return invalidRequest(context, 'Request body must be valid JSON');
    const request = ruleReorderRequestSchema.safeParse(body.data);
    if (!request.success) return invalidRequest(context, request.error.issues[0]?.message ?? 'Invalid Rule order');
    try {
      const response: RuleReorderResponse = { success: true, data: service.reorder(request.data) };
      return context.json(ruleReorderResponseSchema.parse(response));
    } catch (error) {
      return handleRuleError(context, error);
    }
  });
  routes.get('/rules/evaluations', (context) => {
    const query = ruleEvaluationHistoryQuerySchema.safeParse({
      limit: context.req.query('limit'),
      cursor: context.req.query('cursor'),
    });
    if (!query.success) return invalidRequest(context, query.error.issues[0]?.message ?? 'Invalid Rule history query');
    try {
      const response: RuleEvaluationHistoryResponse = {
        success: true,
        data: evaluationService.listRuns(query.data),
      };
      return context.json(ruleEvaluationHistoryResponseSchema.parse(response));
    } catch (error) {
      return handleRuleError(context, error);
    }
  });
  routes.post('/rules/evaluations/preview', async (context) => {
    const body = await readJsonBody(context);
    if (!body.success) return invalidRequest(context, 'Request body must be valid JSON');
    const request = ruleEvaluationPreviewRequestSchema.safeParse(body.data);
    if (!request.success) return invalidRequest(context, request.error.issues[0]?.message ?? 'Invalid Rule preview');
    try {
      const response: RuleEvaluationPreviewResponse = {
        success: true,
        data: evaluationService.preview(request.data),
      };
      return context.json(ruleEvaluationPreviewResponseSchema.parse(response));
    } catch (error) {
      return handleRuleError(context, error);
    }
  });
  routes.post('/rules/evaluations', async (context) => {
    const body = await readJsonBody(context);
    if (!body.success) return invalidRequest(context, 'Request body must be valid JSON');
    const request = ruleEvaluationApplyRequestSchema.safeParse(body.data);
    if (!request.success) return invalidRequest(context, request.error.issues[0]?.message ?? 'Invalid Rule apply');
    try {
      const result = evaluationService.apply(request.data);
      const response: RuleEvaluationRunResponse = { success: true, data: { run: result.run } };
      return context.json(ruleEvaluationRunResponseSchema.parse(response));
    } catch (error) {
      return handleRuleError(context, error);
    }
  });
  routes.get('/rules/evaluations/:runId', (context) => {
    try {
      const response: RuleEvaluationRunDetailResponse = {
        success: true,
        data: evaluationService.getRun(context.req.param('runId')),
      };
      return context.json(ruleEvaluationRunDetailResponseSchema.parse(response));
    } catch (error) {
      return handleRuleError(context, error);
    }
  });
  routes.get('/rules/:ruleId', (context) => {
    try {
      const response: RuleResponse = { success: true, data: service.get(context.req.param('ruleId')) };
      return context.json(ruleResponseSchema.parse(response));
    } catch (error) {
      return handleRuleError(context, error);
    }
  });
  routes.patch('/rules/:ruleId', async (context) => {
    const body = await readJsonBody(context);
    if (!body.success) return invalidRequest(context, 'Request body must be valid JSON');
    const request = updateRuleRequestSchema.safeParse(body.data);
    if (!request.success) {
      return hasUnsupportedEntryQueryVersion(readRequestEntryQuery(body.data))
        ? unsupportedEntryQueryVersion(context)
        : invalidRequest(context, request.error.issues[0]?.message ?? 'Invalid Rule');
    }
    try {
      const response: RuleResponse = {
        success: true,
        data: service.update(context.req.param('ruleId'), request.data),
      };
      return context.json(ruleResponseSchema.parse(response));
    } catch (error) {
      return handleRuleError(context, error);
    }
  });
  routes.delete('/rules/:ruleId', async (context) => {
    const body = await readJsonBody(context);
    if (!body.success) return invalidRequest(context, 'Request body must be valid JSON');
    const request = deleteRuleRequestSchema.safeParse(body.data);
    if (!request.success) return invalidRequest(context, request.error.issues[0]?.message ?? 'Invalid Rule');
    try {
      const response: DeleteRuleResponse = {
        success: true,
        data: service.delete(context.req.param('ruleId'), request.data),
      };
      return context.json(deleteRuleResponseSchema.parse(response));
    } catch (error) {
      return handleRuleError(context, error);
    }
  });
  routes.get('/entries/:entryId/rule-decision', (context) => {
    try {
      const response: RuleDecisionStatusResponse = {
        success: true,
        data: evaluationService.getDecisionStatus(context.req.param('entryId')),
      };
      return context.json(ruleDecisionStatusResponseSchema.parse(response));
    } catch (error) {
      return handleRuleError(context, error);
    }
  });

  return routes;
}

async function readJsonBody(
  context: Context<AppBindings>,
): Promise<{ success: true; data: unknown } | { success: false }> {
  try {
    return { success: true, data: await context.req.json() };
  } catch {
    return { success: false };
  }
}

function invalidRequest(context: Context<AppBindings>, message: string): Response {
  return context.json(
    createErrorResponse({ code: 'INVALID_REQUEST', message, requestId: context.get('requestId') }),
    400,
  );
}

function unsupportedEntryQueryVersion(context: Context<AppBindings>): Response {
  return errorResponse(context, 'ENTRY_QUERY_VERSION_UNSUPPORTED', 'Entry query version is unsupported', 400);
}

function handleRuleError(context: Context<AppBindings>, error: unknown): Response {
  if (error instanceof ZodError) {
    return invalidRequest(context, error.issues[0]?.message ?? 'Invalid Rule request');
  }
  if (error instanceof RuleEvaluationServiceError) {
    const status = error.code === 'RULE_RUN_NOT_FOUND' ? 404 : error.code === 'RULE_PREVIEW_STALE' ? 409 : 400;
    return errorResponse(context, error.code, error.message, status);
  }
  if (!(error instanceof SavedSearchRuleRepositoryError)) throw error;
  const conflictCode = typeof error.details.conflictCode === 'string' ? error.details.conflictCode : undefined;
  if (conflictCode !== undefined) {
    const status = conflictCode === 'ENTRY_NOT_FOUND' ? 404 : 409;
    return errorResponse(context, conflictCode, error.message, status);
  }
  const status =
    error.code === 'RULE_NOT_FOUND' || error.code === 'TAG_NOT_FOUND'
      ? 404
      : error.code === 'INVALID_REQUEST'
        ? 400
        : error.code === 'RULE_NAME_CONFLICT' ||
            error.code === 'RULE_VERSION_CONFLICT' ||
            error.code === 'RULE_PRIORITY_CONFLICT' ||
            error.code === 'RULE_SET_VERSION_CONFLICT' ||
            error.code === 'RULE_REORDER_CONFLICT'
          ? 409
          : 500;
  return errorResponse(context, error.code, error.message, status);
}

function errorResponse(context: Context<AppBindings>, code: string, message: string, status: number): Response {
  return context.json(createErrorResponse({ code, message, requestId: context.get('requestId') }), status as 400);
}
