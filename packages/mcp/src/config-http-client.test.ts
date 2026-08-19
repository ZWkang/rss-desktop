import { afterEach, describe, expect, test } from 'bun:test';
import { healthResponseSchema, readingCountsResponseSchema } from '@agent-collab/contracts';

import { BusinessApiError, createBusinessApiClient, loadMcpConfig } from './index';

let fixture: Bun.Server<undefined> | undefined;

afterEach(async () => {
  if (fixture !== undefined) {
    await fixture.stop(true);
    fixture = undefined;
  }
});

describe('MCP runtime configuration', () => {
  test('strictly loads a fixed loopback host, non-privileged port, business API, token, and version', () => {
    const config = loadMcpConfig({
      NODE_ENV: 'production',
      MCP_HOST: '127.0.0.1',
      MCP_PORT: '49051',
      MCP_BUSINESS_API_BASE_URL: 'http://127.0.0.1:43123',
      LOCAL_API_TOKEN: 'local-secret',
      MCP_SERVICE_VERSION: '0.1.0',
    });

    expect(config).toEqual({
      environment: 'production',
      host: '127.0.0.1',
      port: 49_051,
      businessApiBaseUrl: new URL('http://127.0.0.1:43123/'),
      localApiToken: 'local-secret',
      serviceName: '@agent-collab/mcp',
      serviceVersion: '0.1.0',
    });
  });

  test('rejects missing or unsafe configuration without echoing secret values', () => {
    const base = {
      NODE_ENV: 'test',
      MCP_HOST: '127.0.0.1',
      MCP_PORT: '49051',
      MCP_BUSINESS_API_BASE_URL: 'http://127.0.0.1:43123',
      LOCAL_API_TOKEN: 'must-not-appear',
      MCP_SERVICE_VERSION: '0.1.0',
    };

    for (const env of [
      { ...base, MCP_HOST: '0.0.0.0' },
      { ...base, MCP_PORT: '0' },
      { ...base, MCP_PORT: '65536' },
      { ...base, MCP_BUSINESS_API_BASE_URL: 'http://192.168.1.2:43123' },
      { ...base, MCP_BUSINESS_API_BASE_URL: 'http://127.0.0.1:43123/api?token=must-not-appear' },
      { ...base, LOCAL_API_TOKEN: '' },
    ]) {
      expect(() => loadMcpConfig(env)).toThrow();
      try {
        loadMcpConfig(env);
      } catch (error) {
        expect(error).toMatchObject({ code: 'MCP_INVALID_CONFIG', stage: 'configuration' });
        expect(String(error)).not.toContain('must-not-appear');
      }
    }
  });
});

