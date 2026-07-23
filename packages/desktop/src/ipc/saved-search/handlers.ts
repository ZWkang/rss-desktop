import {
  createSavedSearchRequestSchema,
  deleteSavedSearchRequestSchema,
  savedSearchActionResultSchema,
  savedSearchExecutionQuerySchema,
  updateSavedSearchRequestSchema,
} from '@agent-collab/contracts';
import { os } from '@orpc/server';
import { z } from 'zod';

import { ipcContext } from '../context';

const savedSearchIdSchema = z.object({ savedSearchId: z.string().min(1) }).strict();

export const listSavedSearches = os.handler(async () =>
  savedSearchActionResultSchema.parse(await requestJson('/api/saved-searches')),
);

export const getSavedSearch = os
  .input(savedSearchIdSchema)
  .handler(async ({ input }) =>
    savedSearchActionResultSchema.parse(await requestJson(savedSearchPath(input.savedSearchId))),
  );

export const createSavedSearch = os
  .input(createSavedSearchRequestSchema)
  .handler(async ({ input }) =>
    savedSearchActionResultSchema.parse(await requestJson('/api/saved-searches', jsonRequest('POST', input))),
  );

export const updateSavedSearch = os
  .input(updateSavedSearchRequestSchema.extend(savedSearchIdSchema.shape))
  .handler(async ({ input }) => {
    const { savedSearchId, ...request } = input;
    return savedSearchActionResultSchema.parse(
      await requestJson(savedSearchPath(savedSearchId), jsonRequest('PATCH', request)),
    );
  });

export const deleteSavedSearch = os
  .input(deleteSavedSearchRequestSchema.extend(savedSearchIdSchema.shape))
  .handler(async ({ input }) =>
    savedSearchActionResultSchema.parse(
      await requestJson(
        savedSearchPath(input.savedSearchId),
        jsonRequest('DELETE', { expectedVersion: input.expectedVersion }),
      ),
    ),
  );

export const executeSavedSearch = os
  .input(savedSearchExecutionQuerySchema.extend(savedSearchIdSchema.shape))
  .handler(async ({ input }) => savedSearchActionResultSchema.parse(await requestJson(savedSearchEntriesPath(input))));

export function savedSearchPath(savedSearchId: string): string {
  return `/api/saved-searches/${encodeURIComponent(savedSearchId)}`;
}

export function savedSearchEntriesPath(input: { savedSearchId: string; limit?: number; cursor?: string }): string {
  const parsed = savedSearchExecutionQuerySchema.extend(savedSearchIdSchema.shape).parse(input);
  const search = new URLSearchParams();
  if (parsed.limit !== undefined) search.set('limit', String(parsed.limit));
  if (parsed.cursor !== undefined) search.set('cursor', parsed.cursor);
  const query = search.toString();
  return `${savedSearchPath(parsed.savedSearchId)}/entries${query.length === 0 ? '' : `?${query}`}`;
}

function jsonRequest(method: 'DELETE' | 'PATCH' | 'POST', body: unknown): RequestInit {
  return {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}

async function requestJson(path: string, init?: RequestInit): Promise<unknown> {
  const response = await ipcContext.localService.request(path, init);
  return response.json();
}
