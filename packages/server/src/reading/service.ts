import {
  readingBatchCommandRequestSchema,
  readingEntriesQuerySchema,
  readingEntryCommandSchema,
  readingScopeCommandRequestSchema,
  readingScopeCommandScopeSchema,
  type ReadingCounts,
  type ReadingBatchCommandRequest,
  type ReadingBatchCommandResponse,
  type ReadingEntriesQuery,
  type ReadingEntriesResponse,
  type ReadingEntryCommand,
  type ReadingEntryCommandResponse,
  type ReadingScopeCommandScope,
  type ReadingScopeCommandPreviewResponse,
  type ReadingScopeCommandRequest,
  type ReadingScopeCommandResponse,
  type ReadingScopeUnreadCountResponse,
} from '@agent-collab/contracts';

import { ReadingRepositoryError, type ReadingRepository } from '../db/reading-repository';

export type ReadingServiceErrorCode = 'ENTRY_NOT_FOUND' | 'FOLDER_NOT_FOUND' | 'INVALID_REQUEST';

export class ReadingServiceError extends Error {
  constructor(
    readonly code: ReadingServiceErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'ReadingServiceError';
  }
}

export type ReadingService = {
  listEntries: (query: ReadingEntriesQuery) => ReadingEntriesResponse['data'];
  getCounts: () => ReadingCounts;
  command: (entryId: string, request: ReadingEntryCommand) => ReadingEntryCommandResponse['data'];
  commandBatch: (request: ReadingBatchCommandRequest) => ReadingBatchCommandResponse['data'];
  getScopeUnreadCount: (scope: ReadingScopeCommandScope) => ReadingScopeUnreadCountResponse['data'];
  previewScopeCommand: (request: ReadingScopeCommandRequest) => ReadingScopeCommandPreviewResponse['data'];
  commandScope: (request: ReadingScopeCommandRequest) => ReadingScopeCommandResponse['data'];
};

export type CreateReadingServiceOptions = {
  repository: ReadingRepository;
  now?: () => number;
};

export function createReadingService(options: CreateReadingServiceOptions): ReadingService {
  const now = options.now ?? Date.now;
  return {
    listEntries: (query) => {
      try {
        return options.repository.listEntries(readingEntriesQuerySchema.parse(query));
      } catch (error) {
        throw mapRepositoryError(error);
      }
    },
    getCounts: () => options.repository.getCounts(),
    command: (entryId, request) => {
      const parsed = readingEntryCommandSchema.parse(request);
      try {
        return options.repository.setReadState(entryId, parsed.command, now());
      } catch (error) {
        throw mapRepositoryError(error);
      }
    },
    commandBatch: (request) => {
      const parsed = readingBatchCommandRequestSchema.parse(request);
      try {
        return options.repository.commandBatch(parsed, now());
      } catch (error) {
        throw mapRepositoryError(error);
      }
    },
    getScopeUnreadCount: (scope) => {
      const parsed = readingScopeCommandScopeSchema.parse(scope);
      try {
        return options.repository.getScopeUnreadCount(parsed);
      } catch (error) {
        throw mapRepositoryError(error);
      }
    },
    previewScopeCommand: (request) => {
      const parsed = readingScopeCommandRequestSchema.parse(request);
      try {
        return options.repository.previewScopeCommand(parsed);
      } catch (error) {
        throw mapRepositoryError(error);
      }
    },
    commandScope: (request) => {
      const parsed = readingScopeCommandRequestSchema.parse(request);
      try {
        return options.repository.commandScope(parsed, now());
      } catch (error) {
        throw mapRepositoryError(error);
      }
    },
  };
}

function mapRepositoryError(error: unknown): unknown {
  if (!(error instanceof ReadingRepositoryError)) return error;
  switch (error.code) {
    case 'ENTRY_NOT_FOUND':
      return new ReadingServiceError('ENTRY_NOT_FOUND', error.message, { cause: error });
    case 'FOLDER_NOT_FOUND':
      return new ReadingServiceError('FOLDER_NOT_FOUND', error.message, { cause: error });
    case 'INVALID_READING_CURSOR':
      return new ReadingServiceError('INVALID_REQUEST', error.message, { cause: error });
    case 'READING_STATE_MISSING':
      return error;
  }
}
