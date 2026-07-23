import {
  duplicateGroupListQuerySchema,
  duplicateGroupPageResponseSchema,
  duplicateGroupRebuildRequestSchema,
  duplicateGroupRebuildResponseSchema,
  duplicateGroupStatusResponseSchema,
} from '@agent-collab/contracts';
import { Hono, type Context } from 'hono';

import { DuplicateGroupServiceError, type DuplicateGroupService } from '../duplicate/service';
import { createErrorResponse } from '../http/responses';
import type { AppBindings } from '../types';

export function createDuplicateGroupRoutes(service: DuplicateGroupService): Hono<AppBindings> {
  const routes = new Hono<AppBindings>();

  routes.get('/', (context) => {
    const query = duplicateGroupListQuerySchema.safeParse(context.req.query());
    if (!query.success) {
      return invalidRequest(context, query.error.issues[0]?.message ?? 'Invalid duplicate group query');
    }
    try {
      return context.json(
        duplicateGroupPageResponseSchema.parse({
          success: true,
          data: service.listGroups(query.data),
        }),
      );
    } catch (error) {
      return handleDuplicateGroupError(context, error);
    }
  });

  routes.get('/status', (context) => {
    try {
      return context.json(
        duplicateGroupStatusResponseSchema.parse({
          success: true,
          data: service.getStatus(),
        }),
      );
    } catch (error) {
      return handleDuplicateGroupError(context, error);
    }
  });

  routes.post('/rebuild', async (context) => {
    let body: unknown;
    try {
      body = await context.req.json();
    } catch {
      return invalidRequest(context, 'Request body must be valid JSON');
    }
    const request = duplicateGroupRebuildRequestSchema.safeParse(body);
    if (!request.success) {
      return invalidRequest(context, request.error.issues[0]?.message ?? 'Invalid duplicate group rebuild request');
    }
    try {
      const status = await service.rebuild();
      if (status.availability !== 'available') {
        throw new DuplicateGroupServiceError(
          'DUPLICATE_REBUILD_FAILED',
          'Duplicate group rebuild completed without an active generation',
        );
      }
      return context.json(
        duplicateGroupRebuildResponseSchema.parse({
          success: true,
          data: status,
        }),
      );
    } catch (error) {
      return handleDuplicateGroupError(context, error);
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

function handleDuplicateGroupError(context: Context<AppBindings>, error: unknown): Response {
  if (!(error instanceof DuplicateGroupServiceError)) throw error;
  if (error.code === 'DUPLICATE_GROUP_INTEGRITY_FAILED') {
    return context.json(
      createErrorResponse({
        code: 'INTERNAL_SERVER_ERROR',
        message: 'Duplicate group integrity validation failed',
        requestId: context.get('requestId'),
      }),
      500,
    );
  }
  const status =
    error.code === 'INVALID_REQUEST'
      ? 400
      : error.code === 'DUPLICATE_GROUP_GENERATION_CHANGED'
        ? 409
        : error.code === 'DUPLICATE_GROUPS_UNAVAILABLE'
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
