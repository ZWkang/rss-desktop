import {
  readingCountsActionResultSchema,
  readingEntriesActionResultSchema,
  readingEntriesQuerySchema,
  readingEntryCommandActionResultSchema,
  readingEntryCommandSchema,
  readingScopeCommandActionResultSchema,
  readingScopeCommandPreviewActionResultSchema,
  readingScopeCommandRequestSchema,
  readingScopeSchema,
  readingScopeUnreadCountActionResultSchema,
  type ReadingEntriesQuery,
  type ReadingScope,
} from '@agent-collab/contracts';
import { os } from '@orpc/server';
import { z } from 'zod';

import { ipcContext } from '../context';

const readingCommandInputSchema = readingEntryCommandSchema.extend({ entryId: z.string().min(1) });

export const listEntries = os
  .input(readingEntriesQuerySchema)
  .handler(async ({ input }) => readingEntriesActionResultSchema.parse(await requestJson(readingEntriesPath(input))));

export const getCounts = os.handler(async () =>
  readingCountsActionResultSchema.parse(await requestJson('/api/reading/counts')),
);

export const commandEntry = os.input(readingCommandInputSchema).handler(async ({ input }) =>
  readingEntryCommandActionResultSchema.parse(
    await requestJson(readingCommandPath(input.entryId), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ command: input.command }),
    }),
  ),
);

export const getScopeUnreadCount = os
  .input(readingScopeSchema)
  .handler(async ({ input }) =>
    readingScopeUnreadCountActionResultSchema.parse(await requestJson(readingScopeUnreadCountPath(input))),
  );

export const previewScopeCommand = os
  .input(readingScopeCommandRequestSchema)
  .handler(async ({ input }) =>
    readingScopeCommandPreviewActionResultSchema.parse(
      await requestJson('/api/reading/scope-commands/preview', jsonPost(input)),
    ),
  );

export const commandScope = os
  .input(readingScopeCommandRequestSchema)
  .handler(async ({ input }) =>
    readingScopeCommandActionResultSchema.parse(await requestJson('/api/reading/scope-commands', jsonPost(input))),
  );

export function readingEntriesPath(query: ReadingEntriesQuery): string {
  const parsed = readingEntriesQuerySchema.parse(query);
  const search = new URLSearchParams({ scope: parsed.scope.kind });
  if (parsed.scope.kind === 'feed') search.set('feedId', parsed.scope.feedId);
  if (parsed.scope.kind === 'folder') search.set('folderId', parsed.scope.folderId);
  search.set('limit', String(parsed.limit));
  if (parsed.cursor !== undefined) search.set('cursor', parsed.cursor);
  return `/api/reading/entries?${search.toString()}`;
}

export function readingScopeUnreadCountPath(scope: ReadingScope): string {
  const parsed = readingScopeSchema.parse(scope);
  const search = readingScopeSearchParams(parsed);
  return `/api/reading/scope-unread-count?${search.toString()}`;
}

export function readingCommandPath(entryId: string): string {
  return `/api/reading/entries/${encodeURIComponent(entryId)}/commands`;
}

function readingScopeSearchParams(scope: ReadingScope): URLSearchParams {
  const search = new URLSearchParams({ scope: scope.kind });
  if (scope.kind === 'feed') search.set('feedId', scope.feedId);
  if (scope.kind === 'folder') search.set('folderId', scope.folderId);
  return search;
}

function jsonPost(body: unknown): RequestInit {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}

async function requestJson(path: string, init?: RequestInit): Promise<unknown> {
  const response = await ipcContext.localService.request(path, init);
  return response.json();
}
