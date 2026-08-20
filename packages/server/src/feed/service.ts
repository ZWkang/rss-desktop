import { randomUUID } from 'node:crypto';

import {
  createFeedRequestSchema,
  deleteFeedRequestSchema,
  type CreateFeedRequest,
  type CreateFeedResponse,
  type DeleteFeedRequest,
  type DeleteFeedResponse,
  type Entry,
  type EntriesQuery,
  type EntriesResponse,
  type Feed,
  type FeedEntriesQuery,
  type FeedEntriesResponse,
  type FeedErrorCode,
  type FeedListResponse,
  type FeedResponse,
  type FeedDeletePreviewResponse,
  type RefreshFeedResponse,
} from '@agent-collab/contracts';

import { FeedDeletionRepositoryError, type EntryChangeSet, type FeedRepository } from '../db/feed-repository';
import { FeedFetchError, fetchFeedDocument, normalizeFeedUrl, type FeedAddressPolicy } from './fetcher';
import { FeedDocumentError, parseFeedDocument, type NormalizedFeedDocument } from './parser';

export type FeedServiceErrorCode =
  | FeedErrorCode
  | 'FEED_ALREADY_EXISTS'
  | 'FEED_NOT_FOUND'
  | 'FEED_DELETE_CONFIRMATION_MISMATCH'
  | 'FEED_DELETE_PREVIEW_STALE'
  | 'FEED_DELETE_IDEMPOTENCY_CONFLICT';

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
  previewFeedDeletion: (feedId: string) => FeedDeletePreviewResponse['data'];
  deleteFeed: (
    feedId: string,
    request: DeleteFeedRequest,
    context: { requestId: string },
  ) => DeleteFeedResponse['data'];
  listFeeds: () => FeedListResponse['data']['feeds'];
  getFeed: (feedId: string) => FeedResponse['data']['feed'];
  listAllEntries: (query: EntriesQuery) => EntriesResponse['data'];
  listEntries: (feedId: string, query: FeedEntriesQuery) => FeedEntriesResponse['data'];
};

export type CreateFeedServiceOptions = {
  repository: FeedRepository;
  addressPolicy?: FeedAddressPolicy;
  enqueueRuleEvaluation?: (changeSet: EntryChangeSet) => void;
  now?: () => number;
};

export function createFeedService(options: CreateFeedServiceOptions): FeedService {
  const { repository, addressPolicy, enqueueRuleEvaluation } = options;
  const now = options.now ?? Date.now;
  const refreshes = new Map<string, Promise<RefreshFeedResponse['data']>>();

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
        if (fetched.kind !== 'document') {
          throw new FeedServiceError(
            'FEED_HTTP_ERROR',
            'Cannot create a feed from an HTTP 304 response without a local representation',
          );
        }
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
      const feed = buildFeed(document, canonicalUrl, feedId, checkedAtMs, checkedAtMs, fetched.httpStatus);
      const entries = buildEntries(document, feedId, checkedAtMs);
      const result = repository.createFeed(feed, entries, {
        folderPath: createOptions?.folderPath,
        validators: fetched.validators,
      });

      return {
        feed: result.feed,
        status: result.changeSet.insertedEntryIds.length > 0 ? 'updated' : 'unchanged',
        checkedAtMs,
        insertedEntryCount: result.changeSet.insertedEntryIds.length,
        revisedEntryCount: 0,
        unchangedEntryCount: 0,
        ruleEvaluationStatus: enqueueChangedEntries(result.changeSet, enqueueRuleEvaluation),
      };
    },
    refreshFeed: (feedId) => {
      const activeRefresh = refreshes.get(feedId);
      if (activeRefresh !== undefined) return activeRefresh;

      const refresh = refreshFeedOnce(repository, addressPolicy, enqueueRuleEvaluation, feedId);
      refreshes.set(feedId, refresh);
      const clearRefresh = (): void => {
        if (refreshes.get(feedId) === refresh) refreshes.delete(feedId);
      };
      void refresh.then(clearRefresh, clearRefresh);
      return refresh;
    },
    previewFeedDeletion: (feedId) => {
      const preview = repository.previewFeedDeletion(feedId);
      if (preview === null) throw notFound(feedId);
      return preview;
    },
    deleteFeed: (feedId, request, context) => {
      const parsedRequest = deleteFeedRequestSchema.parse(request);
      try {
        return repository.deleteFeed({
          feedId,
          confirmFeedId: parsedRequest.confirmFeedId,
          expectedEntryCount: parsedRequest.expectedEntryCount,
          requestId: context.requestId,
          deletedAtMs: now(),
        });
      } catch (error) {
        if (error instanceof FeedDeletionRepositoryError) {
          throw new FeedServiceError(error.code, error.message, undefined, { cause: error });
        }
        throw error;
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
  httpStatus: number,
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
    lastHttpStatus: httpStatus,
    consecutiveFailureCount: 0,
    lastError: null,
    entryCount: document.entries.length,
    createdAtMs,
  };
}

