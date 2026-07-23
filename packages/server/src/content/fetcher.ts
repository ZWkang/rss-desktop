import {
  defaultPublicAddressPolicy,
  parseHttpUrl,
  PublicAddressResolutionError,
  REDIRECT_STATUSES,
  safeUrlLabel,
  type PublicAddressPolicy,
} from '../net/public-address';
import { ContentOperationError } from './errors';

export type ContentAddressPolicy = PublicAddressPolicy;

export type FetchContentDocumentOptions = {
  addressPolicy?: ContentAddressPolicy;
  timeoutMs?: number;
  maxRedirects?: number;
  maxResponseBytes?: number;
};

export type ContentFetchResult = {
  body: Uint8Array;
  contentType: string;
  finalUrl: string;
  httpStatus: number;
};

export class ContentFetchError extends ContentOperationError {
  constructor(
    code: ConstructorParameters<typeof ContentOperationError>[0],
    message: string,
    upstreamHttpStatus: number | null = null,
    options?: ErrorOptions,
  ) {
    super(code, message, upstreamHttpStatus, options);
    this.name = 'ContentFetchError';
  }
}

export const CONTENT_FETCH_TIMEOUT_MS = 15_000;
export const CONTENT_FETCH_MAX_REDIRECTS = 5;
export const CONTENT_FETCH_MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
export const defaultContentAddressPolicy: ContentAddressPolicy = defaultPublicAddressPolicy;

const ALLOWED_CONTENT_TYPES = new Set(['text/html', 'application/xhtml+xml']);

export async function fetchContentDocument(
  input: string,
  options: FetchContentDocumentOptions = {},
): Promise<ContentFetchResult> {
  const timeoutMs = options.timeoutMs ?? CONTENT_FETCH_TIMEOUT_MS;
  const maxRedirects = options.maxRedirects ?? CONTENT_FETCH_MAX_REDIRECTS;
  const maxResponseBytes = options.maxResponseBytes ?? CONTENT_FETCH_MAX_RESPONSE_BYTES;
  assertPositiveInteger(timeoutMs, 'timeoutMs');
  assertNonnegativeInteger(maxRedirects, 'maxRedirects');
  assertPositiveInteger(maxResponseBytes, 'maxResponseBytes');

  const addressPolicy = options.addressPolicy ?? defaultContentAddressPolicy;
  let currentUrl = normalizeInitialUrl(input);

  for (let redirectCount = 0; ; redirectCount += 1) {
    await assertAddressAllowed(addressPolicy, currentUrl, redirectCount > 0);

    let response: Response;
    try {
      response = await fetch(currentUrl, {
        redirect: 'manual',
        credentials: 'omit',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          accept: 'text/html, application/xhtml+xml;q=0.9',
          'user-agent': 'Agent-Collab/0.1 Content Extractor',
        },
      });
    } catch (error) {
      throw new ContentFetchError('CONTENT_FETCH_FAILED', `Failed to fetch content ${safeUrlLabel(currentUrl)}`, null, {
        cause: error,
      });
    }

    if (REDIRECT_STATUSES.has(response.status)) {
      if (redirectCount >= maxRedirects) {
        await response.body?.cancel();
        throw new ContentFetchError('CONTENT_FETCH_FAILED', `Content exceeded ${maxRedirects} redirects`);
      }
      const location = response.headers.get('location');
      await response.body?.cancel();
      if (location === null) {
        throw new ContentFetchError(
          'CONTENT_FETCH_FAILED',
          `Content redirect ${response.status} did not include Location`,
          response.status,
        );
      }
      try {
        currentUrl = parseHttpUrl(new URL(location, currentUrl).toString());
        currentUrl.hash = '';
      } catch (error) {
        throw new ContentFetchError(
          'CONTENT_REDIRECT_BLOCKED',
          'Content redirect URL is invalid or unsupported',
          null,
          { cause: error },
        );
      }
      continue;
    }

    if (!response.ok) {
      await response.body?.cancel();
      throw new ContentFetchError(
        'CONTENT_HTTP_ERROR',
        `Content upstream returned HTTP ${response.status}`,
        response.status,
      );
    }

    const contentType = response.headers.get('content-type')?.trim() ?? '';
    const mediaType = contentType.split(';', 1)[0]?.trim().toLowerCase() ?? '';
    if (!ALLOWED_CONTENT_TYPES.has(mediaType)) {
      await response.body?.cancel();
      throw new ContentFetchError(
        'CONTENT_TYPE_BLOCKED',
        `Content response type is not allowed: ${mediaType || 'missing'}`,
        response.status,
      );
    }

    const body = await readBoundedBody(response, maxResponseBytes, currentUrl);
    return {
      body,
      contentType,
      finalUrl: currentUrl.toString(),
      httpStatus: response.status,
    };
  }
}

function normalizeInitialUrl(input: string): URL {
  try {
    const url = parseHttpUrl(input);
    url.hash = '';
    return url;
  } catch (error) {
    throw new ContentFetchError('CONTENT_URL_BLOCKED', 'Invalid or unsupported content URL', null, {
      cause: error,
    });
  }
}

async function assertAddressAllowed(policy: ContentAddressPolicy, url: URL, isRedirect: boolean): Promise<void> {
  try {
    await policy.assertAllowed(url);
  } catch (error) {
    if (error instanceof PublicAddressResolutionError) {
      throw new ContentFetchError(
        'CONTENT_FETCH_FAILED',
        `Failed to resolve ${isRedirect ? 'content redirect' : 'content'} host for ${safeUrlLabel(url)}`,
        null,
        { cause: error },
      );
    }
    throw new ContentFetchError(
      isRedirect ? 'CONTENT_REDIRECT_BLOCKED' : 'CONTENT_URL_BLOCKED',
      `${isRedirect ? 'Content redirect' : 'Content'} URL is blocked: ${safeUrlLabel(url)}`,
      null,
      { cause: error },
    );
  }
}

async function readBoundedBody(response: Response, maxResponseBytes: number, url: URL): Promise<Uint8Array> {
  const declaredLength = response.headers.get('content-length');
  if (declaredLength !== null) {
    const parsedLength = Number(declaredLength);
    if (Number.isFinite(parsedLength) && parsedLength > maxResponseBytes) {
      await response.body?.cancel();
      throw new ContentFetchError(
        'CONTENT_TOO_LARGE',
        `Content response exceeds ${maxResponseBytes} bytes`,
        response.status,
      );
    }
  }
  if (response.body === null) return new Uint8Array();

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let receivedBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      receivedBytes += value.byteLength;
      if (receivedBytes > maxResponseBytes) {
        await reader.cancel();
        throw new ContentFetchError(
          'CONTENT_TOO_LARGE',
          `Content response exceeds ${maxResponseBytes} bytes`,
          response.status,
        );
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof ContentOperationError) throw error;
    throw new ContentFetchError(
      'CONTENT_FETCH_FAILED',
      `Failed while reading content response ${safeUrlLabel(url)}`,
      response.status,
      { cause: error },
    );
  }

  const body = new Uint8Array(receivedBytes);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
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
