import { feedDiscoveryRequestSchema, type FeedDiscoveryResponse } from '@agent-collab/contracts';
import { Hono, type Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

import { FeedDiscoveryServiceError, type FeedDiscoveryService } from '../feed/discovery-service';
import { FeedFetchError } from '../feed/fetcher';
import { createErrorResponse } from '../http/responses';
import type { AppBindings } from '../types';

export function createFeedDiscoveryRoutes(service: FeedDiscoveryService): Hono<AppBindings> {
  const routes = new Hono<AppBindings>();

  routes.post('/', async (context) => {
    let body: unknown;
    try {
      body = await context.req.json();
    } catch {
      return invalidRequest(context, 'Request body must be valid JSON');
    }
    const request = feedDiscoveryRequestSchema.safeParse(body);
    if (!request.success) {
      return invalidRequest(context, request.error.issues[0]?.message ?? 'Invalid feed discovery request');
    }

    try {
      const response: FeedDiscoveryResponse = { success: true, data: await service.discover(request.data) };
      return context.json(response);
    } catch (error) {
      if (!(error instanceof FeedFetchError) && !(error instanceof FeedDiscoveryServiceError)) throw error;
      return context.json(
        createErrorResponse({ code: error.code, message: error.message, requestId: context.get('requestId') }),
        discoveryStatus(error.code),
      );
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

function discoveryStatus(code: FeedFetchError['code'] | FeedDiscoveryServiceError['code']): ContentfulStatusCode {
  switch (code) {
    case 'FEED_URL_BLOCKED':
    case 'FEED_REDIRECT_BLOCKED':
      return 403;
    case 'FEED_FETCH_FAILED':
    case 'FEED_HTTP_ERROR':
      return 502;
    case 'FEED_DISCOVERY_NO_CANDIDATES':
    case 'FEED_DISCOVERY_UNSUPPORTED_DOCUMENT':
    case 'FEED_DISCOVERY_INVALID_CANDIDATE':
      return 422;
  }
}
