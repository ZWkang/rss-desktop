import {
  createFeedRequestSchema,
  createFeedResponseSchema,
  deleteFeedRequestSchema,
  deleteFeedResponseSchema,
  feedEntriesQuerySchema,
  feedDeletePreviewResponseSchema,
  refreshFeedResponseSchema,
  type CreateFeedResponse,
  type DeleteFeedResponse,
  type FeedDeletePreviewResponse,
  type FeedAlreadyExistsErrorResponse,
  type FeedEntriesResponse,
  type FeedListResponse,
  type FeedResponse,
  type RefreshFeedResponse,
} from '@agent-collab/contracts';
import { Hono, type Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

import { FeedServiceError, type FeedService, type FeedServiceErrorCode } from '../feed/service';
import { createErrorResponse } from '../http/responses';
import type { AppBindings } from '../types';

export function createFeedRoutes(service: FeedService): Hono<AppBindings> {
  const routes = new Hono<AppBindings>();

  routes.post('/', async (context) => {
    let body: unknown;
    try {
      body = await context.req.json();
    } catch {
      return invalidRequest(context, 'Request body must be valid JSON');
    }
    const request = createFeedRequestSchema.safeParse(body);
    if (!request.success) {
      return invalidRequest(context, request.error.issues[0]?.message ?? 'Invalid feed request');
    }

    try {
      const response: CreateFeedResponse = createFeedResponseSchema.parse({
        success: true,
        data: await service.createFeed(request.data),
      });
      return context.json(response, 201);
    } catch (error) {
      return handleServiceError(context, error);
    }
  });

  routes.get('/', (context) => {
    const response: FeedListResponse = { success: true, data: { feeds: service.listFeeds() } };
    return context.json(response);
  });

  routes.get('/:feedId/delete-preview', (context) => {
    try {
      const response: FeedDeletePreviewResponse = feedDeletePreviewResponseSchema.parse({
        success: true,
        data: service.previewFeedDeletion(context.req.param('feedId')),
      });
      return context.json(response);
    } catch (error) {
      return handleServiceError(context, error);
    }
  });

  routes.delete('/:feedId', async (context) => {
    let body: unknown;
    try {
      body = await context.req.json();
    } catch {
      return invalidRequest(context, 'Request body must be valid JSON');
    }
    const request = deleteFeedRequestSchema.safeParse(body);
    if (!request.success) {
      return invalidRequest(context, request.error.issues[0]?.message ?? 'Invalid Feed deletion request');
    }
    try {
      const response: DeleteFeedResponse = deleteFeedResponseSchema.parse({
        success: true,
        data: service.deleteFeed(context.req.param('feedId'), request.data, { requestId: context.get('requestId') }),
      });
      return context.json(response);
    } catch (error) {
      return handleServiceError(context, error);
    }
  });

  routes.post('/:feedId/refresh', async (context) => {
    try {
      const response: RefreshFeedResponse = refreshFeedResponseSchema.parse({
        success: true,
        data: await service.refreshFeed(context.req.param('feedId')),
      });
      return context.json(response);
    } catch (error) {
      return handleServiceError(context, error);
    }
  });

  routes.get('/:feedId/entries', (context) => {
    const query = feedEntriesQuerySchema.safeParse({
      limit: context.req.query('limit'),
      cursor: context.req.query('cursor'),
    });
    if (!query.success) {
      return invalidRequest(context, query.error.issues[0]?.message ?? 'Invalid entry page query');
    }
    try {
      const response: FeedEntriesResponse = {
        success: true,
        data: service.listEntries(context.req.param('feedId'), query.data),
      };
      return context.json(response);
    } catch (error) {
      return handleServiceError(context, error);
    }
  });

  routes.get('/:feedId', (context) => {
    try {
      const response: FeedResponse = {
        success: true,
        data: { feed: service.getFeed(context.req.param('feedId')) },
      };
      return context.json(response);
    } catch (error) {
      return handleServiceError(context, error);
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

function handleServiceError(context: Context<AppBindings>, error: unknown): Response {
  if (!(error instanceof FeedServiceError)) {
    throw error;
  }
  if (error.code === 'FEED_ALREADY_EXISTS' && error.existingFeedId !== undefined) {
    const response: FeedAlreadyExistsErrorResponse = {
      success: false,
      error: {
        code: error.code,
        message: error.message,
        requestId: context.get('requestId'),
        existingFeedId: error.existingFeedId,
      },
    };
    return context.json(response, 409);
  }
  return context.json(
    createErrorResponse({ code: error.code, message: error.message, requestId: context.get('requestId') }),
    statusFor(error.code),
  );
}

function statusFor(code: FeedServiceErrorCode): ContentfulStatusCode {
  switch (code) {
    case 'FEED_URL_BLOCKED':
    case 'FEED_REDIRECT_BLOCKED':
      return 403;
    case 'FEED_ALREADY_EXISTS':
    case 'FEED_DELETE_CONFIRMATION_MISMATCH':
    case 'FEED_DELETE_PREVIEW_STALE':
    case 'FEED_DELETE_IDEMPOTENCY_CONFLICT':
      return 409;
    case 'FEED_NOT_FOUND':
      return 404;
    case 'FEED_FETCH_FAILED':
    case 'FEED_HTTP_ERROR':
      return 502;
    case 'FEED_FORMAT_UNSUPPORTED':
    case 'FEED_PARSE_FAILED':
      return 422;
  }
}
