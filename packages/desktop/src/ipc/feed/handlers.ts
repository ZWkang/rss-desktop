import {
  createFeedActionResultSchema,
  createFeedRequestSchema,
  entriesActionResultSchema,
  entriesQuerySchema,
  feedDiscoveryActionResultSchema,
  feedDiscoveryRequestSchema,
  feedActionResultSchema,
  feedEntriesActionResultSchema,
  feedEntriesQuerySchema,
  feedListActionResultSchema,
  localServiceStatusSchema,
  refreshFeedActionResultSchema,
} from '@agent-collab/contracts';
import { os } from '@orpc/server';
import { z } from 'zod';

import { ipcContext } from '../context';

const feedIdInputSchema = z.object({ feedId: z.string().min(1) });
const feedEntriesInputSchema = feedIdInputSchema.extend({
  limit: z.number().int().min(1).max(100).default(50),
  cursor: z.string().min(1).optional(),
});

export const getLocalServiceStatus = os.handler(() =>
  localServiceStatusSchema.parse(ipcContext.localService.getStatus()),
);

export const createFeed = os.input(createFeedRequestSchema).handler(async ({ input }) =>
  createFeedActionResultSchema.parse(
    await requestJson('/api/feeds', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    }),
  ),
);

export const discoverFeed = os.input(feedDiscoveryRequestSchema).handler(async ({ input }) =>
  feedDiscoveryActionResultSchema.parse(
    await requestJson('/api/feed-discovery', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    }),
  ),
);

export const listFeeds = os.handler(async () => feedListActionResultSchema.parse(await requestJson('/api/feeds')));

export const getFeed = os
  .input(feedIdInputSchema)
  .handler(async ({ input }) =>
    feedActionResultSchema.parse(await requestJson(`/api/feeds/${encodeURIComponent(input.feedId)}`)),
  );

export const refreshFeed = os
  .input(feedIdInputSchema)
  .handler(async ({ input }) =>
    refreshFeedActionResultSchema.parse(
      await requestJson(`/api/feeds/${encodeURIComponent(input.feedId)}/refresh`, { method: 'POST' }),
    ),
  );

export const listAllEntries = os
  .input(entriesQuerySchema)
  .handler(async ({ input }) =>
    entriesActionResultSchema.parse(await requestJson(`/api/entries?${entrySearchParams(input).toString()}`)),
  );

export const listEntries = os.input(feedEntriesInputSchema).handler(async ({ input }) => {
  const query = feedEntriesQuerySchema.parse(input);
  return feedEntriesActionResultSchema.parse(
    await requestJson(`/api/feeds/${encodeURIComponent(input.feedId)}/entries?${entrySearchParams(query).toString()}`),
  );
});

function entrySearchParams(query: { limit: number; cursor?: string }): URLSearchParams {
  const search = new URLSearchParams({ limit: String(query.limit) });
  if (query.cursor !== undefined) {
    search.set('cursor', query.cursor);
  }
  return search;
}

async function requestJson(path: string, init?: RequestInit): Promise<unknown> {
  const response = await ipcContext.localService.request(path, init);
  return response.json();
}
