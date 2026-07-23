import { type MediaCacheResponse } from '@agent-collab/contracts';
import { Hono, type Context } from 'hono';

import { createErrorResponse } from '../http/responses';
import { MediaFetchError, type MediaErrorCode } from '../media/fetcher';
import type { MediaService } from '../media/service';
import type { AppBindings } from '../types';

export function createMediaRoutes(service: MediaService): Hono<AppBindings> {
  const routes = new Hono<AppBindings>();

  routes.get('/cache', async (context) => {
    try {
      const response: MediaCacheResponse = { success: true, data: await service.getCacheStatus() };
      return context.json(response);
    } catch (error) {
      return cacheFailure(context, error);
    }
  });

  routes.delete('/cache', async (context) => {
    try {
      const response: MediaCacheResponse = { success: true, data: await service.clearCache() };
      return context.json(response);
    } catch (error) {
      return cacheFailure(context, error);
    }
  });

  routes.get('/', async (context) => {
    const sourceUrl = context.req.query('url');
    if (sourceUrl === undefined || sourceUrl.length === 0) {
      return context.json(
        createErrorResponse({
          code: 'INVALID_REQUEST',
          message: 'Media URL is required',
          requestId: context.get('requestId'),
        }),
        400,
      );
    }

    try {
      const resource = await service.get(sourceUrl);
      return new Response(Uint8Array.from(resource.body).buffer, {
        status: 200,
        headers: {
          'cache-control': 'private, max-age=31536000, immutable',
          'content-length': String(resource.body.byteLength),
          'content-type': resource.contentType,
          'x-request-id': context.get('requestId'),
        },
      });
    } catch (error) {
      if (!(error instanceof MediaFetchError)) throw error;
      return context.json(
        createErrorResponse({ code: error.code, message: error.message, requestId: context.get('requestId') }),
        statusFor(error.code),
      );
    }
  });

  return routes;
}

function cacheFailure(context: Context<AppBindings>, error: unknown): Response {
  const message = error instanceof Error ? error.message : String(error);
  return context.json(
    createErrorResponse({ code: 'MEDIA_CACHE_FAILED', message, requestId: context.get('requestId') }),
    500,
  );
}

function statusFor(code: MediaErrorCode): 403 | 413 | 415 | 502 {
  switch (code) {
    case 'MEDIA_URL_BLOCKED':
    case 'MEDIA_REDIRECT_BLOCKED':
      return 403;
    case 'MEDIA_TOO_LARGE':
      return 413;
    case 'MEDIA_TYPE_BLOCKED':
      return 415;
    case 'MEDIA_FETCH_FAILED':
    case 'MEDIA_HTTP_ERROR':
      return 502;
  }
}
