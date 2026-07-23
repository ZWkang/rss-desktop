import {
  createSavedSearchRequestSchema,
  deleteSavedSearchRequestSchema,
  deleteSavedSearchResponseSchema,
  savedSearchExecutionQuerySchema,
  savedSearchExecutionResponseSchema,
  savedSearchListResponseSchema,
  savedSearchResponseSchema,
  updateSavedSearchRequestSchema,
  type DeleteSavedSearchResponse,
  type SavedSearchExecutionResponse,
  type SavedSearchListResponse,
  type SavedSearchResponse,
} from '@agent-collab/contracts';
import { Hono, type Context } from 'hono';
import { ZodError } from 'zod';

import { AdvancedSearchRepositoryError } from '../advanced-search/query-repository';
import { SavedSearchRuleRepositoryError } from '../db/saved-search-rule-repository';
import { hasUnsupportedEntryQueryVersion, readRequestEntryQuery } from '../http/entry-query-version';
import { createErrorResponse } from '../http/responses';
import type { SavedSearchService } from '../saved-search/service';
import type { AppBindings } from '../types';

export function createSavedSearchRoutes(service: SavedSearchService): Hono<AppBindings> {
  const routes = new Hono<AppBindings>();

  routes.get('/', (context) => {
    const response: SavedSearchListResponse = { success: true, data: service.list() };
    return context.json(savedSearchListResponseSchema.parse(response));
  });
  routes.post('/', async (context) => {
    const body = await readJsonBody(context);
    if (!body.success) return invalidRequest(context, 'Request body must be valid JSON');
    const request = createSavedSearchRequestSchema.safeParse(body.data);
    if (!request.success) {
      return hasUnsupportedEntryQueryVersion(readRequestEntryQuery(body.data))
        ? unsupportedEntryQueryVersion(context)
        : invalidRequest(context, request.error.issues[0]?.message ?? 'Invalid Saved Search');
    }
    try {
      const response: SavedSearchResponse = { success: true, data: service.create(request.data) };
      return context.json(savedSearchResponseSchema.parse(response), 201);
    } catch (error) {
      return handleSavedSearchError(context, error);
    }
  });
  routes.get('/:savedSearchId', (context) => {
    try {
      const response: SavedSearchResponse = {
        success: true,
        data: service.get(context.req.param('savedSearchId')),
      };
      return context.json(savedSearchResponseSchema.parse(response));
    } catch (error) {
      return handleSavedSearchError(context, error);
    }
  });
  routes.patch('/:savedSearchId', async (context) => {
    const body = await readJsonBody(context);
    if (!body.success) return invalidRequest(context, 'Request body must be valid JSON');
    const request = updateSavedSearchRequestSchema.safeParse(body.data);
    if (!request.success) {
      return hasUnsupportedEntryQueryVersion(readRequestEntryQuery(body.data))
        ? unsupportedEntryQueryVersion(context)
        : invalidRequest(context, request.error.issues[0]?.message ?? 'Invalid Saved Search');
    }
    try {
      const response: SavedSearchResponse = {
        success: true,
        data: service.update(context.req.param('savedSearchId'), request.data),
      };
      return context.json(savedSearchResponseSchema.parse(response));
    } catch (error) {
      return handleSavedSearchError(context, error);
    }
  });
  routes.delete('/:savedSearchId', async (context) => {
    const body = await readJsonBody(context);
    if (!body.success) return invalidRequest(context, 'Request body must be valid JSON');
    const request = deleteSavedSearchRequestSchema.safeParse(body.data);
    if (!request.success) return invalidRequest(context, request.error.issues[0]?.message ?? 'Invalid Saved Search');
    try {
      const response: DeleteSavedSearchResponse = {
        success: true,
        data: service.delete(context.req.param('savedSearchId'), request.data),
      };
      return context.json(deleteSavedSearchResponseSchema.parse(response));
    } catch (error) {
      return handleSavedSearchError(context, error);
    }
  });
  routes.get('/:savedSearchId/entries', async (context) => {
    const query = savedSearchExecutionQuerySchema.safeParse({
      limit: context.req.query('limit'),
      cursor: context.req.query('cursor'),
    });
    if (!query.success) return invalidRequest(context, query.error.issues[0]?.message ?? 'Invalid Saved Search query');
    try {
      const response: SavedSearchExecutionResponse = {
        success: true,
        data: await service.execute(context.req.param('savedSearchId'), query.data),
      };
      return context.json(savedSearchExecutionResponseSchema.parse(response));
    } catch (error) {
      return handleSavedSearchError(context, error);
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

function handleSavedSearchError(context: Context<AppBindings>, error: unknown): Response {
  if (error instanceof ZodError) {
    return invalidRequest(context, error.issues[0]?.message ?? 'Invalid Saved Search request');
  }
  if (error instanceof AdvancedSearchRepositoryError) {
    const status =
      error.code === 'INVALID_REQUEST'
        ? 400
        : error.code === 'SEARCH_CURSOR_STALE'
          ? 409
          : error.code === 'TAG_NOT_FOUND' || error.code === 'FEED_NOT_FOUND' || error.code === 'FOLDER_NOT_FOUND'
            ? 404
            : error.code === 'SEARCH_INDEX_BUILDING' ||
                error.code === 'SEARCH_LEXICAL_UNAVAILABLE' ||
                error.code === 'SEARCH_SEMANTIC_UNAVAILABLE' ||
                error.code === 'SEARCH_HYBRID_UNAVAILABLE'
              ? 503
              : 500;
    return errorResponse(context, error.code, error.message, status);
  }
  if (!(error instanceof SavedSearchRuleRepositoryError)) throw error;
  const status =
    error.code === 'SAVED_SEARCH_NOT_FOUND' || error.code === 'TAG_NOT_FOUND'
      ? 404
      : error.code === 'SAVED_SEARCH_NAME_CONFLICT' || error.code === 'SAVED_SEARCH_VERSION_CONFLICT'
        ? 409
        : error.code === 'INVALID_REQUEST'
          ? 400
          : 500;
  return errorResponse(context, error.code, error.message, status);
}

function errorResponse(context: Context<AppBindings>, code: string, message: string, status: number): Response {
  return context.json(createErrorResponse({ code, message, requestId: context.get('requestId') }), status as 400);
}
