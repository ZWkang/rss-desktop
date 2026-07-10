import { randomUUID } from 'node:crypto';

import type { MiddlewareHandler } from 'hono';

import type { AppBindings } from '../types';

export const requestContext: MiddlewareHandler<AppBindings> = async (context, next): Promise<void> => {
  const requestId = context.req.header('x-request-id') ?? randomUUID();
  context.set('requestId', requestId);
  context.header('x-request-id', requestId);
  await next();
};
