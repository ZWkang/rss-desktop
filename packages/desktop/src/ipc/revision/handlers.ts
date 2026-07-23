import {
  entryRevisionDetailActionResultSchema,
  entryRevisionListQuerySchema,
  entryRevisionPageActionResultSchema,
  type EntryRevisionListQuery,
} from '@agent-collab/contracts';
import { os } from '@orpc/server';
import { z } from 'zod';

import { ipcContext } from '../context';

const revisionListInputSchema = entryRevisionListQuerySchema.extend({ entryId: z.string().min(1) }).strict();
const revisionDetailInputSchema = z
  .object({
    entryId: z.string().min(1),
    revisionId: z.string().min(1),
  })
  .strict();

export const listEntryRevisions = os
  .input(revisionListInputSchema)
  .handler(async ({ input }) =>
    entryRevisionPageActionResultSchema.parse(await requestJson(entryRevisionListPath(input))),
  );

export const getEntryRevision = os
  .input(revisionDetailInputSchema)
  .handler(async ({ input }) =>
    entryRevisionDetailActionResultSchema.parse(
      await requestJson(entryRevisionDetailPath(input.entryId, input.revisionId)),
    ),
  );

export function entryRevisionListPath(input: EntryRevisionListQuery & { entryId: string }): string {
  const parsed = revisionListInputSchema.parse(input);
  const search = new URLSearchParams({ limit: String(parsed.limit) });
  if (parsed.cursor !== undefined) search.set('cursor', parsed.cursor);
  return `/api/entries/${encodeURIComponent(parsed.entryId)}/revisions?${search.toString()}`;
}

export function entryRevisionDetailPath(entryId: string, revisionId: string): string {
  const parsed = revisionDetailInputSchema.parse({ entryId, revisionId });
  return `/api/entries/${encodeURIComponent(parsed.entryId)}/revisions/${encodeURIComponent(parsed.revisionId)}`;
}

async function requestJson(path: string): Promise<unknown> {
  const response = await ipcContext.localService.request(path);
  return response.json();
}
