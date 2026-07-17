import { randomUUID } from 'node:crypto';

import {
  createFeedRequestSchema,
  type CreateFeedRequest,
  type CreateFeedResponse,
  type Entry,
  type EntriesQuery,
  type EntriesResponse,
  type Feed,
  type FeedEntriesQuery,
  type FeedEntriesResponse,
  type FeedErrorCode,
  type FeedListResponse,
  type FeedResponse,
  type RefreshFeedResponse,
} from '@agent-collab/contracts';

import type { FeedRepository } from '../db/feed-repository';
import { FeedFetchError, fetchFeedDocument, normalizeFeedUrl, type FeedAddressPolicy } from './fetcher';
import { FeedDocumentError, parseFeedDocument, type NormalizedFeedDocument } from './parser';

export type FeedServiceErrorCode = FeedErrorCode | 'FEED_ALREADY_EXISTS' | 'FEED_NOT_FOUND';

export class FeedServiceError extends Error {
  constructor(
    readonly code: FeedServiceErrorCode,
    message: string,
    readonly existingFeedId?: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'FeedServiceError';
  }
}

export type CreateFeedInternalOptions = {
  folderPath?: readonly string[];
};

export type FeedService = {
  createFeed: (request: CreateFeedRequest, options?: CreateFeedInternalOptions) => Promise<CreateFeedResponse['data']>;
  refreshFeed: (feedId: string) => Promise<RefreshFeedResponse['data']>;
  listFeeds: () => FeedListResponse['data']['feeds'];
  getFeed: (feedId: string) => FeedResponse['data']['feed'];
  listAllEntries: (query: EntriesQuery) => EntriesResponse['data'];
  listEntries: (feedId: string, query: FeedEntriesQuery) => FeedEntriesResponse['data'];
};

export type CreateFeedServiceOptions = {
  repository: FeedRepository;
  addressPolicy?: FeedAddressPolicy;
};

export function createFeedService(options: CreateFeedServiceOptions): FeedService {
  const { repository, addressPolicy } = options;

  return {
    createFeed: async (request, createOptions) => {
      const parsedRequest = createFeedRequestSchema.parse(request);
      let requestedUrl: string;
      try {
        requestedUrl = normalizeFeedUrl(parsedRequest.url);
      } catch (error) {
        throw asFeedServiceError(error);
      }

      const existingRequestedFeed = repository.getFeedByUrl(requestedUrl);
      if (existingRequestedFeed !== null) {
        throw alreadyExists(existingRequestedFeed);
      }

      let fetched: Awaited<ReturnType<typeof fetchFeedDocument>>;
      let document: NormalizedFeedDocument;
      try {
        fetched = await fetchFeedDocument(requestedUrl, { addressPolicy });
        document = parseFeedDocument(fetched.body, fetched.finalUrl);
      } catch (error) {
        throw asFeedServiceError(error);
      }

      const canonicalUrl = normalizeFeedUrl(fetched.finalUrl);
      const existingCanonicalFeed = repository.getFeedByUrl(canonicalUrl);
      if (existingCanonicalFeed !== null) {
        throw alreadyExists(existingCanonicalFeed);
      }

      const checkedAtMs = Date.now();
      const feedId = randomUUID();
      const feed = buildFeed(document, canonicalUrl, feedId, checkedAtMs, checkedAtMs);
      const entries = buildEntries(document, feedId, checkedAtMs);
      const createdFeed = repository.createFeed(feed, entries, { folderPath: createOptions?.folderPath });

      return {
        feed: createdFeed,
        status: entries.length > 0 ? 'updated' : 'unchanged',
        checkedAtMs,
        insertedEntryCount: entries.length,
      };
    },
    refreshFeed: async (feedId) => {
      const existingFeed = repository.getFeed(feedId);
      if (existingFeed === null) {
        throw notFound(feedId);
      }

      try {
        const fetched = await fetchFeedDocument(existingFeed.url, { addressPolicy });
        const document = parseFeedDocument(fetched.body, fetched.finalUrl);
        const checkedAtMs = Date.now();
        const refreshedFeed = buildFeed(
          document,
          normalizeFeedUrl(fetched.finalUrl),
          existingFeed.id,
          existingFeed.createdAtMs,
          checkedAtMs,
        );
        const entries = buildEntries(document, existingFeed.id, checkedAtMs);
        const result = repository.recordSuccessfulFetch(refreshedFeed, entries);
        return {
          feed: result.feed,
          status: result.insertedEntryCount > 0 ? 'updated' : 'unchanged',
          checkedAtMs,
          insertedEntryCount: result.insertedEntryCount,
        };
      } catch (error) {
        const serviceError = asFeedServiceError(error);
        if (isFetchDiagnosticCode(serviceError.code)) {
          repository.recordFetchFailure(existingFeed.id, {
            code: serviceError.code,
            message: serviceError.message,
            atMs: Date.now(),
          });
        }
        throw serviceError;
      }
    },
    listFeeds: () => repository.listFeeds(),
    getFeed: (feedId) => {
      const feed = repository.getFeed(feedId);
      if (feed === null) {
        throw notFound(feedId);
      }
      return feed;
    },
    listAllEntries: (query) => repository.listAllEntries(query),
    listEntries: (feedId, query) => {
      if (repository.getFeed(feedId) === null) {
        throw notFound(feedId);
      }
      return repository.listEntries(feedId, query);
    },
  };
}

function buildFeed(
  document: NormalizedFeedDocument,
  url: string,
  id: string,
  createdAtMs: number,
  checkedAtMs: number,
): Feed {
  return {
    id,
    url,
    siteUrl: document.feed.siteUrl,
    title: document.feed.title,
    description: document.feed.description,
    format: document.feed.format,
    folderId: null,
    lastCheckedAtMs: checkedAtMs,
    lastSuccessfulAtMs: checkedAtMs,
    lastError: null,
    entryCount: document.entries.length,
    createdAtMs,
  };
}

function buildEntries(document: NormalizedFeedDocument, feedId: string, createdAtMs: number): Entry[] {
  return document.entries.map((entry) => ({
    id: randomUUID(),
    feedId,
    ...entry,
    createdAtMs,
  }));
}

function asFeedServiceError(error: unknown): FeedServiceError {
  if (error instanceof FeedServiceError) {
    return error;
  }
  if (error instanceof FeedFetchError || error instanceof FeedDocumentError) {
    return new FeedServiceError(error.code, error.message, undefined, { cause: error });
  }
  throw error;
}

function alreadyExists(feed: Feed): FeedServiceError {
  return new FeedServiceError('FEED_ALREADY_EXISTS', `Feed is already subscribed: ${feed.title}`, feed.id);
}

function notFound(feedId: string): FeedServiceError {
  return new FeedServiceError('FEED_NOT_FOUND', `Feed not found: ${feedId}`);
}

function isFetchDiagnosticCode(code: FeedServiceErrorCode): code is FeedErrorCode {
  return code !== 'FEED_ALREADY_EXISTS' && code !== 'FEED_NOT_FOUND';
}
