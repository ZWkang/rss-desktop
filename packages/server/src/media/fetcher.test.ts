import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { PublicAddressResolutionError } from '../net/public-address';
import { fetchMediaResource, type MediaAddressPolicy } from './fetcher';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const allowFixtureAddress: MediaAddressPolicy = { assertAllowed: async () => {} };

let server: Bun.Server<undefined>;
let baseUrl: string;
let requestHeaders: Headers;
let requestedPaths: string[];

beforeEach(() => {
  requestHeaders = new Headers();
  requestedPaths = [];
  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: async (request) => {
      requestHeaders = request.headers;
      const url = new URL(request.url);
      requestedPaths.push(url.pathname);
      switch (url.pathname) {
        case '/image':
          return new Response(PNG, { headers: { 'content-type': 'image/png' } });
        case '/redirect':
          return Response.redirect(new URL('/image', url).toString(), 302);
        case '/redirect-credentials': {
          const target = new URL('/image', url);
          target.username = 'reader';
          target.password = 'private-token-value';
          return new Response(null, { status: 302, headers: { location: target.toString() } });
        }
        case '/svg':
          return new Response('<svg></svg>', { headers: { 'content-type': 'image/svg+xml' } });
        case '/mismatch':
          return new Response('<html></html>', { headers: { 'content-type': 'image/png' } });
        case '/large':
          return new Response(new Uint8Array(128), { headers: { 'content-type': 'image/png' } });
        case '/slow':
          await Bun.sleep(100);
          return new Response(PNG, { headers: { 'content-type': 'image/png' } });
        default:
          return new Response('missing', { status: 404 });
      }
    },
  });
  baseUrl = `http://${server.hostname}:${server.port}`;
});

afterEach(async () => {
  await server.stop(true);
});

describe('fetchMediaResource', () => {
  test('loads a bounded raster image, strips browser credentials, and revalidates redirects', async () => {
    const visited: string[] = [];
    const resource = await fetchMediaResource(`${baseUrl}/redirect`, {
      addressPolicy: { assertAllowed: async (url) => void visited.push(url.pathname) },
      timeoutMs: 1_000,
      maxResponseBytes: 1024,
    });

    expect(visited).toEqual(['/redirect', '/image']);
    expect(resource).toEqual({ body: PNG, contentType: 'image/png', finalUrl: `${baseUrl}/image` });
    expect(requestHeaders.get('cookie')).toBeNull();
    expect(requestHeaders.get('referer')).toBeNull();
    expect(requestHeaders.get('authorization')).toBeNull();
  });

  test('rejects active or mismatched content, oversized bodies, timeouts, and credentials', async () => {
    await expect(fetchMediaResource(`${baseUrl}/svg`, { addressPolicy: allowFixtureAddress })).rejects.toMatchObject({
      code: 'MEDIA_TYPE_BLOCKED',
    });
    await expect(
      fetchMediaResource(`${baseUrl}/mismatch`, { addressPolicy: allowFixtureAddress }),
    ).rejects.toMatchObject({ code: 'MEDIA_TYPE_BLOCKED' });
    await expect(
      fetchMediaResource(`${baseUrl}/large`, { addressPolicy: allowFixtureAddress, maxResponseBytes: 64 }),
    ).rejects.toMatchObject({ code: 'MEDIA_TOO_LARGE' });
    await expect(
      fetchMediaResource(`${baseUrl}/slow`, { addressPolicy: allowFixtureAddress, timeoutMs: 10 }),
    ).rejects.toMatchObject({ code: 'MEDIA_FETCH_FAILED' });
    const credentialUrl = new URL(`${baseUrl}/image`);
    credentialUrl.username = 'reader';
    credentialUrl.password = 'secret';
    await expect(
      fetchMediaResource(credentialUrl.toString(), { addressPolicy: allowFixtureAddress }),
    ).rejects.toMatchObject({ code: 'MEDIA_URL_BLOCKED' });
  });

  test('rejects redirect credentials before requesting the redirect target', async () => {
    const error = await fetchMediaResource(`${baseUrl}/redirect-credentials`, {
      addressPolicy: allowFixtureAddress,
    }).catch((reason: unknown) => reason);

    expect(error).toMatchObject({ code: 'MEDIA_REDIRECT_BLOCKED' });
    expect((error as Error).message).not.toContain('reader');
    expect((error as Error).message).not.toContain('private-token-value');
    expect(requestedPaths).toEqual(['/redirect-credentials']);
  });

  test('distinguishes DNS resolution failures from blocked initial and redirect addresses', async () => {
    const secret = 'private-token-value';
    const resolutionError = await fetchMediaResource(`${baseUrl}/image?token=${secret}`, {
      addressPolicy: {
        assertAllowed: async () => {
          throw new PublicAddressResolutionError('fixture DNS failure');
        },
      },
    }).catch((reason: unknown) => reason);

    expect(resolutionError).toMatchObject({ code: 'MEDIA_FETCH_FAILED' });
    expect((resolutionError as Error).message).toContain(`${baseUrl}/image`);
    expect((resolutionError as Error).message).not.toContain(secret);
    expect(requestedPaths).toEqual([]);

    const blockedInitialError = await fetchMediaResource(`${baseUrl}/image`, {
      addressPolicy: {
        assertAllowed: async () => {
          throw new Error('blocked by fixture policy');
        },
      },
    }).catch((reason: unknown) => reason);
    expect(blockedInitialError).toMatchObject({ code: 'MEDIA_URL_BLOCKED' });
    expect(requestedPaths).toEqual([]);

    const redirectResolutionPolicy: MediaAddressPolicy = {
      assertAllowed: async (url) => {
        if (url.pathname === '/image') {
          throw new PublicAddressResolutionError('fixture redirect DNS failure');
        }
      },
    };
    await expect(
      fetchMediaResource(`${baseUrl}/redirect`, { addressPolicy: redirectResolutionPolicy }),
    ).rejects.toMatchObject({ code: 'MEDIA_FETCH_FAILED' });
    expect(requestedPaths).toEqual(['/redirect']);

    requestedPaths = [];
    const blockedRedirectPolicy: MediaAddressPolicy = {
      assertAllowed: async (url) => {
        if (url.pathname === '/image') {
          throw new Error('blocked redirect address');
        }
      },
    };
    await expect(
      fetchMediaResource(`${baseUrl}/redirect`, { addressPolicy: blockedRedirectPolicy }),
    ).rejects.toMatchObject({ code: 'MEDIA_REDIRECT_BLOCKED' });
    expect(requestedPaths).toEqual(['/redirect']);
  });
});
