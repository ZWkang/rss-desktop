import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import type { FeedAddressPolicy } from './fetcher';
import { createFeedDiscoveryService } from './discovery-service';

describe('createFeedDiscoveryService', () => {
  let server: Bun.Server<undefined>;
  let requestedPaths: string[];
  let baseUrl: string;

  beforeEach(() => {
    requestedPaths = [];
    server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: async (request) => {
        const url = new URL(request.url);
        requestedPaths.push(url.pathname);
        switch (url.pathname) {
          case '/redirect':
            return new Response(null, { status: 302, headers: { location: '/nested/page' } });
          case '/nested/page':
            return new Response(
              '<html><head><link rel="alternate" type="application/rss+xml" href="feed.xml" title="Fixture Feed"></head></html>',
              { headers: { 'content-type': 'text/html' } },
            );
          case '/redirect-loop':
            return new Response(null, { status: 302, headers: { location: '/redirect-loop' } });
          case '/blocked-page':
            return new Response(
              '<html><head><link rel="alternate" type="application/rss+xml" href="http://blocked.example/feed.xml"></head></html>',
              { headers: { 'content-type': 'text/html' } },
            );
          case '/no-candidates':
            return new Response('<html><head><title>No feeds here</title></head></html>', {
              headers: { 'content-type': 'text/html' },
            });
          case '/direct':
            return new Response(
              '<rss version="2.0"><channel><title>Direct Fixture</title><description>Fixture</description></channel></rss>',
              { headers: { 'content-type': 'application/rss+xml' } },
            );
          case '/plain':
            return new Response('not a feed', { headers: { 'content-type': 'text/plain' } });
          case '/slow':
            await Bun.sleep(50);
            return new Response('<html></html>', { headers: { 'content-type': 'text/html' } });
          case '/large':
            return new Response(`<html>${'x'.repeat(256)}</html>`, { headers: { 'content-type': 'text/html' } });
          case '/default-large':
            return new Response('x'.repeat(2 * 1024 * 1024 + 1), {
              headers: { 'content-type': 'text/html' },
            });
          default:
            return new Response('not found', { status: 404 });
        }
      },
    });
    baseUrl = server.url.toString();
  });

  afterEach(async () => {
    await server.stop(true);
  });

  test('revalidates every redirect and candidate without fetching the candidate body', async () => {
    const validatedUrls: string[] = [];
    const addressPolicy: FeedAddressPolicy = {
      assertAllowed: async (url) => {
        validatedUrls.push(url.toString());
      },
    };
    const service = createFeedDiscoveryService({ addressPolicy });

    await expect(service.discover({ url: new URL('/redirect', baseUrl).toString() })).resolves.toEqual({
      candidates: [
        {
          url: new URL('/nested/feed.xml', baseUrl).toString(),
          title: 'Fixture Feed',
          format: 'rss',
        },
      ],
    });
    expect(requestedPaths).toEqual(['/redirect', '/nested/page']);
    expect(validatedUrls.map((value) => new URL(value).pathname)).toEqual([
      '/redirect',
      '/nested/page',
      '/nested/feed.xml',
    ]);
  });

  test('returns a direct Feed as one candidate and validates its final URL again', async () => {
    const validatedUrls: string[] = [];
    const service = createFeedDiscoveryService({
      addressPolicy: {
        assertAllowed: async (url) => {
          validatedUrls.push(url.toString());
        },
      },
    });

    await expect(service.discover({ url: new URL('/direct', baseUrl).toString() })).resolves.toEqual({
      candidates: [
        {
          url: new URL('/direct', baseUrl).toString(),
          title: 'Direct Fixture',
          format: 'rss',
        },
      ],
    });
    expect(requestedPaths).toEqual(['/direct']);
    expect(validatedUrls).toHaveLength(2);
  });

  test('does not guess common paths when HTML declares no candidates', async () => {
    const service = createFeedDiscoveryService({ addressPolicy: allowFixtureAddress });

    await expect(service.discover({ url: new URL('/no-candidates', baseUrl).toString() })).rejects.toMatchObject({
      code: 'FEED_DISCOVERY_NO_CANDIDATES',
    });
    expect(requestedPaths).toEqual(['/no-candidates']);
  });

  test('rejects a candidate that fails the reused address policy without requesting it', async () => {
    const service = createFeedDiscoveryService({
      addressPolicy: {
        assertAllowed: async (url) => {
          if (url.hostname === 'blocked.example') throw new Error('blocked fixture candidate');
        },
      },
    });

    await expect(service.discover({ url: new URL('/blocked-page', baseUrl).toString() })).rejects.toMatchObject({
      code: 'FEED_DISCOVERY_INVALID_CANDIDATE',
      message: 'A discovered Feed candidate is invalid or blocked',
    });
    expect(requestedPaths).toEqual(['/blocked-page']);
  });

  test('keeps unsupported documents and input address failures explicit', async () => {
    const service = createFeedDiscoveryService({ addressPolicy: allowFixtureAddress });
    await expect(service.discover({ url: new URL('/plain', baseUrl).toString() })).rejects.toMatchObject({
      code: 'FEED_DISCOVERY_UNSUPPORTED_DOCUMENT',
    });

    const blockedService = createFeedDiscoveryService({
      addressPolicy: { assertAllowed: async () => Promise.reject(new Error('blocked input')) },
    });
    await expect(blockedService.discover({ url: new URL('/direct', baseUrl).toString() })).rejects.toMatchObject({
      code: 'FEED_URL_BLOCKED',
    });
  });

  test('reuses the existing fetch timeout and response body limit', async () => {
    const timeoutService = createFeedDiscoveryService({
      addressPolicy: allowFixtureAddress,
      fetchOptions: { timeoutMs: 5 },
    });
    await expect(timeoutService.discover({ url: new URL('/slow', baseUrl).toString() })).rejects.toMatchObject({
      code: 'FEED_FETCH_FAILED',
    });

    const boundedService = createFeedDiscoveryService({
      addressPolicy: allowFixtureAddress,
      fetchOptions: { maxResponseBytes: 32 },
    });
    await expect(boundedService.discover({ url: new URL('/large', baseUrl).toString() })).rejects.toMatchObject({
      code: 'FEED_FETCH_FAILED',
    });

    const defaultBoundedService = createFeedDiscoveryService({ addressPolicy: allowFixtureAddress });
    await expect(
      defaultBoundedService.discover({ url: new URL('/default-large', baseUrl).toString() }),
    ).rejects.toMatchObject({ code: 'FEED_FETCH_FAILED' });
  });

  test('rejects credentials before requesting and preserves the shared five-redirect limit', async () => {
    const service = createFeedDiscoveryService({ addressPolicy: allowFixtureAddress });
    const credentialedUrl = new URL('/direct', baseUrl);
    credentialedUrl.username = 'reader';
    credentialedUrl.password = 'secret';

    await expect(service.discover({ url: credentialedUrl.toString() })).rejects.toMatchObject({
      code: 'FEED_URL_BLOCKED',
    });
    expect(requestedPaths).toEqual([]);

    await expect(service.discover({ url: new URL('/redirect-loop', baseUrl).toString() })).rejects.toMatchObject({
      code: 'FEED_FETCH_FAILED',
    });
    expect(requestedPaths).toEqual(Array.from({ length: 6 }, () => '/redirect-loop'));
  });
});

const allowFixtureAddress: FeedAddressPolicy = { assertAllowed: async () => {} };
