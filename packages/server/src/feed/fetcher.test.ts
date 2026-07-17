import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { PublicAddressResolutionError } from '../net/public-address';
import { fetchFeedDocument, type FeedAddressPolicy } from './fetcher';

const allowFixtureAddress: FeedAddressPolicy = {
  assertAllowed: async () => {},
};

let server: Bun.Server<undefined>;
let baseUrl: string;
let requestCount: number;

beforeEach(() => {
  requestCount = 0;
  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: async (request) => {
      requestCount += 1;
      const url = new URL(request.url);
      switch (url.pathname) {
        case '/feed':
          return new Response(
            '<rss version="2.0"><channel><title>Fixture</title><description>Fixture</description></channel></rss>',
            {
              headers: { 'content-type': 'application/rss+xml' },
            },
          );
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
    expect(result.finalUrl).toBe(`${baseUrl}/feed`);
    expect(result.contentType).toBe('application/rss+xml');
    expect(result.body).toContain('<rss');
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
