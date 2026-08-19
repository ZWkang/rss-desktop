import {
  agentRequestIdSchema,
  readingAnchorWindowQuerySchema,
  readingBatchCommandRequestSchema,
  readingEntriesQuerySchema,
  readingEntryCommandSchema,
  readingScopeCommandRequestSchema,
  readingScopeCommandScopeSchema,
  readingScopeSchema,
  saveEntryReadingPositionRequestSchema,
  saveReadingScopePositionRequestSchema,
  type EntryReadingPosition,
  type ReadingAnchorWindow,
  type ReadingAnchorWindowQuery,
  type ReadingCounts,
  type ReadingBatchCommandRequest,
  type ReadingBatchCommandResponse,
  type ReadingEntriesQuery,
  type ReadingEntriesResponse,
  type ReadingEntryCommand,
  type ReadingEntryCommandResponse,
  type ReadingScope,
  type ReadingScopeCommandScope,
  type ReadingScopeCommandPreviewResponse,
  type ReadingScopeCommandRequest,
  type ReadingScopeCommandResponse,
  type ReadingScopePosition,
  type ReadingScopeUnreadCountResponse,
  type SaveEntryReadingPositionRequest,
  type SaveReadingScopePositionRequest,
} from '@agent-collab/contracts';

import { ReadingRepositoryError, type ReadingRepository } from '../db/reading-repository';
import { createBusinessEventBus, type BusinessEventBus } from '../events/business-event-bus';

export type ReadingServiceErrorCode =
  'ENTRY_NOT_FOUND' | 'FEED_NOT_FOUND' | 'FOLDER_NOT_FOUND' | 'INVALID_REQUEST' | 'TAG_NOT_FOUND';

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
  eventBus: BusinessEventBus;
  listEntries: (query: ReadingEntriesQuery) => ReadingEntriesResponse['data'];
  getCounts: () => ReadingCounts;
  command: (
    entryId: string,
    request: ReadingEntryCommand,
    context: ReadingMutationContext,
  ) => ReadingEntryCommandResponse['data'];
  commandBatch: (
    request: ReadingBatchCommandRequest,
    context: ReadingMutationContext,
  ) => ReadingBatchCommandResponse['data'];
  getScopeUnreadCount: (scope: ReadingScopeCommandScope) => ReadingScopeUnreadCountResponse['data'];
  previewScopeCommand: (request: ReadingScopeCommandRequest) => ReadingScopeCommandPreviewResponse['data'];
  commandScope: (
    request: ReadingScopeCommandRequest,
    context: ReadingMutationContext,
  ) => ReadingScopeCommandResponse['data'];
  getEntryReadingPosition: (entryId: string) => EntryReadingPosition | null;
  saveEntryReadingPosition: (entryId: string, request: SaveEntryReadingPositionRequest) => EntryReadingPosition;
  getReadingScopePosition: (scope: ReadingScope) => ReadingScopePosition | null;
  saveReadingScopePosition: (request: SaveReadingScopePositionRequest) => ReadingScopePosition;
  getReadingAnchorWindow: (query: ReadingAnchorWindowQuery) => ReadingAnchorWindow;
};

export type CreateReadingServiceOptions = {
  repository: ReadingRepository;
  eventBus?: BusinessEventBus;
  now?: () => number;
};

export type ReadingMutationContext = {
  requestId: string;
};

export function createReadingService(options: CreateReadingServiceOptions): ReadingService {
  const now = options.now ?? Date.now;
  const eventBus = options.eventBus ?? createBusinessEventBus();
  return {
    eventBus,
    listEntries: (query) => {
      try {
        return options.repository.listEntries(readingEntriesQuerySchema.parse(query));
      } catch (error) {
        throw mapRepositoryError(error);
      }
    },
    getCounts: () => options.repository.getCounts(),
    command: (entryId, request, context) => {
      const parsed = readingEntryCommandSchema.parse(request);
      const requestId = agentRequestIdSchema.parse(context.requestId);
      try {
        const result = options.repository.setReadState(entryId, parsed.command, now());
        eventBus.publish({
          kind: 'reading.entries-changed',
          requestId,
          change: { type: 'entry', entryId, command: parsed.command, result },
        });
        return result;
      } catch (error) {
        throw mapRepositoryError(error);
      }
    },
    commandBatch: (request, context) => {
      const parsed = readingBatchCommandRequestSchema.parse(request);
      const requestId = agentRequestIdSchema.parse(context.requestId);
      try {
        const result = options.repository.commandBatch(parsed, now());
        eventBus.publish({
          kind: 'reading.entries-changed',
          requestId,
          change: {
            type: 'batch',
            entryIds: parsed.entryIds,
            command: parsed.command,
            result,
          },
        });
        return result;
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
    commandScope: (request, context) => {
      const parsed = readingScopeCommandRequestSchema.parse(request);
      const requestId = agentRequestIdSchema.parse(context.requestId);
      try {
        const committedAtMs = now();
        const result = options.repository.commandScope(parsed, committedAtMs);
        eventBus.publish({
          kind: 'reading.scope-changed',
          requestId,
          change: { scope: parsed.scope, command: parsed.command, committedAtMs, result },
        });
        return result;
      } catch (error) {
        throw mapRepositoryError(error);
      }
    },
    getEntryReadingPosition: (entryId) => {
      try {
        return options.repository.getEntryReadingPosition(entryId);
      } catch (error) {
        throw mapRepositoryError(error);
      }
    },
    saveEntryReadingPosition: (entryId, request) => {
      const parsed = saveEntryReadingPositionRequestSchema.parse(request);
      try {
        return options.repository.saveEntryReadingPosition(entryId, parsed.progress, now());
      } catch (error) {
        throw mapRepositoryError(error);
      }
    },
    getReadingScopePosition: (scope) => {
      const parsed = readingScopeSchema.parse(scope);
      try {
        return options.repository.getReadingScopePosition(parsed);
      } catch (error) {
        throw mapRepositoryError(error);
      }
    },
    saveReadingScopePosition: (request) => {
      const parsed = saveReadingScopePositionRequestSchema.parse(request);
      try {
        return options.repository.saveReadingScopePosition(parsed.scope, parsed.anchorEntryId, now());
      } catch (error) {
        throw mapRepositoryError(error);
      }
    },
    getReadingAnchorWindow: (query) => {
      const parsed = readingAnchorWindowQuerySchema.parse(query);
      try {
        return options.repository.getReadingAnchorWindow(parsed);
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
    case 'FEED_NOT_FOUND':
      return new ReadingServiceError('FEED_NOT_FOUND', error.message, { cause: error });
    case 'FOLDER_NOT_FOUND':
      return new ReadingServiceError('FOLDER_NOT_FOUND', error.message, { cause: error });
    case 'INVALID_READING_CURSOR':
      return new ReadingServiceError('INVALID_REQUEST', error.message, { cause: error });
    case 'TAG_NOT_FOUND':
      return new ReadingServiceError('TAG_NOT_FOUND', error.message, { cause: error });
    case 'READING_STATE_MISSING':
      return error;
  }
}
