import { describe, expect, test } from 'bun:test';
import { Hono } from 'hono';

import { createRequestLogger } from './request-logger';
import type { Logger } from '../lib/logger';
import type { AppBindings } from '../types';

describe('request logger', () => {
  test('logs the matched route template without target ids or query values', async () => {
    const records: Array<{ message: string; fields?: Record<string, unknown> }> = [];
    const logger: Logger = {
      debug: () => {},
      info: (message, fields) => records.push({ message, fields }),
      warn: () => {},
      error: () => {},
      child: () => logger,
    };
    const app = new Hono<AppBindings>();
    app.use('*', async (context, next) => {
      context.set('requestId', 'request-1');
      await next();
    });
    app.use('*', createRequestLogger(logger));
    app.delete('/api/feeds/:feedId', (context) => context.json({ success: true }));

    const response = await app.request('/api/feeds/private-feed-id?token=private-query', { method: 'DELETE' });
    expect(response.status).toBe(200);
    expect(records).toEqual([
      {
        message: 'request_completed',
        fields: expect.objectContaining({ method: 'DELETE', path: '/api/feeds/:feedId', status: 200 }),
      },
    ]);
    expect(JSON.stringify(records)).not.toMatch(/private-feed-id|private-query/u);
  });
});
