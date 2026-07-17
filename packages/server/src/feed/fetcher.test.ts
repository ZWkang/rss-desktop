import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { PublicAddressResolutionError } from '../net/public-address';
import { fetchFeedDocument, type FeedAddressPolicy } from './fetcher';

const allowFixtureAddress: FeedAddressPolicy = {
  assertAllowed: async () => {},
};

let server: Bun.Server<undefined>;
let baseUrl: string;
let requestCount: number;
let requests: Array<{ path: string; ifNoneMatch: string | null; ifModifiedSince: string | null }>;

beforeEach(() => {
  requestCount = 0;
  requests = [];
  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: async (request) => {
      requestCount += 1;
      const url = new URL(request.url);
      requests.push({
        path: url.pathname,
        ifNoneMatch: request.headers.get('if-none-match'),
        ifModifiedSince: request.headers.get('if-modified-since'),
      });
      switch (url.pathname) {
        case '/feed':
          return new Response(
            '<rss version="2.0"><channel><title>Fixture</title><description>Fixture</description></channel></rss>',
            {
              headers: {
                'content-type': 'application/rss+xml',
                etag: '"feed-v1"',
                'last-modified': 'Wed, 16 Jul 2025 00:00:00 GMT',
              },
            },
          );
        case '/conditional':
          if (request.headers.has('if-none-match') || request.headers.has('if-modified-since')) {
            return new Response(null, { status: 304, headers: { etag: '"feed-v2"' } });
          }
          return new Response('<rss version="2.0"><channel><title>Conditional</title></channel></rss>', {
            headers: {
              'content-type': 'application/rss+xml',
              etag: '"feed-v1"',
              'last-modified': 'Wed, 16 Jul 2025 00:00:00 GMT',
            },
          });
        case '/unconditional-304':
          return new Response(null, { status: 304 });
        case '/redirect-conditional':
          return Response.redirect(new URL('/redirect-target', url).toString(), 302);
        case '/redirect-target':
          return new Response('<rss version="2.0"><channel><title>Redirected</title></channel></rss>', {
            headers: { 'content-type': 'application/rss+xml', etag: '"target-v1"' },
          });
        case '/redirect':
          return Response.redirect(new URL('/feed', url).toString(), 302);
        case '/redirect-credentials': {
          const target = new URL('/feed', url);
          target.username = 'reader';
          target.password = 'private-token-value';
          return new Response(null, { status: 302, headers: { location: target.toString() } });
        }
        case '/redirect-file':
          return new Response(null, { status: 302, headers: { location: 'file:///tmp/feed.xml' } });
        case '/status':
          return new Response('unavailable', { status: 503 });
        case '/slow':
          await Bun.sleep(100);
          return new Response('late');
        case '/slow-body': {
          let closeTimer: ReturnType<typeof setTimeout>;
          return new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(new TextEncoder().encode('partial'));
                closeTimer = setTimeout(() => controller.close(), 100);
              },
              cancel() {
                clearTimeout(closeTimer);
              },
            }),
          );
        }
        case '/large':
          return new Response('x'.repeat(256));
        default:
          return new Response('not found', { status: 404 });
      }
    },
  });
  baseUrl = `http://${server.hostname}:${server.port}`;
});

afterEach(async () => {
  await server.stop(true);
});

