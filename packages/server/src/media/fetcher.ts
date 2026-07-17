import {
  defaultPublicAddressPolicy,
  parseHttpUrl,
  PublicAddressResolutionError,
  REDIRECT_STATUSES,
  safeUrlLabel,
  type PublicAddressPolicy,
} from '../net/public-address';

export type MediaAddressPolicy = PublicAddressPolicy;

export type MediaResource = {
  body: Uint8Array;
  contentType: string;
  finalUrl: string;
};

export type FetchMediaResourceOptions = {
  addressPolicy?: MediaAddressPolicy;
  timeoutMs?: number;
  maxRedirects?: number;
  maxResponseBytes?: number;
};

export type MediaErrorCode =
  | 'MEDIA_URL_BLOCKED'
  | 'MEDIA_REDIRECT_BLOCKED'
  | 'MEDIA_FETCH_FAILED'
  | 'MEDIA_HTTP_ERROR'
  | 'MEDIA_TYPE_BLOCKED'
  | 'MEDIA_TOO_LARGE';

export class MediaFetchError extends Error {
  constructor(
    readonly code: MediaErrorCode,
    message: string,
    readonly status: number | null = null,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'MediaFetchError';
  }
}

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_REDIRECTS = 5;
const DEFAULT_MAX_RESPONSE_BYTES = 20 * 1024 * 1024;
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif']);

export async function fetchMediaResource(
  input: string,
  options: FetchMediaResourceOptions = {},
): Promise<MediaResource> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const maxResponseBytes = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  assertPositiveInteger(timeoutMs, 'timeoutMs');
  assertNonnegativeInteger(maxRedirects, 'maxRedirects');
  assertPositiveInteger(maxResponseBytes, 'maxResponseBytes');

  const addressPolicy = options.addressPolicy ?? defaultPublicAddressPolicy;
  let currentUrl = normalizeMediaUrl(input);

  for (let redirectCount = 0; ; redirectCount += 1) {
    await assertAddressAllowed(addressPolicy, currentUrl, redirectCount > 0);

    let response: Response;
    try {
      response = await fetch(currentUrl, {
        redirect: 'manual',
        credentials: 'omit',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif;q=0.9',
          'user-agent': 'Agent-Collab/0.1 Media Proxy',
        },
      });
    } catch (error) {
      throw new MediaFetchError(
        'MEDIA_FETCH_FAILED',
        `Failed to fetch media ${safeUrlLabel(currentUrl)}: ${errorMessage(error)}`,
        null,
        { cause: error },
      );
    }

    if (REDIRECT_STATUSES.has(response.status)) {
      if (redirectCount >= maxRedirects) {
        await response.body?.cancel();
        throw new MediaFetchError('MEDIA_FETCH_FAILED', `Media exceeded ${maxRedirects} redirects`);
      }
      const location = response.headers.get('location');
      await response.body?.cancel();
      if (location === null) {
        throw new MediaFetchError(
          'MEDIA_HTTP_ERROR',
          `Media redirect ${response.status} did not include Location`,
          response.status,
        );
      }
      try {
        currentUrl = parseHttpUrl(new URL(location, currentUrl).toString());
        currentUrl.hash = '';
      } catch (error) {
        throw new MediaFetchError('MEDIA_REDIRECT_BLOCKED', 'Media redirect URL is invalid or unsupported', null, {
          cause: error,
        });
      }
      continue;
    }

    if (!response.ok) {
      await response.body?.cancel();
      throw new MediaFetchError('MEDIA_HTTP_ERROR', `Media upstream returned HTTP ${response.status}`, response.status);
    }

    const contentType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() ?? '';
    if (!ALLOWED_TYPES.has(contentType)) {
      await response.body?.cancel();
      throw new MediaFetchError(
        'MEDIA_TYPE_BLOCKED',
        `Media response type is not allowed: ${contentType || 'missing'}`,
      );
    }

    const body = await readBoundedBody(response, maxResponseBytes);
    if (sniffImageType(body) !== contentType) {
      throw new MediaFetchError('MEDIA_TYPE_BLOCKED', `Media body does not match declared type: ${contentType}`);
    }
    return { body, contentType, finalUrl: currentUrl.toString() };
  }
}

function normalizeMediaUrl(input: string): URL {
  try {
    const url = parseHttpUrl(input);
    url.hash = '';
    return url;
  } catch (error) {
    throw new MediaFetchError('MEDIA_URL_BLOCKED', 'Invalid or unsupported media URL', null, { cause: error });
  }
}

async function assertAddressAllowed(policy: MediaAddressPolicy, url: URL, isRedirect: boolean): Promise<void> {
  try {
    await policy.assertAllowed(url);
  } catch (error) {
    if (error instanceof PublicAddressResolutionError) {
      throw new MediaFetchError(
        'MEDIA_FETCH_FAILED',
        `Failed to resolve ${isRedirect ? 'media redirect' : 'media'} host for ${safeUrlLabel(url)}`,
        null,
        { cause: error },
      );
    }
    throw new MediaFetchError(
      isRedirect ? 'MEDIA_REDIRECT_BLOCKED' : 'MEDIA_URL_BLOCKED',
      `${isRedirect ? 'Redirect' : 'Media'} URL is blocked: ${safeUrlLabel(url)}`,
      null,
      { cause: error },
    );
  }
}

async function readBoundedBody(response: Response, maxResponseBytes: number): Promise<Uint8Array> {
  const declaredLength = response.headers.get('content-length');
  if (declaredLength !== null && Number(declaredLength) > maxResponseBytes) {
    await response.body?.cancel();
    throw new MediaFetchError('MEDIA_TOO_LARGE', `Media response exceeds ${maxResponseBytes} bytes`);
  }
  if (response.body === null) {
    return new Uint8Array();
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let receivedBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      receivedBytes += value.byteLength;
      if (receivedBytes > maxResponseBytes) {
        await reader.cancel();
        throw new MediaFetchError('MEDIA_TOO_LARGE', `Media response exceeds ${maxResponseBytes} bytes`);
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof MediaFetchError) {
      throw error;
    }
    throw new MediaFetchError(
      'MEDIA_FETCH_FAILED',
      `Failed while reading media response: ${errorMessage(error)}`,
      null,
      {
        cause: error,
      },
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

function sniffImageType(body: Uint8Array): string | null {
  if (startsWith(body, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(body, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  const ascii = (start: number, end: number): string => new TextDecoder().decode(body.slice(start, end));
  if (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a') return 'image/gif';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  if (ascii(4, 8) === 'ftyp' && ['avif', 'avis'].includes(ascii(8, 12))) return 'image/avif';
  return null;
}

function startsWith(body: Uint8Array, prefix: number[]): boolean {
  return body.length >= prefix.length && prefix.every((value, index) => body[index] === value);
}

function assertPositiveInteger(value: number, name: string): void {
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${name} must be a positive integer`);
}

function assertNonnegativeInteger(value: number, name: string): void {
  if (!Number.isInteger(value) || value < 0) throw new Error(`${name} must be a nonnegative integer`);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
