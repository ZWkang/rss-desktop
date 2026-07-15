import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

import type { FeedErrorCode } from '@agent-collab/contracts';

export type FeedAddressPolicy = {
  assertAllowed: (url: URL) => Promise<void>;
};

export type FetchFeedDocumentOptions = {
  addressPolicy?: FeedAddressPolicy;
  timeoutMs?: number;
  maxRedirects?: number;
  maxResponseBytes?: number;
};

export type FetchedFeedDocument = {
  finalUrl: string;
  body: string;
  contentType: string | null;
};

export class FeedFetchError extends Error {
  constructor(
    readonly code: Extract<
      FeedErrorCode,
      'FEED_URL_BLOCKED' | 'FEED_REDIRECT_BLOCKED' | 'FEED_FETCH_FAILED' | 'FEED_HTTP_ERROR'
    >,
    message: string,
    readonly status: number | null = null,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'FeedFetchError';
  }
}

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_REDIRECTS = 5;
const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export const defaultFeedAddressPolicy: FeedAddressPolicy = {
  assertAllowed: async (url) => {
    assertHttpProtocol(url);
    const hostname = stripIpv6Brackets(url.hostname).toLowerCase();
    if (hostname === 'localhost' || hostname.endsWith('.localhost')) {
      throw new Error(`Local hostname is blocked: ${hostname}`);
    }

    let addresses: string[];
    if (isIP(hostname) !== 0) {
      addresses = [hostname];
    } else {
      try {
        addresses = (await lookup(hostname, { all: true, verbatim: true })).map((result) => result.address);
      } catch (error) {
        throw new FeedFetchError('FEED_FETCH_FAILED', `Failed to resolve feed hostname: ${hostname}`, null, {
          cause: error,
        });
      }
    }
    if (addresses.length === 0) {
      throw new FeedFetchError('FEED_FETCH_FAILED', `Feed hostname resolved to no addresses: ${hostname}`);
    }
    for (const address of addresses) {
      if (!isPublicAddress(address)) {
        throw new Error(`Feed hostname resolves to a blocked address: ${address}`);
      }
    }
  },
};

export function normalizeFeedUrl(input: string): string {
  let url: URL;
  try {
    url = new URL(input);
  } catch (error) {
    throw new FeedFetchError('FEED_URL_BLOCKED', 'Invalid feed URL', null, { cause: error });
  }
  assertHttpProtocol(url);
  if (url.username.length > 0 || url.password.length > 0) {
    throw new FeedFetchError('FEED_URL_BLOCKED', 'Feed URLs with embedded credentials are not supported');
  }
  url.hash = '';
  url.searchParams.sort();
  return url.toString();
}

export async function fetchFeedDocument(
  input: string,
  options: FetchFeedDocumentOptions = {},
): Promise<FetchedFeedDocument> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const maxResponseBytes = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  assertPositiveInteger(timeoutMs, 'timeoutMs');
  assertNonnegativeInteger(maxRedirects, 'maxRedirects');
  assertPositiveInteger(maxResponseBytes, 'maxResponseBytes');

  const addressPolicy = options.addressPolicy ?? defaultFeedAddressPolicy;
  let currentUrl = new URL(normalizeFeedUrl(input));

  for (let redirectCount = 0; ; redirectCount += 1) {
    await assertAddressAllowed(addressPolicy, currentUrl, redirectCount > 0);

    let response: Response;
    try {
      response = await fetch(currentUrl, {
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          accept:
            'application/atom+xml, application/rss+xml, application/feed+json, application/json, application/xml, text/xml;q=0.9, */*;q=0.1',
          'user-agent': 'Agent-Collab/0.1 Feed Fetcher',
        },
      });
    } catch (error) {
      throw new FeedFetchError(
        'FEED_FETCH_FAILED',
        `Failed to fetch feed ${safeUrlLabel(currentUrl)}: ${errorMessage(error)}`,
        null,
        { cause: error },
      );
    }

    if (REDIRECT_STATUSES.has(response.status)) {
      if (redirectCount >= maxRedirects) {
        await response.body?.cancel();
        throw new FeedFetchError('FEED_FETCH_FAILED', `Feed exceeded ${maxRedirects} redirects`);
      }
      const location = response.headers.get('location');
      await response.body?.cancel();
      if (location === null) {
        throw new FeedFetchError(
          'FEED_HTTP_ERROR',
          `Feed redirect ${response.status} did not include Location`,
          response.status,
        );
      }
      currentUrl = new URL(location, currentUrl);
      continue;
    }

    if (!response.ok) {
      await response.body?.cancel();
      throw new FeedFetchError('FEED_HTTP_ERROR', `Feed upstream returned HTTP ${response.status}`, response.status);
    }

    let body: string;
    try {
      body = await readBoundedBody(response, maxResponseBytes);
    } catch (error) {
      if (error instanceof FeedFetchError) {
        throw error;
      }
      throw new FeedFetchError(
        'FEED_FETCH_FAILED',
        `Failed while reading feed response ${safeUrlLabel(currentUrl)}: ${errorMessage(error)}`,
        null,
        { cause: error },
      );
    }
    return {
      finalUrl: currentUrl.toString(),
      body,
      contentType: response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() ?? null,
    };
  }
}

