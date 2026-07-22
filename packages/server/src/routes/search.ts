import {
  searchEntriesQuerySchema,
  searchEntriesResponseSchema,
  type SearchEntriesResponse,
} from '@agent-collab/contracts';
import { Hono, type Context } from 'hono';

import { createErrorResponse } from '../http/responses';
import { SearchServiceError, type SearchService } from '../search/service';
import type { AppBindings } from '../types';

export function createSearchRoutes(service: SearchService): Hono<AppBindings> {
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
  return routes;
}

function invalidRequest(context: Context<AppBindings>, message: string): Response {
  return context.json(
    createErrorResponse({ code: 'INVALID_REQUEST', message, requestId: context.get('requestId') }),
    400,
  );
}
