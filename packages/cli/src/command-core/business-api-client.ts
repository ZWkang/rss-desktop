import { agentRequestIdSchema, apiErrorResponseSchema, type AgentToolErrorCode } from '@agent-collab/contracts';
import { z } from 'zod';

export class BusinessApiError extends Error {
  constructor(
    readonly code: AgentToolErrorCode,
    readonly requestId: string,
    message: string,
  ) {
    super(message);
    this.name = 'BusinessApiError';
  }
}

export type BusinessApiClientOptions = {
  baseUrl: URL;
  localApiToken: string;
};

export type BusinessApiRequest<TSchema extends z.ZodType> = {
  method: 'GET' | 'POST' | 'DELETE';
  path: string;
  body?: unknown;
  requestId: string;
  successSchema: TSchema;
};

export type BusinessApiClient = {
  request: <TSchema extends z.ZodType>(request: BusinessApiRequest<TSchema>) => Promise<z.output<TSchema>>;
};

export function parseBusinessApiBaseUrl(value: URL): URL {
  const port = Number(value.port);
  if (
    value.protocol !== 'http:' ||
    value.hostname !== '127.0.0.1' ||
    value.username.length > 0 ||
    value.password.length > 0 ||
    value.pathname !== '/' ||
    value.search.length > 0 ||
    value.hash.length > 0 ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65_535
  ) {
    throw new Error('Business API base URL is invalid');
  }
  return new URL(value.href);
}

export function createBusinessApiClient(options: BusinessApiClientOptions): BusinessApiClient {
  const baseUrl = parseBusinessApiBaseUrl(options.baseUrl);
  if (options.localApiToken.length === 0 || options.localApiToken.trim().length === 0) {
    throw new Error('Business API client requires a local API token');
  }

  return {
    request: async <TSchema extends z.ZodType>(request: BusinessApiRequest<TSchema>): Promise<z.output<TSchema>> => {
      const requestId = agentRequestIdSchema.safeParse(request.requestId);
      if (!requestId.success || !request.path.startsWith('/api/')) {
        throw new BusinessApiError('INTERNAL_ERROR', 'internal-request', 'The business API request is invalid');
      }

      let response: Response;
      try {
        response = await fetch(new URL(request.path, baseUrl), {
          method: request.method,
          headers: {
            accept: 'application/json',
            authorization: `Bearer ${options.localApiToken}`,
            'x-request-id': requestId.data,
            ...(request.body === undefined ? {} : { 'content-type': 'application/json' }),
          },
          ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
        });
      } catch {
        throw new BusinessApiError(
          'BUSINESS_API_UNAVAILABLE',
          requestId.data,
          'The local business service is unavailable',
        );
      }

      const responseRequestId = agentRequestIdSchema.safeParse(response.headers.get('x-request-id'));
      if (!responseRequestId.success || responseRequestId.data !== requestId.data) {
        throw invalidResponse(requestId.data);
      }

      const payload = await readJsonPayload(response, requestId.data);
      if (!response.ok) {
        const errorResponse = apiErrorResponseSchema.safeParse(payload);
        if (!errorResponse.success || errorResponse.data.error.requestId !== requestId.data) {
          throw invalidResponse(requestId.data);
        }
        throw mapBusinessError(errorResponse.data.error.code, requestId.data);
      }

      const parsed = request.successSchema.safeParse(payload);
      if (!parsed.success) throw invalidResponse(requestId.data);
      if (!hasConsistentPayloadRequestId(parsed.data, requestId.data)) throw invalidResponse(requestId.data);
      return parsed.data;
    },
  };
}

function hasConsistentPayloadRequestId(payload: unknown, requestId: string): boolean {
  if (typeof payload !== 'object' || payload === null || !('data' in payload)) return true;
  const data = payload.data;
  if (typeof data !== 'object' || data === null || !('requestId' in data)) return true;
  return data.requestId === requestId;
}

async function readJsonPayload(response: Response, requestId: string): Promise<unknown> {
  if (!isJsonContentType(response.headers.get('content-type'))) {
    throw invalidResponse(requestId);
  }
  try {
    return JSON.parse(await response.text()) as unknown;
  } catch {
    throw invalidResponse(requestId);
  }
}

function isJsonContentType(value: string | null): boolean {
  if (value === null) return false;
  const mediaType = value.split(';', 1)[0]?.trim().toLowerCase();
  if (mediaType === 'application/json') return true;
  if (mediaType === undefined || !mediaType.startsWith('application/')) return false;
  const subtype = mediaType.slice('application/'.length);
  return subtype.length > '+json'.length && subtype.endsWith('+json');
}

function mapBusinessError(code: string, requestId: string): BusinessApiError {
  switch (code) {
    case 'INVALID_REQUEST':
      return new BusinessApiError('INVALID_REQUEST', requestId, 'The tool input is invalid');
    case 'ENTRY_NOT_FOUND':
    case 'CONTENT_ENTRY_NOT_FOUND':
      return new BusinessApiError('ENTRY_NOT_FOUND', requestId, 'The requested Entry does not exist');
    case 'FEED_ALREADY_EXISTS':
      return new BusinessApiError('FEED_ALREADY_EXISTS', requestId, 'The Feed is already subscribed');
    case 'FEED_URL_BLOCKED':
      return new BusinessApiError('FEED_URL_BLOCKED', requestId, 'The Feed URL is blocked');
    case 'FEED_REDIRECT_BLOCKED':
      return new BusinessApiError('FEED_REDIRECT_BLOCKED', requestId, 'The Feed redirect URL is blocked');
    case 'FEED_FETCH_FAILED':
      return new BusinessApiError('FEED_FETCH_FAILED', requestId, 'The Feed could not be fetched');
    case 'FEED_HTTP_ERROR':
      return new BusinessApiError('FEED_HTTP_ERROR', requestId, 'The Feed server returned an HTTP error');
    case 'FEED_FORMAT_UNSUPPORTED':
      return new BusinessApiError('FEED_FORMAT_UNSUPPORTED', requestId, 'The Feed format is unsupported');
    case 'FEED_PARSE_FAILED':
      return new BusinessApiError('FEED_PARSE_FAILED', requestId, 'The Feed document could not be parsed');
    case 'FEED_NOT_FOUND':
      return new BusinessApiError('FEED_NOT_FOUND', requestId, 'The requested Feed does not exist');
    case 'FEED_DELETE_CONFIRMATION_MISMATCH':
      return new BusinessApiError(
        'FEED_DELETE_CONFIRMATION_MISMATCH',
        requestId,
        'The Feed deletion confirmation does not match',
      );
    case 'FEED_DELETE_PREVIEW_STALE':
      return new BusinessApiError('FEED_DELETE_PREVIEW_STALE', requestId, 'The Feed deletion preview is stale');
    case 'FEED_DELETE_IDEMPOTENCY_CONFLICT':
      return new BusinessApiError(
        'FEED_DELETE_IDEMPOTENCY_CONFLICT',
        requestId,
        'The Feed deletion request identity conflicts with an earlier request',
      );
    default:
      return new BusinessApiError('BUSINESS_API_ERROR', requestId, 'The local business service rejected the request');
  }
}

function invalidResponse(requestId: string): BusinessApiError {
  return new BusinessApiError(
    'BUSINESS_API_INVALID_RESPONSE',
    requestId,
    'The local business service returned an invalid response',
  );
}
