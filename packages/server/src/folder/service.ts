import {
  createFolderRequestSchema,
  deleteFolderRequestSchema,
  moveFeedToFolderRequestSchema,
  moveFolderRequestSchema,
  renameFolderRequestSchema,
  type CreateFolderRequest,
  type DeleteFolderRequest,
  type FeedFolderAssignment,
  type Folder,
  type MoveFeedToFolderRequest,
  type MoveFolderRequest,
  type RenameFolderRequest,
} from '@agent-collab/contracts';

import { FolderRepositoryError, type FolderRepository, type FolderRepositoryErrorCode } from '../db/folder-repository';

type FolderBlockerCounts = {
  directFeedCount: number;
  directChildFolderCount: number;
};

export type FolderServiceErrorCode = FolderRepositoryErrorCode;

export class FolderServiceError extends Error {
  readonly directFeedCount: number | undefined;
  readonly directChildFolderCount: number | undefined;

  constructor(
    readonly code: FolderServiceErrorCode,
    message: string,
    details?: FolderBlockerCounts,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'FolderServiceError';
    this.directFeedCount = details?.directFeedCount;
    this.directChildFolderCount = details?.directChildFolderCount;
  }
}

export type FolderService = {
  listFolders: () => Folder[];
  createFolder: (request: CreateFolderRequest) => Folder;
  renameFolder: (request: RenameFolderRequest) => Folder;
  moveFolder: (request: MoveFolderRequest) => Folder;
  deleteFolder: (request: DeleteFolderRequest) => { folderId: string };
  moveFeedToFolder: (request: MoveFeedToFolderRequest) => FeedFolderAssignment;
};

export type CreateFolderServiceOptions = {
  repository: FolderRepository;
  now?: () => number;
};

export function createFolderService(options: CreateFolderServiceOptions): FolderService {
  const now = options.now ?? Date.now;

  return {
    listFolders: () => options.repository.listFolders(),
    createFolder: (request) =>
      mapRepositoryOperation(() => options.repository.createFolder(createFolderRequestSchema.parse(request), now())),
    renameFolder: (request) =>
      mapRepositoryOperation(() => options.repository.renameFolder(renameFolderRequestSchema.parse(request))),
    moveFolder: (request) =>
      mapRepositoryOperation(() => options.repository.moveFolder(moveFolderRequestSchema.parse(request))),
    deleteFolder: (request) =>
      mapRepositoryOperation(() => {
        const parsed = deleteFolderRequestSchema.parse(request);
        return options.repository.deleteFolder(parsed.folderId);
      }),
    moveFeedToFolder: (request) =>
      mapRepositoryOperation(() => options.repository.moveFeedToFolder(moveFeedToFolderRequestSchema.parse(request))),
  };
}

function mapRepositoryOperation<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (!(error instanceof FolderRepositoryError)) throw error;
    const details =
      error.code === 'FOLDER_NOT_EMPTY' &&
      error.directFeedCount !== undefined &&
      error.directChildFolderCount !== undefined
        ? {
            directFeedCount: error.directFeedCount,
            directChildFolderCount: error.directChildFolderCount,
          }
        : undefined;
    throw new FolderServiceError(error.code, error.message, details, { cause: error });
  }
}
