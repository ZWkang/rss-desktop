import type { MiddlewareHandler } from 'hono';

import type { Logger } from '../lib/logger';
import type { AppBindings } from '../types';

export function createRequestLogger(logger: Logger): MiddlewareHandler<AppBindings> {
  return async (context, next): Promise<void> => {
    const startedAt = performance.now();
    await next();
    logger.info('request_completed', {
      requestId: context.get('requestId'),
      method: context.req.method,
      path: context.req.routePath,
      status: context.res.status,
      durationMs: Math.round(performance.now() - startedAt),
    });
  };
}
