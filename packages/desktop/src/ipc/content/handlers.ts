import {
  entryContentDetailActionResultSchema,
  entryContentExtractionActionResultSchema,
} from '@agent-collab/contracts';
import { os } from '@orpc/server';
import { z } from 'zod';

import { ipcContext } from '../context';

const contentInputSchema = z.object({ entryId: z.string().min(1) }).strict();

export const getEntryContent = os
  .input(contentInputSchema)
  .handler(async ({ input }) =>
    entryContentDetailActionResultSchema.parse(await requestJson(entryContentPath(input.entryId))),
  );

export const extractEntryContent = os
  .input(contentInputSchema)
  .handler(async ({ input }) =>
    entryContentExtractionActionResultSchema.parse(
      await requestJson(entryContentExtractionPath(input.entryId), { method: 'POST' }),
    ),
  );

export function entryContentPath(entryId: string): string {
  const parsed = contentInputSchema.parse({ entryId });
  return `/api/entries/${encodeURIComponent(parsed.entryId)}/content`;
}

export function entryContentExtractionPath(entryId: string): string {
  return `${entryContentPath(entryId)}/extraction`;
}

async function requestJson(path: string, init?: RequestInit): Promise<unknown> {
  const response = await ipcContext.localService.request(path, init);
  return response.json();
}
