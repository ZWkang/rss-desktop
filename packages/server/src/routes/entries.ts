import { entriesQuerySchema, type EntriesResponse } from '@agent-collab/contracts';
import { Hono } from 'hono';

import type { FeedService } from '../feed/service';
import { createErrorResponse } from '../http/responses';
import type { AppBindings } from '../types';

export function createEntryRoutes(service: FeedService): Hono<AppBindings> {
  const routes = new Hono<AppBindings>();

  routes.get('/', (context) => {
    const query = entriesQuerySchema.safeParse({
      limit: context.req.query('limit'),
      cursor: context.req.query('cursor'),
    });
    if (!query.success) {
      return context.json(
        createErrorResponse({
          code: 'INVALID_REQUEST',
          message: query.error.issues[0]?.message ?? 'Invalid entry page query',
          requestId: context.get('requestId'),
        }),
        400,
      );
    }

    try {
      const response: EntriesResponse = { success: true, data: service.listAllEntries(query.data) };
      return context.json(response);
    } catch (error) {
      if (!(error instanceof Error) || error.message !== 'Invalid entry cursor') {
        throw error;
      }
      return context.json(
        createErrorResponse({
          code: 'INVALID_REQUEST',
          message: error.message,
          requestId: context.get('requestId'),
        }),
        400,
      );
    }
  });

  return routes;
}
