import {
  createFolderRequestSchema,
  deleteFolderActionResultSchema,
  deleteFolderRequestSchema,
  folderListActionResultSchema,
  folderMutationActionResultSchema,
  moveFeedToFolderActionResultSchema,
  moveFeedToFolderRequestSchema,
  moveFolderRequestSchema,
  renameFolderRequestSchema,
} from '@agent-collab/contracts';
import { os } from '@orpc/server';

import { ipcContext } from '../context';

export const listFolders = os.handler(async () => folderListActionResultSchema.parse(await requestJson(folderPath())));

export const createFolder = os.input(createFolderRequestSchema).handler(async ({ input }) =>
  folderMutationActionResultSchema.parse(
    await requestJson(folderPath(), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    }),
  ),
);

export const renameFolder = os.input(renameFolderRequestSchema).handler(async ({ input }) =>
  folderMutationActionResultSchema.parse(
    await requestJson(folderPath(input.folderId), {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: input.name }),
    }),
  ),
);

export const moveFolder = os.input(moveFolderRequestSchema).handler(async ({ input }) =>
  folderMutationActionResultSchema.parse(
    await requestJson(folderPath(input.folderId), {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ parentId: input.parentId }),
    }),
  ),
);

export const deleteFolder = os.input(deleteFolderRequestSchema).handler(async ({ input }) =>
  deleteFolderActionResultSchema.parse(
    await requestJson(folderPath(input.folderId), {
      method: 'DELETE',
    }),
  ),
);

export const moveFeedToFolder = os.input(moveFeedToFolderRequestSchema).handler(async ({ input }) =>
  moveFeedToFolderActionResultSchema.parse(
    await requestJson(feedFolderPath(input.feedId), {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ folderId: input.folderId }),
    }),
  ),
);

export function folderPath(folderId?: string): string {
  return folderId === undefined ? '/api/folders' : `/api/folders/${encodeURIComponent(folderId)}`;
}

export function feedFolderPath(feedId: string): string {
  return `/api/feeds/${encodeURIComponent(feedId)}/folder`;
}

async function requestJson(path: string, init?: RequestInit): Promise<unknown> {
  const response = await ipcContext.localService.request(path, init);
  return response.json();
}
