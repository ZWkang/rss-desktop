import { timingSafeEqual } from 'node:crypto';

import type { MiddlewareHandler } from 'hono';

import { createErrorResponse } from '../http/responses';
import type { AppBindings } from '../types';

export function createLocalApiAuth(localApiToken: string | undefined): MiddlewareHandler<AppBindings> {
  return async (context, next): Promise<Response | void> => {
    if (localApiToken === undefined) {
      await next();
      return;
    }

    const authorization = context.req.header('authorization');
    const providedToken = authorization?.startsWith('Bearer ') === true ? authorization.slice('Bearer '.length) : '';

    if (!tokensMatch(providedToken, localApiToken)) {
      return context.json(
        createErrorResponse({
          code: 'UNAUTHORIZED',
          message: 'A valid local API token is required',
          requestId: context.get('requestId'),
        }),
        401,
      );
    }

    await next();
  };
}

function tokensMatch(providedToken: string, expectedToken: string): boolean {
  const provided = Buffer.from(providedToken);
  const expected = Buffer.from(expectedToken);

  return provided.length === expected.length && timingSafeEqual(provided, expected);
}
