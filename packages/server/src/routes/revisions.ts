import {
  entryRevisionDetailResponseSchema,
  entryRevisionListQuerySchema,
  entryRevisionPageResponseSchema,
} from '@agent-collab/contracts';
import { Hono, type Context } from 'hono';

import { createErrorResponse } from '../http/responses';
import { RevisionServiceError, type RevisionService } from '../revision/service';
import type { AppBindings } from '../types';

export function createEntryRevisionRoutes(service: RevisionService): Hono<AppBindings> {
  const routes = new Hono<AppBindings>();

  routes.get('/:entryId/revisions', (context) => {
    const query = entryRevisionListQuerySchema.safeParse({
      limit: context.req.query('limit'),
      cursor: context.req.query('cursor'),
    });
    if (!query.success) {
      return invalidRequest(context, query.error.issues[0]?.message ?? 'Invalid entry revision page query');
    }
    try {
      return context.json(
        entryRevisionPageResponseSchema.parse({
          success: true,
          data: service.listRevisions(context.req.param('entryId'), query.data),
        }),
      );
    } catch (error) {
      return handleRevisionServiceError(context, error);
    }
  });

  routes.get('/:entryId/revisions/:revisionId', (context) => {
    try {
      return context.json(
        entryRevisionDetailResponseSchema.parse({
          success: true,
          data: service.getRevisionDetail(context.req.param('entryId'), context.req.param('revisionId')),
        }),
      );
    } catch (error) {
      return handleRevisionServiceError(context, error);
    }
  });

  return routes;
}

function invalidRequest(context: Context<AppBindings>, message: string): Response {
  return context.json(
    createErrorResponse({
      code: 'INVALID_REQUEST',
      message,
      requestId: context.get('requestId'),
    }),
    400,
  );
}

function handleRevisionServiceError(context: Context<AppBindings>, error: unknown): Response {
  if (!(error instanceof RevisionServiceError)) throw error;
  return context.json(
    createErrorResponse({
      code: error.code,
      message: error.message,
      requestId: context.get('requestId'),
    }),
    error.code === 'INVALID_REQUEST' ? 400 : 404,
  );
}
