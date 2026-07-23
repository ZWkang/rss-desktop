import {
  advancedSearchActionResultSchema,
  advancedSearchRebuildActionResultSchema,
  advancedSearchStatusActionResultSchema,
  entryQueryV1Schema,
  entryReadingPositionActionResultSchema,
  readingAnchorWindowActionResultSchema,
  readingAnchorWindowQuerySchema,
  readingBatchCommandActionResultSchema,
  readingBatchCommandRequestSchema,
  readingCountsActionResultSchema,
  readingEntriesActionResultSchema,
  readingEntriesQuerySchema,
  readingEntryCommandActionResultSchema,
  readingEntryCommandSchema,
  readingScopeCommandActionResultSchema,
  readingScopeCommandPreviewActionResultSchema,
  readingScopeCommandRequestSchema,
  readingScopeCommandScopeSchema,
  readingScopePositionActionResultSchema,
  readingScopeSchema,
  readingScopeUnreadCountActionResultSchema,
  saveEntryReadingPositionRequestSchema,
  saveReadingScopePositionRequestSchema,
  searchEntriesActionResultSchema,
  searchEntriesQuerySchema,
  type ReadingAnchorWindowQuery,
  type EntryQueryV1,
  type ReadingEntriesQuery,
  type ReadingScope,
  type ReadingScopeCommandScope,
  type SearchEntriesQuery,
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

export const searchEntries = os
  .input(searchEntriesQuerySchema)
  .handler(async ({ input }) => searchEntriesActionResultSchema.parse(await requestJson(searchEntriesPath(input))));

export const queryEntries = os
  .input(entryQueryV1Schema)
  .handler(async ({ input }) =>
    advancedSearchActionResultSchema.parse(await requestJson('/api/reading/search', jsonPost(input))),
  );

export const getSearchStatus = os.handler(async () =>
  advancedSearchStatusActionResultSchema.parse(await requestJson('/api/reading/search/status')),
);

export const rebuildSearchIndex = os.handler(async () =>
  advancedSearchRebuildActionResultSchema.parse(await requestJson('/api/reading/search/rebuild', jsonPost({}))),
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

export const commandBatch = os
  .input(readingBatchCommandRequestSchema)
  .handler(async ({ input }) =>
    readingBatchCommandActionResultSchema.parse(
      await requestJson('/api/reading/entries/batch-commands', jsonPost(input)),
    ),
  );

export const getScopeUnreadCount = os
  .input(readingScopeCommandScopeSchema)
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

export const getEntryPosition = os
  .input(z.object({ entryId: z.string().min(1) }).strict())
  .handler(async ({ input }) =>
    entryReadingPositionActionResultSchema.parse(await requestJson(entryReadingPositionPath(input.entryId))),
  );

export const saveEntryPosition = os
  .input(saveEntryReadingPositionRequestSchema.extend({ entryId: z.string().min(1) }))
  .handler(async ({ input }) =>
    entryReadingPositionActionResultSchema.parse(
      await requestJson(entryReadingPositionPath(input.entryId), jsonPut({ progress: input.progress })),
    ),
  );

export const getScopePosition = os
  .input(readingScopeSchema)
  .handler(async ({ input }) =>
    readingScopePositionActionResultSchema.parse(await requestJson(readingScopePositionPath(input))),
  );

export const saveScopePosition = os
  .input(saveReadingScopePositionRequestSchema)
  .handler(async ({ input }) =>
    readingScopePositionActionResultSchema.parse(await requestJson('/api/reading/scope-position', jsonPut(input))),
  );

export const getAnchorWindow = os
  .input(readingAnchorWindowQuerySchema)
  .handler(async ({ input }) =>
    readingAnchorWindowActionResultSchema.parse(await requestJson(readingAnchorWindowPath(input))),
  );

export function readingEntriesPath(query: ReadingEntriesQuery): string {
  const parsed = readingEntriesQuerySchema.parse(query);
  const search = new URLSearchParams({ scope: parsed.scope.kind });
  if (parsed.scope.kind === 'feed') search.set('feedId', parsed.scope.feedId);
  if (parsed.scope.kind === 'folder') search.set('folderId', parsed.scope.folderId);
  search.set('limit', String(parsed.limit));
  if (parsed.cursor !== undefined) search.set('cursor', parsed.cursor);
  for (const tagId of parsed.tagIds ?? []) search.append('tagId', tagId);
  return `/api/reading/entries?${search.toString()}`;
}

export function searchEntriesPath(query: SearchEntriesQuery): string {
  const parsed = searchEntriesQuerySchema.parse(query);
  const search = new URLSearchParams({ query: parsed.query, limit: String(parsed.limit) });
  if (parsed.cursor !== undefined) search.set('cursor', parsed.cursor);
  return `/api/reading/search?${search.toString()}`;
}

export function advancedSearchRequest(query: EntryQueryV1): {
  path: string;
  init: RequestInit;
} {
  const parsed = entryQueryV1Schema.parse(query);
  return { path: '/api/reading/search', init: jsonPost(parsed) };
}

export function readingScopeUnreadCountPath(scope: ReadingScopeCommandScope): string {
  const parsed = readingScopeCommandScopeSchema.parse(scope);
  const search = readingScopeSearchParams(parsed);
  return `/api/reading/scope-unread-count?${search.toString()}`;
}

export function readingCommandPath(entryId: string): string {
  return `/api/reading/entries/${encodeURIComponent(entryId)}/commands`;
}

export function entryReadingPositionPath(entryId: string): string {
  return `/api/reading/entries/${encodeURIComponent(entryId)}/position`;
}

export function readingScopePositionPath(scope: ReadingScope): string {
  return `/api/reading/scope-position?${readingScopeSearchParams(readingScopeSchema.parse(scope)).toString()}`;
}

export function readingAnchorWindowPath(query: ReadingAnchorWindowQuery): string {
  const parsed = readingAnchorWindowQuerySchema.parse(query);
  const search = readingScopeSearchParams(parsed.scope);
  search.set('anchorEntryId', parsed.anchorEntryId);
  search.set('limit', String(parsed.limit));
  return `/api/reading/anchor-window?${search.toString()}`;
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

function jsonPut(body: unknown): RequestInit {
  return { ...jsonPost(body), method: 'PUT' };
}

async function requestJson(path: string, init?: RequestInit): Promise<unknown> {
  const response = await ipcContext.localService.request(path, init);
  return response.json();
}
