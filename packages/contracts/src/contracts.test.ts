import { describe, expect, test } from 'bun:test';

import { apiErrorResponseSchema, appMetadataSchema, healthResponseSchema, serviceIndexResponseSchema } from './index';

describe('shared contracts', () => {
  test('parses a service index response', () => {
    const parsed = serviceIndexResponseSchema.parse({
      success: true,
      data: {
        serviceName: '@agent-collab/server',
        serviceVersion: '0.1.0',
        endpoints: ['/api', '/api/health'],
        requestId: 'request-1',
      },
    });

    expect(parsed.data.endpoints).toEqual(['/api', '/api/health']);
  });

  test('rejects an error response without a request id', () => {
    expect(() =>
      apiErrorResponseSchema.parse({
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: 'Missing route',
        },
      }),
    ).toThrow();
  });

  test('parses a healthy service response with millisecond timestamps', () => {
    const parsed = healthResponseSchema.parse({
      success: true,
      data: {
        status: 'ok',
        serviceName: '@agent-collab/server',
        serviceVersion: '0.1.0',
        environment: 'test',
        uptimeMs: 42,
        timestampMs: 1_750_000_000_000,
        requestId: 'request-2',
      },
    });

    expect(parsed.data.timestampMs).toBe(1_750_000_000_000);
  });

  test('rejects invalid environments and timestamps', () => {
    const invalidResponse = {
      success: true,
      data: {
        status: 'ok',
        serviceName: '@agent-collab/server',
        serviceVersion: '0.1.0',
        environment: 'preview',
        uptimeMs: 42,
        timestampMs: -1,
        requestId: 'request-3',
      },
    };

    expect(() => healthResponseSchema.parse(invalidResponse)).toThrow();
  });

  test('validates application metadata crossing the Electron IPC boundary', () => {
    const parsed = appMetadataSchema.parse({
      productName: 'Agent Collab',
      version: '0.1.0',
      platform: 'darwin',
    });

    expect(parsed.productName).toBe('Agent Collab');
  });
});
