import type { FeedErrorCode } from '@agent-collab/contracts';

import {
  defaultPublicAddressPolicy,
  parseHttpUrl,
  PublicAddressResolutionError,
  REDIRECT_STATUSES,
  safeUrlLabel,
  type PublicAddressPolicy,
} from '../net/public-address';
import type { FeedValidators } from './types';

export type { FeedValidators } from './types';

export type FeedAddressPolicy = PublicAddressPolicy;

export type FetchFeedDocumentOptions = {
  addressPolicy?: FeedAddressPolicy;
  timeoutMs?: number;
  maxRedirects?: number;
  maxResponseBytes?: number;
  validators?: FeedValidators;
};

export type FeedFetchResult =
  | {
      kind: 'document';
      finalUrl: string;
      body: string;
      contentType: string | null;
      httpStatus: number;
      validators: FeedValidators;
    }
  | {
      kind: 'not-modified';
      finalUrl: string;
      httpStatus: 304;
      validators: FeedValidators;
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
export const defaultFeedAddressPolicy: FeedAddressPolicy = defaultPublicAddressPolicy;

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
): Promise<FeedFetchResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const maxResponseBytes = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  assertPositiveInteger(timeoutMs, 'timeoutMs');
  assertNonnegativeInteger(maxRedirects, 'maxRedirects');
  assertPositiveInteger(maxResponseBytes, 'maxResponseBytes');

  const addressPolicy = options.addressPolicy ?? defaultFeedAddressPolicy;
  const validators = options.validators ?? { etag: null, lastModified: null };
  let currentUrl = new URL(normalizeFeedUrl(input));

  for (let redirectCount = 0; ; redirectCount += 1) {
    await assertAddressAllowed(addressPolicy, currentUrl, redirectCount > 0);

    let response: Response;
    const requestHeaders = feedRequestHeaders(redirectCount === 0 ? validators : null);
    const sentConditionalRequest = requestHeaders.has('if-none-match') || requestHeaders.has('if-modified-since');
    try {
      response = await fetch(currentUrl, {
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
        headers: requestHeaders,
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
      try {
        currentUrl = parseHttpUrl(new URL(location, currentUrl).toString());
        currentUrl.hash = '';
      } catch (error) {
        throw new FeedFetchError('FEED_REDIRECT_BLOCKED', 'Feed redirect URL is invalid or unsupported', null, {
          cause: error,
        });
      }
      continue;
    }

    if (response.status === 304) {
      await response.body?.cancel();
      if (!sentConditionalRequest) {
        throw new FeedFetchError(
          'FEED_HTTP_ERROR',
          'Feed upstream returned HTTP 304 without a conditional request',
          304,
        );
      }
      return {
        kind: 'not-modified',
        finalUrl: currentUrl.toString(),
        httpStatus: 304,
        validators: mergeNotModifiedValidators(validators, response.headers),
      };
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
        response.status,
        { cause: error },
      );
    }
    return {
      kind: 'document',
      finalUrl: currentUrl.toString(),
      body,
      contentType: response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() ?? null,
      httpStatus: response.status,
      validators: readResponseValidators(response.headers),
    };
  }
}

function feedRequestHeaders(validators: FeedValidators | null): Headers {
  const headers = new Headers({
    accept:
      'application/atom+xml, application/rss+xml, application/feed+json, application/json, application/xml, text/xml;q=0.9, */*;q=0.1',
    'user-agent': 'Agent-Collab/0.1 Feed Fetcher',
  });
  const etag = nonemptyValidator(validators?.etag ?? null);
  const lastModified = nonemptyValidator(validators?.lastModified ?? null);
  if (etag !== null) headers.set('if-none-match', etag);
  if (lastModified !== null) headers.set('if-modified-since', lastModified);
  return headers;
}

function readResponseValidators(headers: Headers): FeedValidators {
  return {
    etag: nonemptyValidator(headers.get('etag')),
    lastModified: nonemptyValidator(headers.get('last-modified')),
  };
}

function mergeNotModifiedValidators(previous: FeedValidators, headers: Headers): FeedValidators {
  return {
    etag: headers.has('etag') ? nonemptyValidator(headers.get('etag')) : previous.etag,
    lastModified: headers.has('last-modified')
      ? nonemptyValidator(headers.get('last-modified'))
      : previous.lastModified,
  };
}

function nonemptyValidator(value: string | null): string | null {
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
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
    if (error instanceof PublicAddressResolutionError) {
      throw new FeedFetchError(
        'FEED_FETCH_FAILED',
        `Failed to resolve ${isRedirect ? 'feed redirect' : 'feed'} host for ${safeUrlLabel(url)}`,
        null,
        { cause: error },
      );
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
    throw new FeedFetchError('FEED_FETCH_FAILED', `Feed response exceeds ${maxResponseBytes} bytes`, response.status);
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
      throw new FeedFetchError('FEED_FETCH_FAILED', `Feed response exceeds ${maxResponseBytes} bytes`, response.status);
    }
    body += decoder.decode(value, { stream: true });
  }
}

function assertHttpProtocol(url: URL): void {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new FeedFetchError('FEED_URL_BLOCKED', `Unsupported feed URL protocol: ${url.protocol}`);
  }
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

function errorMessage(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }

  const code = 'code' in error && typeof error.code === 'string' ? ` [${error.code}]` : '';
  const cause = error.cause === undefined ? '' : `; caused by ${errorMessage(error.cause)}`;
  return `${error.message}${code}${cause}`;
}
