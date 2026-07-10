import { HTTPException } from 'hono/http-exception';

import { createErrorResponse } from '../http/responses';
import type { Logger } from '../lib/logger';
import type { AppBindings } from '../types';
import type { ErrorHandler } from 'hono';

export function createErrorHandler(logger: Logger): ErrorHandler<AppBindings> {
  return (error, context): Response => {
    const requestId = context.get('requestId');

    if (error instanceof HTTPException) {
      logger.warn('request_failed', { requestId, status: error.status, message: error.message });
      return context.json(createErrorResponse({ code: 'HTTP_ERROR', message: error.message, requestId }), error.status);
    }

    logger.error('request_error', { requestId, error });
    return context.json(
      createErrorResponse({
        code: 'INTERNAL_SERVER_ERROR',
        message: 'Internal server error',
        requestId,
      }),
      500,
    );
  };
}