describe('authenticated business API client', () => {
  test('injects the existing bearer token, propagates request id, and parses a strict success contract', async () => {
    const observed: Array<{ authorization: string | null; requestId: string | null }> = [];
    fixture = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: (request) => {
        observed.push({
          authorization: request.headers.get('authorization'),
          requestId: request.headers.get('x-request-id'),
        });
        return Response.json(
          {
            success: true,
            data: { inbox: 1, unread: 1, favorite: 0, later: 0, archive: 0 },
          },
          { headers: { 'x-request-id': request.headers.get('x-request-id') ?? '' } },
        );
      },
    });
    const client = createBusinessApiClient({
      baseUrl: new URL(`http://127.0.0.1:${fixture.port}`),
      localApiToken: 'business-token',
    });

    const result = await client.request({
      method: 'GET',
      path: '/api/reading/counts',
      requestId: 'mcp-request-1',
      successSchema: readingCountsResponseSchema,
    });

    expect(result.data.unread).toBe(1);
    expect(observed).toEqual([{ authorization: 'Bearer business-token', requestId: 'mcp-request-1' }]);
  });

  test('maps business errors without exposing target ids or the internal response body', async () => {
    fixture = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: (request) =>
        Response.json(
          {
            success: false,
            error: { code: 'ENTRY_NOT_FOUND', message: 'Entry not found: private-entry', requestId: 'request-2' },
          },
          { status: 404, headers: { 'x-request-id': request.headers.get('x-request-id') ?? '' } },
        ),
    });
    const client = createBusinessApiClient({
      baseUrl: new URL(`http://127.0.0.1:${fixture.port}`),
      localApiToken: 'business-token',
    });

    const error = await client
      .request({
        method: 'POST',
        path: '/api/reading/entries/private-entry/commands',
        body: { command: 'mark-read' },
        requestId: 'request-2',
        successSchema: readingCountsResponseSchema,
      })
      .catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(BusinessApiError);
    expect(error).toMatchObject({ code: 'ENTRY_NOT_FOUND', requestId: 'request-2' });
    expect(String(error)).not.toContain('private-entry');
  });

  test('rejects missing, mismatched, or body-inconsistent response request ids', async () => {
    fixture = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: (request) => {
        const path = new URL(request.url).pathname;
        if (path === '/api/missing-request-id') {
          return Response.json({
            success: true,
            data: { inbox: 1, unread: 1, favorite: 0, later: 0, archive: 0 },
          });
        }
        if (path === '/api/mismatched-request-id') {
          return Response.json(
            { success: true, data: { inbox: 1, unread: 1, favorite: 0, later: 0, archive: 0 } },
            { headers: { 'x-request-id': 'different-request' } },
          );
        }
        return Response.json(
          {
            success: true,
            data: {
              status: 'ok',
              serviceName: '@agent-collab/server',
              serviceVersion: '0.1.0',
              environment: 'test',
              uptimeMs: 1,
              timestampMs: 1,
              requestId: 'different-request',
            },
          },
          { headers: { 'x-request-id': 'request-identity' } },
        );
      },
    });
    const client = createBusinessApiClient({
      baseUrl: new URL(`http://127.0.0.1:${fixture.port}`),
      localApiToken: 'business-token',
    });

    for (const [path, successSchema] of [
      ['/api/missing-request-id', readingCountsResponseSchema],
      ['/api/mismatched-request-id', readingCountsResponseSchema],
      ['/api/health', healthResponseSchema],
    ] as const) {
      const error = await client
        .request({ method: 'GET', path, requestId: 'request-identity', successSchema })
        .catch((reason: unknown) => reason);
      expect(error).toMatchObject({ code: 'BUSINESS_API_INVALID_RESPONSE', requestId: 'request-identity' });
    }
  });

  test('rejects non-JSON, malformed success, and a closed business service explicitly', async () => {
    fixture = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: (request) => {
        if (new URL(request.url).pathname === '/api/non-json') {
          return new Response('{"success":true}', {
            headers: { 'content-type': 'application/jsonp', 'x-request-id': request.headers.get('x-request-id') ?? '' },
          });
        }
        return Response.json(
          { success: true, data: { unread: 'one' } },
          { headers: { 'x-request-id': request.headers.get('x-request-id') ?? '' } },
        );
      },
    });
    const port = fixture.port;
    const client = createBusinessApiClient({
      baseUrl: new URL(`http://127.0.0.1:${port}`),
      localApiToken: 'business-token',
    });

    for (const path of ['/api/non-json', '/api/malformed']) {
      const error = await client
        .request({ method: 'GET', path, requestId: 'request-3', successSchema: readingCountsResponseSchema })
        .catch((reason: unknown) => reason);
      expect(error).toMatchObject({ code: 'BUSINESS_API_INVALID_RESPONSE', requestId: 'request-3' });
      expect(String(error)).not.toContain('{"success":true}');
    }

    await fixture.stop(true);
    fixture = undefined;
    const unavailable = await client
      .request({
        method: 'GET',
        path: '/api/reading/counts',
        requestId: 'request-4',
        successSchema: readingCountsResponseSchema,
      })
      .catch((reason: unknown) => reason);
    expect(unavailable).toMatchObject({ code: 'BUSINESS_API_UNAVAILABLE', requestId: 'request-4' });
  });
});
