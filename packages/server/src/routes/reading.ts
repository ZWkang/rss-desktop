import {
  entryReadingPositionResponseSchema,
  readingAnchorWindowQuerySchema,
  readingAnchorWindowResponseSchema,
  readingBatchCommandRequestSchema,
  readingEntriesQuerySchema,
  readingEntryCommandSchema,
  readingScopeCommandScopeSchema,
  readingScopeCommandRequestSchema,
  readingScopePositionResponseSchema,
  readingScopeSchema,
  saveEntryReadingPositionRequestSchema,
  saveReadingScopePositionRequestSchema,
  type EntryReadingPositionResponse,
  type ReadingAnchorWindowResponse,
  type ReadingCountsResponse,
  type ReadingBatchCommandResponse,
  type ReadingEntriesResponse,
  type ReadingEntryCommandResponse,
  type ReadingScopeCommandPreviewResponse,
  type ReadingScopeCommandResponse,
  type ReadingScopePositionResponse,
  type ReadingScopeUnreadCountResponse,
} from '@agent-collab/contracts';
import { Hono, type Context } from 'hono';

import { createErrorResponse } from '../http/responses';
import { ReadingServiceError, type ReadingService } from '../reading/service';
import type { AppBindings } from '../types';

export function createReadingRoutes(service: ReadingService): Hono<AppBindings> {
  const routes = new Hono<AppBindings>();

  routes.get('/entries/:entryId/position', (context) => {
    try {
      const response: EntryReadingPositionResponse = {
        success: true,
        data: { position: service.getEntryReadingPosition(context.req.param('entryId')) },
      };
      return context.json(entryReadingPositionResponseSchema.parse(response));
    } catch (error) {
      return handleServiceError(context, error);
    }
  });

  routes.put('/entries/:entryId/position', async (context) => {
    const body = await readJsonBody(context);
    if (!body.success) return invalidRequest(context, 'Request body must be valid JSON');
    const request = saveEntryReadingPositionRequestSchema.safeParse(body.data);
    if (!request.success) {
      return invalidRequest(context, request.error.issues[0]?.message ?? 'Invalid entry reading position');
    }
    try {
      const response: EntryReadingPositionResponse = {
        success: true,
        data: { position: service.saveEntryReadingPosition(context.req.param('entryId'), request.data) },
      };
      return context.json(entryReadingPositionResponseSchema.parse(response));
    } catch (error) {
      return handleServiceError(context, error);
    }
  });

  routes.get('/scope-position', (context) => {
    const scope = readingScopeSchema.safeParse(
      scopeFromQuery(context.req.query('scope'), context.req.query('feedId'), context.req.query('folderId')),
    );
    if (!scope.success) return invalidRequest(context, scope.error.issues[0]?.message ?? 'Invalid reading scope');
    try {
      const response: ReadingScopePositionResponse = {
        success: true,
        data: { position: service.getReadingScopePosition(scope.data) },
      };
      return context.json(readingScopePositionResponseSchema.parse(response));
    } catch (error) {
      return handleServiceError(context, error);
    }
  });

  routes.put('/scope-position', async (context) => {
    const body = await readJsonBody(context);
    if (!body.success) return invalidRequest(context, 'Request body must be valid JSON');
    const request = saveReadingScopePositionRequestSchema.safeParse(body.data);
    if (!request.success) {
      return invalidRequest(context, request.error.issues[0]?.message ?? 'Invalid reading scope position');
    }
    try {
      const response: ReadingScopePositionResponse = {
        success: true,
        data: { position: service.saveReadingScopePosition(request.data) },
      };
      return context.json(readingScopePositionResponseSchema.parse(response));
    } catch (error) {
      return handleServiceError(context, error);
    }
  });

  routes.get('/anchor-window', (context) => {
    const query = readingAnchorWindowQuerySchema.safeParse({
      scope: scopeFromQuery(context.req.query('scope'), context.req.query('feedId'), context.req.query('folderId')),
      anchorEntryId: context.req.query('anchorEntryId'),
      limit: context.req.query('limit'),
    });
    if (!query.success) {
      return invalidRequest(context, query.error.issues[0]?.message ?? 'Invalid reading anchor window query');
    }
    try {
      const response: ReadingAnchorWindowResponse = {
        success: true,
        data: service.getReadingAnchorWindow(query.data),
      };
      return context.json(readingAnchorWindowResponseSchema.parse(response));
    } catch (error) {
      return handleServiceError(context, error);
    }
  });

  routes.get('/entries', (context) => {
    const query = readingEntriesQuerySchema.safeParse({
      scope: scopeFromQuery(context.req.query('scope'), context.req.query('feedId'), context.req.query('folderId')),
      limit: context.req.query('limit'),
      cursor: context.req.query('cursor'),
      tagIds: context.req.queries('tagId'),
    });
    if (!query.success) {
      return invalidRequest(context, query.error.issues[0]?.message ?? 'Invalid reading page query');
    }
    try {
      const response: ReadingEntriesResponse = { success: true, data: service.listEntries(query.data) };
      return context.json(response);
    } catch (error) {
      return handleServiceError(context, error);
    }
  });

  routes.get('/counts', (context) => {
    const response: ReadingCountsResponse = { success: true, data: service.getCounts() };
    return context.json(response);
  });

  routes.get('/scope-unread-count', (context) => {
    const scope = readingScopeCommandScopeSchema.safeParse(
      scopeFromQuery(context.req.query('scope'), context.req.query('feedId'), context.req.query('folderId')),
    );
    if (!scope.success) {
      return invalidRequest(context, scope.error.issues[0]?.message ?? 'Invalid reading scope');
    }
    try {
      const response: ReadingScopeUnreadCountResponse = {
        success: true,
        data: service.getScopeUnreadCount(scope.data),
      };
      return context.json(response);
    } catch (error) {
      return handleServiceError(context, error);
    }
  });

  routes.post('/scope-commands/preview', async (context) => {
    const body = await readJsonBody(context);
    if (!body.success) return invalidRequest(context, 'Request body must be valid JSON');
    const request = readingScopeCommandRequestSchema.safeParse(body.data);
    if (!request.success) {
      return invalidRequest(context, request.error.issues[0]?.message ?? 'Invalid reading scope command');
    }
    try {
      const response: ReadingScopeCommandPreviewResponse = {
        success: true,
        data: service.previewScopeCommand(request.data),
      };
      return context.json(response);
    } catch (error) {
      return handleServiceError(context, error);
    }
  });

  routes.post('/scope-commands', async (context) => {
    const body = await readJsonBody(context);
    if (!body.success) return invalidRequest(context, 'Request body must be valid JSON');
    const request = readingScopeCommandRequestSchema.safeParse(body.data);
    if (!request.success) {
      return invalidRequest(context, request.error.issues[0]?.message ?? 'Invalid reading scope command');
    }
    try {
      const response: ReadingScopeCommandResponse = {
        success: true,
        data: service.commandScope(request.data, { requestId: context.get('requestId') }),
      };
      return context.json(response);
    } catch (error) {
      return handleServiceError(context, error);
    }
  });

  routes.post('/entries/batch-commands', async (context) => {
    const body = await readJsonBody(context);
    if (!body.success) return invalidRequest(context, 'Request body must be valid JSON');
    const request = readingBatchCommandRequestSchema.safeParse(body.data);
    if (!request.success) {
      return invalidRequest(context, request.error.issues[0]?.message ?? 'Invalid reading batch command');
    }
    try {
      const response: ReadingBatchCommandResponse = {
        success: true,
        data: service.commandBatch(request.data, { requestId: context.get('requestId') }),
      };
      return context.json(response);
    } catch (error) {
      return handleServiceError(context, error);
    }
  });

  routes.post('/entries/:entryId/commands', async (context) => {
    let body: unknown;
    try {
      body = await context.req.json();
    } catch {
      return invalidRequest(context, 'Request body must be valid JSON');
    }
    const request = readingEntryCommandSchema.safeParse(body);
    if (!request.success) {
      return invalidRequest(context, request.error.issues[0]?.message ?? 'Invalid reading entry command');
    }
    try {
      const response: ReadingEntryCommandResponse = {
        success: true,
        data: service.command(context.req.param('entryId'), request.data, {
          requestId: context.get('requestId'),
        }),
      };
      return context.json(response);
    } catch (error) {
      return handleServiceError(context, error);
    }
  });

  return routes;
}

function scopeFromQuery(scope: string | undefined, feedId: string | undefined, folderId: string | undefined): unknown {
  return {
    kind: scope,
    ...(feedId === undefined ? {} : { feedId }),
    ...(folderId === undefined ? {} : { folderId }),
  };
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

function handleServiceError(context: Context<AppBindings>, error: unknown): Response {
  if (!(error instanceof ReadingServiceError)) throw error;
  return context.json(
    createErrorResponse({ code: error.code, message: error.message, requestId: context.get('requestId') }),
    error.code === 'ENTRY_NOT_FOUND' ||
      error.code === 'FEED_NOT_FOUND' ||
      error.code === 'FOLDER_NOT_FOUND' ||
      error.code === 'TAG_NOT_FOUND'
      ? 404
      : 400,
  );
}
