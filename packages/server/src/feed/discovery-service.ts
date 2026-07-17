import {
  feedDiscoveryRequestSchema,
  type FeedDiscoveryErrorCode,
  type FeedDiscoveryRequest,
  type FeedDiscoveryResponse,
} from '@agent-collab/contracts';

import { discoverFeedDocument, FeedDiscoveryDocumentError } from './discovery-document';
import {
  defaultFeedAddressPolicy,
  fetchFeedDocument,
  type FeedAddressPolicy,
  type FetchFeedDocumentOptions,
} from './fetcher';

export type FeedDiscoveryService = {
  discover: (request: FeedDiscoveryRequest) => Promise<FeedDiscoveryResponse['data']>;
};

export type CreateFeedDiscoveryServiceOptions = {
  addressPolicy?: FeedAddressPolicy;
  fetchOptions?: Omit<FetchFeedDocumentOptions, 'addressPolicy' | 'validators'>;
};

export class FeedDiscoveryServiceError extends Error {
  constructor(
    readonly code: FeedDiscoveryErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'FeedDiscoveryServiceError';
  }
}

export function createFeedDiscoveryService(options: CreateFeedDiscoveryServiceOptions = {}): FeedDiscoveryService {
  const addressPolicy = options.addressPolicy ?? defaultFeedAddressPolicy;

  return {
    discover: async (request) => {
      const parsedRequest = feedDiscoveryRequestSchema.parse(request);
      const fetched = await fetchFeedDocument(parsedRequest.url, {
        addressPolicy,
        timeoutMs: options.fetchOptions?.timeoutMs,
        maxRedirects: options.fetchOptions?.maxRedirects,
        maxResponseBytes: options.fetchOptions?.maxResponseBytes,
      });
      if (fetched.kind !== 'document') {
        throw new FeedDiscoveryServiceError(
          'FEED_DISCOVERY_UNSUPPORTED_DOCUMENT',
          'Feed discovery requires a complete upstream document',
        );
      }

      let candidates: FeedDiscoveryResponse['data']['candidates'];
      try {
        candidates = discoverFeedDocument({
          body: fetched.body,
          finalUrl: fetched.finalUrl,
          contentType: fetched.contentType,
        });
      } catch (error) {
        if (!(error instanceof FeedDiscoveryDocumentError)) throw error;
        throw new FeedDiscoveryServiceError(error.code, error.message, { cause: error });
      }

      for (const candidate of candidates) {
        try {
          await addressPolicy.assertAllowed(new URL(candidate.url));
        } catch (error) {
          throw new FeedDiscoveryServiceError(
            'FEED_DISCOVERY_INVALID_CANDIDATE',
            'A discovered Feed candidate is invalid or blocked',
            { cause: error },
          );
        }
      }
      return { candidates };
    },
  };
}
