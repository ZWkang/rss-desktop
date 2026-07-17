import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export type PublicAddressPolicy = {
  assertAllowed: (url: URL) => Promise<void>;
};

export type PublicAddressResolver = (hostname: string) => Promise<readonly string[]>;

export class PublicAddressResolutionError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'PublicAddressResolutionError';
  }
}

export const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export const defaultPublicAddressPolicy = createPublicAddressPolicy();

export function createPublicAddressPolicy(resolveHostname: PublicAddressResolver = resolvePublicAddresses) {
  return {
    assertAllowed: async (url: URL) => {
      assertHttpProtocol(url);
      const hostname = stripIpv6Brackets(url.hostname).toLowerCase();
      if (hostname === 'localhost' || hostname.endsWith('.localhost')) {
        throw new Error(`Local hostname is blocked: ${hostname}`);
      }

      let addresses: readonly string[];
      if (isIP(hostname) !== 0) {
        addresses = [hostname];
      } else {
        try {
          addresses = await resolveHostname(hostname);
        } catch (error) {
          if (error instanceof PublicAddressResolutionError) {
            throw error;
          }
          throw new PublicAddressResolutionError(`Failed to resolve hostname: ${hostname}`, { cause: error });
        }
      }
      if (addresses.length === 0) {
        throw new PublicAddressResolutionError(`Hostname resolved to no addresses: ${hostname}`);
      }
      for (const address of addresses) {
        if (!isPublicAddress(address)) {
          throw new Error(`Hostname resolves to a blocked address: ${address}`);
        }
      }
    },
  } satisfies PublicAddressPolicy;
}

async function resolvePublicAddresses(hostname: string): Promise<string[]> {
  return (await lookup(hostname, { all: true, verbatim: true })).map((result) => result.address);
}

export function parseHttpUrl(input: string): URL {
  const url = new URL(input);
  assertHttpProtocol(url);
  if (url.username.length > 0 || url.password.length > 0) {
    throw new Error('URLs with embedded credentials are not supported');
  }
  return url;
}

export function assertHttpProtocol(url: URL): void {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`Unsupported URL protocol: ${url.protocol}`);
  }
}

export function safeUrlLabel(url: URL): string {
  return `${url.origin}${url.pathname}`;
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
      /^fe[c-f]/.test(normalized) ||
      normalized.startsWith('ff') ||
      normalized.startsWith('2001:db8:')
    );
  }
  return false;
}