describe('fetchFeedDocument', () => {
  test('reads a bounded response and revalidates each redirect target', async () => {
    const visited: string[] = [];
    const policy: FeedAddressPolicy = {
      assertAllowed: async (url) => {
        visited.push(url.pathname);
      },
    };

    const result = await fetchFeedDocument(`${baseUrl}/redirect`, {
      addressPolicy: policy,
      timeoutMs: 1_000,
      maxRedirects: 2,
      maxResponseBytes: 1_024,
    });

    expect(visited).toEqual(['/redirect', '/feed']);
    expect(result.kind).toBe('document');
    expect(result.finalUrl).toBe(`${baseUrl}/feed`);
    if (result.kind !== 'document') throw new Error('Expected a document response');
    expect(result.httpStatus).toBe(200);
    expect(result.validators).toEqual({
      etag: '"feed-v1"',
      lastModified: 'Wed, 16 Jul 2025 00:00:00 GMT',
    });
    expect(result.contentType).toBe('application/rss+xml');
    expect(result.body).toContain('<rss');
  });

  test('sends validators only to the direct URL and returns a bodyless 304 result', async () => {
    const validators = { etag: '"feed-v1"', lastModified: 'Wed, 16 Jul 2025 00:00:00 GMT' };
    const result = await fetchFeedDocument(`${baseUrl}/conditional`, {
      addressPolicy: allowFixtureAddress,
      validators,
    });

    expect(requests).toEqual([
      {
        path: '/conditional',
        ifNoneMatch: validators.etag,
        ifModifiedSince: validators.lastModified,
      },
    ]);
    expect(result).toEqual({
      kind: 'not-modified',
      finalUrl: `${baseUrl}/conditional`,
      httpStatus: 304,
      validators: { etag: '"feed-v2"', lastModified: validators.lastModified },
    });
    expect('body' in result).toBe(false);
  });

  test('does not send validators to a redirect target and replaces them after a full response', async () => {
    const result = await fetchFeedDocument(`${baseUrl}/redirect-conditional`, {
      addressPolicy: allowFixtureAddress,
      validators: { etag: '"source-v1"', lastModified: 'Tue, 15 Jul 2025 00:00:00 GMT' },
    });

    expect(requests).toEqual([
      {
        path: '/redirect-conditional',
        ifNoneMatch: '"source-v1"',
        ifModifiedSince: 'Tue, 15 Jul 2025 00:00:00 GMT',
      },
      { path: '/redirect-target', ifNoneMatch: null, ifModifiedSince: null },
    ]);
    expect(result).toMatchObject({
      kind: 'document',
      finalUrl: `${baseUrl}/redirect-target`,
      httpStatus: 200,
      validators: { etag: '"target-v1"', lastModified: null },
    });
  });

  test('rejects an unconditional 304 as an explicit HTTP error', async () => {
    await expect(
      fetchFeedDocument(`${baseUrl}/unconditional-304`, { addressPolicy: allowFixtureAddress }),
    ).rejects.toMatchObject({ code: 'FEED_HTTP_ERROR', status: 304 });
    expect(requests[0]).toEqual({ path: '/unconditional-304', ifNoneMatch: null, ifModifiedSince: null });
  });

  test('blocks loopback by default before opening a connection', async () => {
    await expect(fetchFeedDocument(`${baseUrl}/feed`)).rejects.toMatchObject({ code: 'FEED_URL_BLOCKED' });
    expect(requestCount).toBe(0);
  });

  test('rejects embedded URL credentials before opening a connection', async () => {
    const url = new URL(`${baseUrl}/feed`);
    url.username = 'reader';
    url.password = 'secret';

    await expect(fetchFeedDocument(url.toString(), { addressPolicy: allowFixtureAddress })).rejects.toMatchObject({
      code: 'FEED_URL_BLOCKED',
    });
    expect(requestCount).toBe(0);
  });

  test('does not expose URL query parameters in address-policy errors', async () => {
    const secret = 'private-token-value';
    const error = await fetchFeedDocument(`${baseUrl}/feed?token=${secret}`, {
      addressPolicy: {
        assertAllowed: async () => {
          throw new Error('blocked by test policy');
        },
      },
    }).catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({ code: 'FEED_URL_BLOCKED' });
    expect((error as Error).message).toContain(`${baseUrl}/feed`);
    expect((error as Error).message).not.toContain(secret);
  });

  test('maps DNS resolution failures to fetch failures without exposing URL query parameters', async () => {
    const secret = 'private-token-value';
    const error = await fetchFeedDocument(`${baseUrl}/feed?token=${secret}`, {
      addressPolicy: {
        assertAllowed: async () => {
          throw new PublicAddressResolutionError('fixture DNS failure');
        },
      },
    }).catch((reason: unknown) => reason);

    expect(error).toMatchObject({ code: 'FEED_FETCH_FAILED' });
    expect((error as Error).message).toContain(`${baseUrl}/feed`);
    expect((error as Error).message).not.toContain(secret);
    expect(requestCount).toBe(0);
  });

  test('classifies a blocked redirect separately from a blocked initial URL', async () => {
    const policy: FeedAddressPolicy = {
      assertAllowed: async (url) => {
        if (url.pathname === '/feed') {
          throw new Error('redirect target denied by test policy');
        }
      },
    };

    await expect(fetchFeedDocument(`${baseUrl}/redirect`, { addressPolicy: policy })).rejects.toMatchObject({
      code: 'FEED_REDIRECT_BLOCKED',
    });
    expect(requestCount).toBe(1);

    requestCount = 0;
    await expect(
      fetchFeedDocument(`${baseUrl}/redirect-file`, { addressPolicy: allowFixtureAddress }),
    ).rejects.toMatchObject({ code: 'FEED_REDIRECT_BLOCKED' });
    expect(requestCount).toBe(1);
  });

  test('rejects redirect credentials before requesting the redirect target', async () => {
    const error = await fetchFeedDocument(`${baseUrl}/redirect-credentials`, {
      addressPolicy: allowFixtureAddress,
    }).catch((reason: unknown) => reason);

    expect(error).toMatchObject({ code: 'FEED_REDIRECT_BLOCKED' });
    expect((error as Error).message).not.toContain('reader');
    expect((error as Error).message).not.toContain('private-token-value');
    expect(requestCount).toBe(1);
  });

  test('maps redirect DNS resolution failures to fetch failures', async () => {
    const policy: FeedAddressPolicy = {
      assertAllowed: async (url) => {
        if (url.pathname === '/feed') {
          throw new PublicAddressResolutionError('fixture redirect DNS failure');
        }
      },
    };

    await expect(fetchFeedDocument(`${baseUrl}/redirect`, { addressPolicy: policy })).rejects.toMatchObject({
      code: 'FEED_FETCH_FAILED',
    });
    expect(requestCount).toBe(1);
  });

  test('exposes upstream status, timeout, and response size failures', async () => {
    await expect(fetchFeedDocument(`${baseUrl}/status`, { addressPolicy: allowFixtureAddress })).rejects.toMatchObject({
      code: 'FEED_HTTP_ERROR',
      status: 503,
    });
    await expect(
      fetchFeedDocument(`${baseUrl}/slow`, { addressPolicy: allowFixtureAddress, timeoutMs: 10 }),
    ).rejects.toMatchObject({ code: 'FEED_FETCH_FAILED' });
    await expect(
      fetchFeedDocument(`${baseUrl}/slow-body`, { addressPolicy: allowFixtureAddress, timeoutMs: 10 }),
    ).rejects.toMatchObject({ code: 'FEED_FETCH_FAILED' });
    await expect(
      fetchFeedDocument(`${baseUrl}/large`, { addressPolicy: allowFixtureAddress, maxResponseBytes: 64 }),
    ).rejects.toEqual(expect.objectContaining({ code: 'FEED_FETCH_FAILED' }));
  });
});
