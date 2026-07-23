import {
  createTagRequestSchema,
  deleteTagRequestSchema,
  entryTagBatchCommandSchema,
  entryTagCommandActionResultSchema,
  entryTagCommandSchema,
  entryTagListActionResultSchema,
  feedDefaultTagBackfillActionResultSchema,
  feedDefaultTagBackfillPreviewActionResultSchema,
  feedDefaultTagBackfillRequestSchema,
  feedDefaultTagCommandActionResultSchema,
  feedDefaultTagCommandSchema,
  feedDefaultTagListActionResultSchema,
  renameTagRequestSchema,
  tagActionResultSchema,
} from '@agent-collab/contracts';
import { os } from '@orpc/server';
import { z } from 'zod';

import { ipcContext } from '../context';

const tagIdInputSchema = z.object({ tagId: z.string().min(1) }).strict();
const entryIdInputSchema = z.object({ entryId: z.string().min(1) }).strict();
const feedIdInputSchema = z.object({ feedId: z.string().min(1) }).strict();

export const listTags = os.handler(async () => tagActionResultSchema.parse(await requestJson(tagPath())));

export const createTag = os
  .input(createTagRequestSchema)
  .handler(async ({ input }) => tagActionResultSchema.parse(await requestJson(tagPath(), jsonRequest('POST', input))));

export const renameTag = os
  .input(renameTagRequestSchema.extend(tagIdInputSchema.shape))
  .handler(async ({ input }) =>
    tagActionResultSchema.parse(
      await requestJson(
        tagPath(input.tagId),
        jsonRequest('PATCH', { name: input.name, expectedVersion: input.expectedVersion }),
      ),
    ),
  );

export const deleteTag = os
  .input(deleteTagRequestSchema.extend(tagIdInputSchema.shape))
  .handler(async ({ input }) =>
    tagActionResultSchema.parse(
      await requestJson(tagPath(input.tagId), jsonRequest('DELETE', { expectedVersion: input.expectedVersion })),
    ),
  );

export const listEntryTags = os
  .input(entryIdInputSchema)
  .handler(async ({ input }) => entryTagListActionResultSchema.parse(await requestJson(entryTagsPath(input.entryId))));

export const commandEntryTags = os
  .input(entryTagCommandSchema.extend(entryIdInputSchema.shape))
  .handler(async ({ input }) =>
    entryTagCommandActionResultSchema.parse(
      await requestJson(
        entryTagsPath(input.entryId, true),
        jsonRequest('POST', { tagIds: input.tagIds, command: input.command }),
      ),
    ),
  );

export const commandEntryTagsBatch = os
  .input(entryTagBatchCommandSchema)
  .handler(async ({ input }) =>
    entryTagCommandActionResultSchema.parse(await requestJson(entryTagBatchCommandPath(), jsonRequest('POST', input))),
  );

export const listFeedDefaultTags = os
  .input(feedIdInputSchema)
  .handler(async ({ input }) =>
    feedDefaultTagListActionResultSchema.parse(await requestJson(feedDefaultTagsPath(input.feedId))),
  );

export const commandFeedDefaultTags = os
  .input(feedDefaultTagCommandSchema.extend(feedIdInputSchema.shape))
  .handler(async ({ input }) =>
    feedDefaultTagCommandActionResultSchema.parse(
      await requestJson(
        feedDefaultTagsPath(input.feedId, true),
        jsonRequest('POST', { tagIds: input.tagIds, command: input.command }),
      ),
    ),
  );

export const previewFeedDefaultTagBackfill = os
  .input(feedDefaultTagBackfillRequestSchema.extend(feedIdInputSchema.shape))
  .handler(async ({ input }) =>
    feedDefaultTagBackfillPreviewActionResultSchema.parse(
      await requestJson(feedDefaultTagBackfillPath(input.feedId, true), jsonRequest('POST', { tagIds: input.tagIds })),
    ),
  );

export const confirmFeedDefaultTagBackfill = os
  .input(feedDefaultTagBackfillRequestSchema.extend(feedIdInputSchema.shape))
  .handler(async ({ input }) =>
    feedDefaultTagBackfillActionResultSchema.parse(
      await requestJson(feedDefaultTagBackfillPath(input.feedId, false), jsonRequest('POST', { tagIds: input.tagIds })),
    ),
  );

export function tagPath(tagId?: string): string {
  return tagId === undefined ? '/api/tags' : `/api/tags/${encodeURIComponent(tagId)}`;
}

export function entryTagsPath(entryId: string, commands = false): string {
  const path = `/api/entries/${encodeURIComponent(entryId)}/tags`;
  return commands ? `${path}/commands` : path;
}

export function entryTagBatchCommandPath(): string {
  return '/api/entries/tags/batch-commands';
}

export function feedDefaultTagsPath(feedId: string, commands = false): string {
  const path = `/api/feeds/${encodeURIComponent(feedId)}/default-tags`;
  return commands ? `${path}/commands` : path;
}

export function feedDefaultTagBackfillPath(feedId: string, preview: boolean): string {
  const path = `/api/feeds/${encodeURIComponent(feedId)}/default-tags/backfill`;
  return preview ? `${path}/preview` : path;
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
