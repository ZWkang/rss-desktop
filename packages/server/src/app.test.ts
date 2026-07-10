import { apiErrorResponseSchema, healthResponseSchema, serviceIndexResponseSchema } from '@agent-collab/contracts';
import { describe, expect, test } from 'bun:test';

import { createApp } from './app';
import type { Logger } from './lib/logger';
import type { ServerConfig } from './types';

const testConfig: ServerConfig = {
  host: '127.0.0.1',
  port: 0,
  environment: 'test',
  serviceName: '@agent-collab/server',
  serviceVersion: '0.1.0',
  databasePath: ':memory:',
};

const noop = (): void => {};
const noopLogger: Logger = {
  debug: noop,
  info: noop,
  warn: noop,
  error: noop,
  child: () => noopLogger,
};

describe('createApp', () => {
  test('lists only real endpoints in the service index', async () => {
    const response = await createApp({ config: testConfig, logger: noopLogger }).request('/', {
      headers: { 'x-request-id': 'root-request' },
    });
    const parsed = serviceIndexResponseSchema.parse(await response.json());

    expect(response.status).toBe(200);
    expect(parsed.data.endpoints).toEqual(['/api', '/api/health']);
    expect(parsed.data.requestId).toBe('root-request');
  });

  test('lists only health in the API index', async () => {
    const response = await createApp({ config: testConfig, logger: noopLogger }).request('/api');
    const parsed = serviceIndexResponseSchema.parse(await response.json());

    expect(response.status).toBe(200);
    expect(parsed.data.endpoints).toEqual(['/api/health']);
  });

  test('responds to health checks with real configuration and request context', async () => {
    const response = await createApp({ config: testConfig, logger: noopLogger }).request('/api/health', {
      headers: { 'x-request-id': 'health-request' },
    });
    const parsed = healthResponseSchema.parse(await response.json());

    expect(response.status).toBe(200);
    expect(response.headers.get('x-request-id')).toBe('health-request');
    expect(parsed.data.environment).toBe('test');
    expect(parsed.data.serviceName).toBe('@agent-collab/server');
    expect(parsed.data.requestId).toBe('health-request');
    expect(parsed.data.uptimeMs).toBeGreaterThanOrEqual(0);
  });

  test('returns an explicit structured not found response', async () => {
    const response = await createApp({ config: testConfig, logger: noopLogger }).request('/missing');
    const parsed = apiErrorResponseSchema.parse(await response.json());

    expect(response.status).toBe(404);
    expect(parsed.error.code).toBe('NOT_FOUND');
    expect(parsed.error.message).toBe('Route not found: GET /missing');
  });
});
