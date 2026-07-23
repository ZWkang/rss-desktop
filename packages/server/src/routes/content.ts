import {
  entryContentDetailResponseSchema,
  entryContentExtractionResponseSchema,
  type ContentErrorCode,
} from '@agent-collab/contracts';
import { Hono, type Context } from 'hono';

import { ContentOperationError } from '../content/errors';
import type { ContentService } from '../content/service';
import { createErrorResponse } from '../http/responses';
import type { AppBindings } from '../types';

export function createEntryContentRoutes(service: ContentService): Hono<AppBindings> {
  const routes = new Hono<AppBindings>();

  routes.get('/:entryId/content', (context) => {
    try {
      return context.json(
        entryContentDetailResponseSchema.parse({
          success: true,
          data: service.getEntryContent(context.req.param('entryId')),
        }),
      );
    } catch (error) {
      return handleContentError(context, error);
    }
  });

  routes.post('/:entryId/content/extraction', async (context) => {
    try {
      const result = await service.extractEntryContent(context.req.param('entryId'));
      return context.json(
        entryContentExtractionResponseSchema.parse({
          success: true,
          data: result,
        }),
      );
    } catch (error) {
      return handleContentError(context, error);
    }
  });

  return routes;
}

function handleContentError(context: Context<AppBindings>, error: unknown): Response {
  if (!(error instanceof ContentOperationError)) throw error;
  return context.json(
    createErrorResponse({
      code: error.code,
      message: error.message,
      requestId: context.get('requestId'),
    }),
    contentErrorHttpStatus(error.code),
  );
}

function contentErrorHttpStatus(code: ContentErrorCode): 403 | 404 | 409 | 413 | 415 | 422 | 502 {
  switch (code) {
    case 'CONTENT_ENTRY_NOT_FOUND':
      return 404;
    case 'CONTENT_URL_BLOCKED':
    case 'CONTENT_REDIRECT_BLOCKED':
      return 403;
    case 'CONTENT_BASE_REVISION_CHANGED':
      return 409;
    case 'CONTENT_TOO_LARGE':
      return 413;
    case 'CONTENT_TYPE_BLOCKED':
      return 415;
    case 'CONTENT_SOURCE_URL_MISSING':
    case 'CONTENT_PARSE_FAILED':
    case 'CONTENT_NO_ARTICLE':
      return 422;
    case 'CONTENT_FETCH_FAILED':
    case 'CONTENT_HTTP_ERROR':
      return 502;
  }
}
