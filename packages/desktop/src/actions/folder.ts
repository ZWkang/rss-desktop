import {
  deleteFolderActionResultSchema,
  folderListActionResultSchema,
  folderMutationActionResultSchema,
  moveFeedToFolderActionResultSchema,
  type CreateFolderRequest,
  type DeleteFolderRequest,
  type DeleteFolderResponse,
  type Folder,
  type MoveFeedToFolderRequest,
  type MoveFeedToFolderResponse,
  type MoveFolderRequest,
  type RenameFolderRequest,
} from '@agent-collab/contracts';

import { ipc } from '@/ipc/manager';

export class FolderActionError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly requestId: string,
    readonly directFeedCount?: number,
    readonly directChildFolderCount?: number,
  ) {
    super(message);
    this.name = 'FolderActionError';
  }
}

export async function listFolders(): Promise<Folder[]> {
  return unwrap(folderListActionResultSchema.parse(await ipc.client.folder.listFolders())).folders;
}

export async function createFolder(request: CreateFolderRequest): Promise<Folder> {
  return unwrap(folderMutationActionResultSchema.parse(await ipc.client.folder.createFolder(request))).folder;
}

export async function renameFolder(request: RenameFolderRequest): Promise<Folder> {
  return unwrap(folderMutationActionResultSchema.parse(await ipc.client.folder.renameFolder(request))).folder;
}

export async function moveFolder(request: MoveFolderRequest): Promise<Folder> {
  return unwrap(folderMutationActionResultSchema.parse(await ipc.client.folder.moveFolder(request))).folder;
}

export async function deleteFolder(request: DeleteFolderRequest): Promise<DeleteFolderResponse['data']> {
  return unwrap(deleteFolderActionResultSchema.parse(await ipc.client.folder.deleteFolder(request)));
}

export async function moveFeedToFolder(
  request: MoveFeedToFolderRequest,
): Promise<MoveFeedToFolderResponse['data']['assignment']> {
  return unwrap(moveFeedToFolderActionResultSchema.parse(await ipc.client.folder.moveFeedToFolder(request))).assignment;
}

function unwrap<T>(result: { success: true; data: T } | { success: false; error: ErrorPayload }): T {
  if (result.success) return result.data;
  throw new FolderActionError(
    result.error.code,
    result.error.message,
    result.error.requestId,
    'directFeedCount' in result.error ? result.error.directFeedCount : undefined,
    'directChildFolderCount' in result.error ? result.error.directChildFolderCount : undefined,
  );
}

type ErrorPayload = {
  code: string;
  message: string;
  requestId: string;
  directFeedCount?: number;
  directChildFolderCount?: number;
};
