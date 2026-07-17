import {
  createFeedActionResultSchema,
  entriesActionResultSchema,
  feedDiscoveryActionResultSchema,
  feedActionResultSchema,
  feedEntriesActionResultSchema,
  feedListActionResultSchema,
  localServiceStatusSchema,
  refreshFeedActionResultSchema,
  type CreateFeedRequest,
  type CreateFeedResponse,
  type EntriesQuery,
  type EntriesResponse,
  type FeedDiscoveryRequest,
  type FeedDiscoveryResponse,
  type FeedEntriesQuery,
  type FeedEntriesResponse,
  type FeedListResponse,
  type FeedResponse,
  type LocalServiceStatus,
  type RefreshFeedResponse,
} from '@agent-collab/contracts';

import { ipc } from '@/ipc/manager';

export class FeedActionError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly requestId: string,
    readonly existingFeedId?: string,
  ) {
    super(message);
    this.name = 'FeedActionError';
  }
}

export async function getLocalServiceStatus(): Promise<LocalServiceStatus> {
  return localServiceStatusSchema.parse(await ipc.client.feed.getLocalServiceStatus());
}

export async function createFeed(request: CreateFeedRequest): Promise<CreateFeedResponse['data']> {
  const result = createFeedActionResultSchema.parse(await ipc.client.feed.createFeed(request));
  return unwrap(result);
}

export async function discoverFeed(request: FeedDiscoveryRequest): Promise<FeedDiscoveryResponse['data']> {
  const result = feedDiscoveryActionResultSchema.parse(await ipc.client.feed.discoverFeed(request));
  return unwrap(result);
}

export async function listFeeds(): Promise<FeedListResponse['data']['feeds']> {
  const result = feedListActionResultSchema.parse(await ipc.client.feed.listFeeds());
  return unwrap(result).feeds;
}

export async function getFeed(feedId: string): Promise<FeedResponse['data']['feed']> {
  const result = feedActionResultSchema.parse(await ipc.client.feed.getFeed({ feedId }));
  return unwrap(result).feed;
}

export async function refreshFeed(feedId: string): Promise<RefreshFeedResponse['data']> {
  const result = refreshFeedActionResultSchema.parse(await ipc.client.feed.refreshFeed({ feedId }));
  return unwrap(result);
}

export async function listAllEntries(query: EntriesQuery): Promise<EntriesResponse['data']> {
  const result = entriesActionResultSchema.parse(await ipc.client.feed.listAllEntries(query));
  return unwrap(result);
}

export async function listEntries(feedId: string, query: FeedEntriesQuery): Promise<FeedEntriesResponse['data']> {
  const result = feedEntriesActionResultSchema.parse(await ipc.client.feed.listEntries({ feedId, ...query }));
  return unwrap(result);
}

function unwrap<T>(result: { success: true; data: T } | { success: false; error: ErrorPayload }): T {
  if (result.success) {
    return result.data;
  }
  throw new FeedActionError(
    result.error.code,
    result.error.message,
    result.error.requestId,
    'existingFeedId' in result.error ? result.error.existingFeedId : undefined,
  );
}

type ErrorPayload = {
  code: string;
  message: string;
  requestId: string;
  existingFeedId?: string;
};