async function assertAddressAllowed(policy: FeedAddressPolicy, url: URL, isRedirect: boolean): Promise<void> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new FeedFetchError(
      isRedirect ? 'FEED_REDIRECT_BLOCKED' : 'FEED_URL_BLOCKED',
      `Unsupported feed URL protocol: ${url.protocol}`,
    );
  }
  try {
    await policy.assertAllowed(url);
  } catch (error) {
    if (error instanceof FeedFetchError) {
      throw error;
    }
    throw new FeedFetchError(
      isRedirect ? 'FEED_REDIRECT_BLOCKED' : 'FEED_URL_BLOCKED',
      `${isRedirect ? 'Redirect' : 'Feed'} URL is blocked: ${safeUrlLabel(url)}`,
      null,
      { cause: error },
    );
  }
}

async function readBoundedBody(response: Response, maxResponseBytes: number): Promise<string> {
  const declaredLength = response.headers.get('content-length');
  if (declaredLength !== null && Number(declaredLength) > maxResponseBytes) {
    await response.body?.cancel();
    throw new FeedFetchError('FEED_FETCH_FAILED', `Feed response exceeds ${maxResponseBytes} bytes`);
  }
  if (response.body === null) {
    return '';
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let receivedBytes = 0;
  let body = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      body += decoder.decode();
      return body;
    }
    receivedBytes += value.byteLength;
    if (receivedBytes > maxResponseBytes) {
      await reader.cancel();
      throw new FeedFetchError('FEED_FETCH_FAILED', `Feed response exceeds ${maxResponseBytes} bytes`);
    }
    body += decoder.decode(value, { stream: true });
  }
}

function assertHttpProtocol(url: URL): void {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new FeedFetchError('FEED_URL_BLOCKED', `Unsupported feed URL protocol: ${url.protocol}`);
  }
}

function stripIpv6Brackets(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
}

function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    const octets = address.split('.').map(Number);
    const [first = -1, second = -1, third = -1] = octets;
    return !(
      first === 0 ||
      first === 10 ||
      first === 127 ||
      (first === 100 && second >= 64 && second <= 127) ||
      (first === 169 && second === 254) ||
      (first === 172 && second >= 16 && second <= 31) ||
      (first === 192 && second === 0 && third === 0) ||
      (first === 192 && second === 0 && third === 2) ||
      (first === 192 && second === 168) ||
      (first === 198 && (second === 18 || second === 19 || (second === 51 && third === 100))) ||
      (first === 203 && second === 0 && third === 113) ||
      first >= 224
    );
  }
  if (family === 6) {
    const normalized = address.toLowerCase();
    return !(
      normalized === '::' ||
      normalized === '::1' ||
      normalized.startsWith('::ffff:') ||
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      /^fe[89ab]/.test(normalized) ||
      normalized.startsWith('ff') ||
      normalized.startsWith('2001:db8:')
    );
  }
  return false;
}

function assertPositiveInteger(value: number, name: string): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
}

function assertNonnegativeInteger(value: number, name: string): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${name} must be a nonnegative integer`);
  }
}

function safeUrlLabel(url: URL): string {
  return `${url.origin}${url.pathname}`;
}

function errorMessage(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }

  const code = 'code' in error && typeof error.code === 'string' ? ` [${error.code}]` : '';
  const cause = error.cause === undefined ? '' : `; caused by ${errorMessage(error.cause)}`;
  return `${error.message}${code}${cause}`;
}