async function refreshFeedOnce(
  repository: FeedRepository,
  addressPolicy: FeedAddressPolicy | undefined,
  enqueueRuleEvaluation: ((changeSet: EntryChangeSet) => void) | undefined,
  feedId: string,
): Promise<RefreshFeedResponse['data']> {
  const state = repository.getFeedFetchState(feedId);
  if (state === null) {
    throw notFound(feedId);
  }

  let receivedHttpStatus: number | null = null;
  try {
    const fetched = await fetchFeedDocument(state.feed.url, {
      addressPolicy,
      validators: state.validators,
    });
    receivedHttpStatus = fetched.httpStatus;
    const checkedAtMs = Date.now();
    if (fetched.kind === 'not-modified') {
      return {
        feed: repository.recordNotModified(state.feed.id, checkedAtMs, fetched.validators),
        status: 'not-modified',
        checkedAtMs,
        insertedEntryCount: 0,
        revisedEntryCount: 0,
        unchangedEntryCount: 0,
        ruleEvaluationStatus: 'not-needed',
      };
    }

    const document = parseFeedDocument(fetched.body, fetched.finalUrl);
    const refreshedFeed = buildFeed(
      document,
      normalizeFeedUrl(fetched.finalUrl),
      state.feed.id,
      state.feed.createdAtMs,
      checkedAtMs,
      fetched.httpStatus,
    );
    const entries = buildEntries(document, state.feed.id, checkedAtMs);
    const result = repository.recordSuccessfulFetch(refreshedFeed, entries, fetched.validators);
    return {
      feed: result.feed,
      status:
        result.changeSet.insertedEntryIds.length > 0 || result.changeSet.revisedEntryIds.length > 0
          ? 'updated'
          : 'unchanged',
      checkedAtMs,
      insertedEntryCount: result.changeSet.insertedEntryIds.length,
      revisedEntryCount: result.changeSet.revisedEntryIds.length,
      unchangedEntryCount: result.changeSet.unchangedEntryIds.length,
      ruleEvaluationStatus: enqueueChangedEntries(result.changeSet, enqueueRuleEvaluation),
    };
  } catch (error) {
    const serviceError = asFeedServiceError(error);
    if (isFetchDiagnosticCode(serviceError.code)) {
      repository.recordFetchFailure(
        state.feed.id,
        {
          code: serviceError.code,
          message: serviceError.message,
          atMs: Date.now(),
        },
        error instanceof FeedFetchError ? error.status : receivedHttpStatus,
      );
    }
    throw serviceError;
  }
}

function enqueueChangedEntries(
  changeSet: EntryChangeSet,
  enqueueRuleEvaluation: ((changeSet: EntryChangeSet) => void) | undefined,
): 'not-needed' | 'pending' | 'failed-to-enqueue' {
  if (changeSet.insertedEntryIds.length === 0 && changeSet.revisedEntryIds.length === 0) {
    return 'not-needed';
  }
  if (enqueueRuleEvaluation === undefined) return 'failed-to-enqueue';
  try {
    enqueueRuleEvaluation(changeSet);
    return 'pending';
  } catch {
    return 'failed-to-enqueue';
  }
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
