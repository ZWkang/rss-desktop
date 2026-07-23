import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { PublicAddressResolutionError } from '../net/public-address';
import { fetchContentDocument, type ContentAddressPolicy } from './fetcher';

const allowFixtureAddress: ContentAddressPolicy = { assertAllowed: async () => {} };

let server: Bun.Server<undefined>;
let baseUrl: string;
let requestedPaths: string[];
let requestHeaders: Headers;

beforeEach(() => {
  requestedPaths = [];
  requestHeaders = new Headers();
  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: async (request) => {
      requestHeaders = request.headers;
      const url = new URL(request.url);
      requestedPaths.push(url.pathname);
      switch (url.pathname) {
        case '/article':
          return new Response('<!doctype html><article><p>正文</p></article>', {
            headers: { 'content-type': 'text/html; charset=utf-8' },
          });
        case '/xhtml':
          return new Response('<article xmlns="http://www.w3.org/1999/xhtml"><p>正文</p></article>', {
            headers: { 'content-type': 'application/xhtml+xml' },
          });
        case '/redirect':
          return Response.redirect(new URL('/article', url).toString(), 302);
        case '/redirect-loop':
          return Response.redirect(new URL('/redirect-loop', url).toString(), 302);
        case '/redirect-missing':
          return new Response(null, { status: 302 });
        case '/redirect-credentials': {
          const target = new URL('/article', url);
          target.username = 'reader';
          target.password = 'private-token-value';
          return new Response(null, { status: 302, headers: { location: target.toString() } });
        }
        case '/json':
          return Response.json({ body: 'not html' });
        case '/missing-type':
          return new Response('<article>正文</article>');
        case '/declared-large':
          return new Response(new Uint8Array(999), {
            headers: { 'content-type': 'text/html', 'content-length': '999' },
          });
        case '/stream-large':
          return new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(new Uint8Array(48));
                controller.enqueue(new Uint8Array(48));
                controller.close();
              },
            }),
            { headers: { 'content-type': 'text/html' } },
          );
        case '/slow':
          await Bun.sleep(100);
          return new Response('<article>正文</article>', { headers: { 'content-type': 'text/html' } });
        default:
          return new Response('missing', { status: 404, headers: { 'content-type': 'text/html' } });
      }
    },
  });
  baseUrl = `http://${server.hostname}:${server.port}`;
});

afterEach(async () => {
  await server.stop(true);
});

describe('fetchContentDocument', () => {
  test('fetches HTML bytes with minimal headers and revalidates every redirect', async () => {
    const visited: string[] = [];
    const result = await fetchContentDocument(`${baseUrl}/redirect`, {
      addressPolicy: { assertAllowed: async (url) => void visited.push(url.pathname) },
      timeoutMs: 1_000,
      maxResponseBytes: 1_024,
    });
    expect(visited).toEqual(['/redirect', '/article']);
    expect(new TextDecoder().decode(result.body)).toContain('正文');
    expect(result).toMatchObject({
      contentType: 'text/html; charset=utf-8',
      finalUrl: `${baseUrl}/article`,
      httpStatus: 200,
    });
    expect(requestHeaders.get('accept')).toContain('text/html');
    expect(requestHeaders.get('user-agent')).toContain('Agent-Collab');
    expect(requestHeaders.get('cookie')).toBeNull();
    expect(requestHeaders.get('referer')).toBeNull();
    expect(requestHeaders.get('authorization')).toBeNull();
  });

  test('accepts XHTML and rejects HTTP, missing/unsupported type, redirect, and size failures', async () => {
    await expect(
      fetchContentDocument(`${baseUrl}/xhtml`, { addressPolicy: allowFixtureAddress }),
    ).resolves.toMatchObject({ contentType: 'application/xhtml+xml' });
    await expect(
      fetchContentDocument(`${baseUrl}/missing`, { addressPolicy: allowFixtureAddress }),
    ).rejects.toMatchObject({ code: 'CONTENT_HTTP_ERROR', upstreamHttpStatus: 404 });
    await expect(fetchContentDocument(`${baseUrl}/json`, { addressPolicy: allowFixtureAddress })).rejects.toMatchObject(
      {
        code: 'CONTENT_TYPE_BLOCKED',
      },
    );
    await expect(
      fetchContentDocument(`${baseUrl}/missing-type`, { addressPolicy: allowFixtureAddress }),
    ).rejects.toMatchObject({ code: 'CONTENT_TYPE_BLOCKED' });
    await expect(
      fetchContentDocument(`${baseUrl}/declared-large`, {
        addressPolicy: allowFixtureAddress,
        maxResponseBytes: 64,
      }),
    ).rejects.toMatchObject({ code: 'CONTENT_TOO_LARGE' });
    await expect(
      fetchContentDocument(`${baseUrl}/stream-large`, {
        addressPolicy: allowFixtureAddress,
        maxResponseBytes: 64,
      }),
    ).rejects.toMatchObject({ code: 'CONTENT_TOO_LARGE' });
    await expect(
      fetchContentDocument(`${baseUrl}/redirect-loop`, {
        addressPolicy: allowFixtureAddress,
        maxRedirects: 1,
      }),
    ).rejects.toMatchObject({ code: 'CONTENT_FETCH_FAILED' });
    await expect(
      fetchContentDocument(`${baseUrl}/redirect-missing`, { addressPolicy: allowFixtureAddress }),
    ).rejects.toMatchObject({ code: 'CONTENT_FETCH_FAILED' });
  });

  test('rejects credentials, blocked targets, DNS failures, timeouts, and redacts URL queries', async () => {
    const credentialUrl = new URL(`${baseUrl}/article`);
    credentialUrl.username = 'reader';
    credentialUrl.password = 'secret';
    await expect(
      fetchContentDocument(credentialUrl.toString(), { addressPolicy: allowFixtureAddress }),
    ).rejects.toMatchObject({ code: 'CONTENT_URL_BLOCKED' });
    await expect(
      fetchContentDocument(`${baseUrl}/redirect-credentials`, { addressPolicy: allowFixtureAddress }),
    ).rejects.toMatchObject({ code: 'CONTENT_REDIRECT_BLOCKED' });

    const secret = 'private-token-value';
    const resolutionError = await fetchContentDocument(`${baseUrl}/article?token=${secret}`, {
      addressPolicy: {
        assertAllowed: async () => {
          throw new PublicAddressResolutionError('fixture DNS failure');
        },
      },
    }).catch((reason: unknown) => reason);
    expect(resolutionError).toMatchObject({ code: 'CONTENT_FETCH_FAILED' });
    expect((resolutionError as Error).message).not.toContain(secret);

    await expect(
      fetchContentDocument(`${baseUrl}/article`, {
        addressPolicy: { assertAllowed: async () => Promise.reject(new Error('blocked')) },
      }),
    ).rejects.toMatchObject({ code: 'CONTENT_URL_BLOCKED' });
    await expect(
      fetchContentDocument(`${baseUrl}/redirect`, {
        addressPolicy: {
          assertAllowed: async (url) => {
            if (url.pathname === '/article') throw new Error('blocked redirect');
          },
        },
      }),
    ).rejects.toMatchObject({ code: 'CONTENT_REDIRECT_BLOCKED' });
    await expect(
      fetchContentDocument(`${baseUrl}/slow`, {
        addressPolicy: allowFixtureAddress,
        timeoutMs: 10,
      }),
    ).rejects.toMatchObject({ code: 'CONTENT_FETCH_FAILED' });
  });
});
