import { afterEach, describe, expect, test } from 'bun:test';
import { healthResponseSchema, readingCountsResponseSchema } from '@agent-collab/contracts';

import {
  BusinessApiError,
  createBusinessApiClient,
  parseBusinessApiBaseUrl,
} from '../src/command-core/business-api-client';

let fixture: Bun.Server<undefined> | undefined;

afterEach(async () => {
  if (fixture !== undefined) {
    await fixture.stop(true);
    fixture = undefined;
  }
});

describe('business API origin', () => {
  test('accepts only an explicit loopback HTTP origin', () => {
    expect(parseBusinessApiBaseUrl(new URL('http://127.0.0.1:43123'))).toEqual(new URL('http://127.0.0.1:43123/'));

    for (const value of [
      'https://127.0.0.1:43123',
      'http://localhost:43123',
      'http://192.168.1.2:43123',
      'http://127.0.0.1:43123/api',
      'http://127.0.0.1:43123/?token=hidden',
      'http://user:password@127.0.0.1:43123',
      'http://127.0.0.1',
    ]) {
      expect(() => parseBusinessApiBaseUrl(new URL(value))).toThrow('Business API base URL is invalid');
    }
  });
});

describe('authenticated business API client', () => {
  test('injects the bearer token, propagates request id, and accepts JSON MIME contracts', async () => {
    const observed: Array<{ authorization: string | null; requestId: string | null }> = [];
    fixture = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: (request) => {
        observed.push({
          authorization: request.headers.get('authorization'),
          requestId: request.headers.get('x-request-id'),
        });
        return new Response(
          JSON.stringify({
            success: true,
            data: { inbox: 1, unread: 1, favorite: 0, later: 0, archive: 0 },
          }),
          {
            headers: {
              'content-type': 'application/vnd.agent-collab+json; charset=utf-8',
              'x-request-id': request.headers.get('x-request-id') ?? '',
            },
          },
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
      requestId: 'cli-request-1',
      successSchema: readingCountsResponseSchema,
    });

    expect(result.data.unread).toBe(1);
    expect(observed).toEqual([{ authorization: 'Bearer business-token', requestId: 'cli-request-1' }]);
  });

  test('rejects an empty token without exposing its value', () => {
    for (const localApiToken of ['', '   ']) {
      expect(() => createBusinessApiClient({ baseUrl: new URL('http://127.0.0.1:43123'), localApiToken })).toThrow(
        'Business API client requires a local API token',
      );
    }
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
          { headers: { 'x-request-id': request.headers.get('x-request-id') ?? '' } },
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

  test('rejects JSONP, malformed success, invalid requests, and a closed service explicitly', async () => {
    fixture = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: (request) => {
        if (new URL(request.url).pathname === '/api/jsonp') {
          return new Response('callback({"success":true})', {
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

    for (const path of ['/api/jsonp', '/api/malformed']) {
      const error = await client
        .request({ method: 'GET', path, requestId: 'request-3', successSchema: readingCountsResponseSchema })
        .catch((reason: unknown) => reason);
      expect(error).toMatchObject({ code: 'BUSINESS_API_INVALID_RESPONSE', requestId: 'request-3' });
      expect(String(error)).not.toContain('callback');
    }

    for (const request of [
      { method: 'GET' as const, path: '/health', requestId: 'request-5' },
      { method: 'GET' as const, path: '/api/health', requestId: '   ' },
    ]) {
      const error = await client
        .request({ ...request, successSchema: healthResponseSchema })
        .catch((reason: unknown) => reason);
      expect(error).toMatchObject({ code: 'INTERNAL_ERROR', requestId: 'internal-request' });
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
