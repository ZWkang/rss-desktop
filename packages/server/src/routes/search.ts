import {
  advancedSearchRebuildRequestSchema,
  advancedSearchRebuildResponseSchema,
  advancedSearchResponseSchema,
  advancedSearchStatusResponseSchema,
  entryQueryV1Schema,
  searchEntriesQuerySchema,
  searchEntriesResponseSchema,
  type AdvancedSearchRebuildResponse,
  type AdvancedSearchResponse,
  type AdvancedSearchStatusResponse,
  type SearchEntriesResponse,
} from '@agent-collab/contracts';
import { Hono, type Context } from 'hono';

import { createErrorResponse } from '../http/responses';
import type { AdvancedSearchService } from '../advanced-search/service';
import { AdvancedSearchRepositoryError } from '../advanced-search/query-repository';
import { SearchServiceError, type SearchService } from '../search/service';
import type { AppBindings } from '../types';

export function createSearchRoutes(
  service: SearchService,
  advancedSearchService?: AdvancedSearchService,
): Hono<AppBindings> {
  const routes = new Hono<AppBindings>();
  routes.get('/', (context) => {
    const query = searchEntriesQuerySchema.safeParse({
      query: context.req.query('query'),
      limit: context.req.query('limit'),
      cursor: context.req.query('cursor'),
    });
    if (!query.success) {
      return invalidRequest(context, query.error.issues[0]?.message ?? 'Invalid search query');
    }
    try {
      const response: SearchEntriesResponse = { success: true, data: service.searchEntries(query.data) };
      return context.json(searchEntriesResponseSchema.parse(response));
    } catch (error) {
      if (!(error instanceof SearchServiceError)) throw error;
      return invalidRequest(context, error.message);
    }
  });
  if (advancedSearchService !== undefined) {
    routes.post('/', async (context) => {
      let body: unknown;
      try {
        body = await context.req.json();
      } catch {
        return invalidRequest(context, 'Request body must be valid JSON');
      }
      const query = entryQueryV1Schema.safeParse(body);
      if (!query.success) {
        if (hasUnsupportedEntryQueryVersion(body)) {
          return context.json(
            createErrorResponse({
              code: 'ENTRY_QUERY_VERSION_UNSUPPORTED',
              message: 'Entry query version is unsupported',
              requestId: context.get('requestId'),
            }),
            400,
          );
        }
        return invalidRequest(context, query.error.issues[0]?.message ?? 'Invalid advanced search query');
      }
      try {
        const response: AdvancedSearchResponse = {
          success: true,
          data: await advancedSearchService.queryEntries(query.data),
        };
        return context.json(advancedSearchResponseSchema.parse(response));
      } catch (error) {
        return handleAdvancedSearchError(context, error);
      }
    });
    routes.get('/status', (context) => {
      try {
        const response: AdvancedSearchStatusResponse = {
          success: true,
          data: advancedSearchService.getStatus(),
        };
        return context.json(advancedSearchStatusResponseSchema.parse(response));
      } catch (error) {
        return handleAdvancedSearchError(context, error);
      }
    });
    routes.post('/rebuild', async (context) => {
      let body: unknown;
      try {
        body = await context.req.json();
      } catch {
        return invalidRequest(context, 'Request body must be valid JSON');
      }
      const request = advancedSearchRebuildRequestSchema.safeParse(body);
      if (!request.success) {
        return invalidRequest(context, request.error.issues[0]?.message ?? 'Invalid rebuild request');
      }
      try {
        const response: AdvancedSearchRebuildResponse = {
          success: true,
          data: await advancedSearchService.rebuild(),
        };
        return context.json(advancedSearchRebuildResponseSchema.parse(response));
      } catch (error) {
        return handleAdvancedSearchError(context, error);
      }
    });
  }
  return routes;
}

function hasUnsupportedEntryQueryVersion(body: unknown): boolean {
  return (
    typeof body === 'object' &&
    body !== null &&
    !Array.isArray(body) &&
    Object.hasOwn(body, 'queryVersion') &&
    (body as Record<string, unknown>).queryVersion !== 1
  );
}

function invalidRequest(context: Context<AppBindings>, message: string): Response {
  return context.json(
    createErrorResponse({ code: 'INVALID_REQUEST', message, requestId: context.get('requestId') }),
    400,
  );
}

function handleAdvancedSearchError(context: Context<AppBindings>, error: unknown): Response {
  if (!(error instanceof AdvancedSearchRepositoryError)) throw error;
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
  return context.json(
    createErrorResponse({
      code: error.code,
      message: error.message,
      requestId: context.get('requestId'),
    }),
    status,
  );
}
