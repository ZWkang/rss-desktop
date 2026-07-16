export const MEDIA_PROTOCOL_SCHEME = 'agent-collab-media';

const MEDIA_PROTOCOL_HOST = 'image';
const MAX_PROTOCOL_URL_LENGTH = 16_384;

export type MediaRequestClient = {
  request: (path: string, init?: RequestInit) => Promise<Response>;
};

export function createMediaProtocolUrl(sourceUrl: string): string {
  const normalized = validateSourceUrl(sourceUrl);
  return `${MEDIA_PROTOCOL_SCHEME}://${MEDIA_PROTOCOL_HOST}/${encodeURIComponent(normalized)}`;
}

export function parseMediaProtocolUrl(protocolUrl: string): string {
  if (protocolUrl.length > MAX_PROTOCOL_URL_LENGTH) {
    throw new Error('Media protocol URL is too long');
  }
  const url = new URL(protocolUrl);
  if (url.protocol !== `${MEDIA_PROTOCOL_SCHEME}:` || url.hostname !== MEDIA_PROTOCOL_HOST) {
    throw new Error('Invalid media protocol URL');
  }
  if (url.search.length > 0 || url.hash.length > 0 || !url.pathname.startsWith('/')) {
    throw new Error('Invalid media protocol URL shape');
  }
  return validateSourceUrl(decodeURIComponent(url.pathname.slice(1)));
}

export function createMediaProtocolHandler(
  getClient: () => MediaRequestClient,
): (request: Request) => Promise<Response> {
  return async (request) => {
    const sourceUrl = parseMediaProtocolUrl(request.url);
    return getClient().request(`/api/media?url=${encodeURIComponent(sourceUrl)}`);
  };
}

function validateSourceUrl(sourceUrl: string): string {
  const url = new URL(sourceUrl);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`Unsupported media URL protocol: ${url.protocol}`);
  }
  if (url.username.length > 0 || url.password.length > 0) {
    throw new Error('Media URLs with embedded credentials are not supported');
  }
  url.hash = '';
  return url.toString();
}
