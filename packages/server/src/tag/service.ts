import { randomUUID } from 'node:crypto';

import {
  createTagRequestSchema,
  deleteTagRequestSchema,
  entryTagBatchCommandSchema,
  entryTagCommandSchema,
  feedDefaultTagBackfillRequestSchema,
  feedDefaultTagCommandSchema,
  renameTagRequestSchema,
  type CreateTagRequest,
  type DeleteTagRequest,
  type EntryTagBatchCommand,
  type EntryTagCommand,
  type EntryTagCommandResponse,
  type EntryTagItem,
  type FeedDefaultTagBackfillPreviewResponse,
  type FeedDefaultTagBackfillRequest,
  type FeedDefaultTagBackfillResponse,
  type FeedDefaultTagCommand,
  type FeedDefaultTagCommandResponse,
  type FeedDefaultTagItem,
  type RenameTagRequest,
  type Tag,
} from '@agent-collab/contracts';

import {
  TagRepositoryError,
  type TagRepository,
  type TagRepositoryErrorCode,
  type TagRepositoryErrorDetails,
} from '../db/tag-repository';
import { normalizeTagName } from './normalize';

export type TagServiceErrorCode = TagRepositoryErrorCode | 'INVALID_REQUEST';

export class TagServiceError extends Error {
  readonly existingTagId: string | undefined;
  readonly currentVersion: number | undefined;
  readonly entryAssignmentCount: number | undefined;
  readonly feedDefaultCount: number | undefined;
  readonly savedSearchReferenceCount: number | undefined;
  readonly ruleReferenceCount: number | undefined;
  readonly feedId: string | undefined;
  readonly tagIds: readonly string[] | undefined;

  constructor(
    readonly code: TagServiceErrorCode,
    message: string,
    details: TagRepositoryErrorDetails = {},
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'TagServiceError';
    this.existingTagId = details.existingTagId;
    this.currentVersion = details.currentVersion;
    this.entryAssignmentCount = details.entryAssignmentCount;
    this.feedDefaultCount = details.feedDefaultCount;
    this.savedSearchReferenceCount = details.savedSearchReferenceCount;
    this.ruleReferenceCount = details.ruleReferenceCount;
    this.feedId = details.feedId;
    this.tagIds = details.tagIds;
  }
}

export type TagService = {
  listTags: () => { tags: Tag[] };
  createTag: (request: CreateTagRequest) => { tag: Tag };
  renameTag: (tagId: string, request: RenameTagRequest) => { tag: Tag };
  deleteTag: (tagId: string, request: DeleteTagRequest) => { tagId: string; expectedVersion: number };
  listEntryTags: (entryId: string) => { entryId: string; items: EntryTagItem[] };
  commandEntryTags: (entryId: string, request: EntryTagCommand) => EntryTagCommandResponse['data'];
  commandEntryTagsBatch: (request: EntryTagBatchCommand) => EntryTagCommandResponse['data'];
  listFeedDefaultTags: (feedId: string) => { feedId: string; items: FeedDefaultTagItem[] };
  commandFeedDefaultTags: (feedId: string, request: FeedDefaultTagCommand) => FeedDefaultTagCommandResponse['data'];
  previewFeedDefaultTagBackfill: (
    feedId: string,
    request: FeedDefaultTagBackfillRequest,
  ) => FeedDefaultTagBackfillPreviewResponse['data'];
  confirmFeedDefaultTagBackfill: (
    feedId: string,
    request: FeedDefaultTagBackfillRequest,
  ) => FeedDefaultTagBackfillResponse['data'];
};

export type CreateTagServiceOptions = {
  repository: TagRepository;
  createId?: () => string;
  now?: () => number;
};

export function createTagService(options: CreateTagServiceOptions): TagService {
  const createId = options.createId ?? randomUUID;
  const now = options.now ?? Date.now;

  return {
    listTags: () => ({ tags: options.repository.listTags() }),
    createTag: (request) =>
      mapRepositoryOperation(() => {
        const parsed = createTagRequestSchema.parse(request);
        const normalized = normalizeRequestName(parsed.name);
        return {
          tag: options.repository.createTag({
            id: createId(),
            ...normalized,
            nowMs: now(),
          }),
        };
      }),
    renameTag: (tagId, request) =>
      mapRepositoryOperation(() => {
        const parsed = renameTagRequestSchema.parse(request);
        const normalized = normalizeRequestName(parsed.name);
        return {
          tag: options.repository.renameTag({
            tagId,
            ...normalized,
            expectedVersion: parsed.expectedVersion,
            nowMs: now(),
          }),
        };
      }),
    deleteTag: (tagId, request) =>
      mapRepositoryOperation(() => {
        const parsed = deleteTagRequestSchema.parse(request);
        return options.repository.deleteTag(tagId, parsed.expectedVersion);
      }),
    listEntryTags: (entryId) => mapRepositoryOperation(() => options.repository.listEntryTags(entryId)),
    commandEntryTags: (entryId, request) =>
      mapRepositoryOperation(() => {
        const parsed = entryTagCommandSchema.parse(request);
        return options.repository.commandEntryTags({
          entryIds: [entryId],
          tagIds: parsed.tagIds,
          command: parsed.command,
          nowMs: now(),
        });
      }),
    commandEntryTagsBatch: (request) =>
      mapRepositoryOperation(() => {
        const parsed = entryTagBatchCommandSchema.parse(request);
        return options.repository.commandEntryTags({ ...parsed, nowMs: now() });
      }),
    listFeedDefaultTags: (feedId) => mapRepositoryOperation(() => options.repository.listFeedDefaultTags(feedId)),
    commandFeedDefaultTags: (feedId, request) =>
      mapRepositoryOperation(() => {
        const parsed = feedDefaultTagCommandSchema.parse(request);
        return options.repository.commandFeedDefaultTags({ feedId, ...parsed, nowMs: now() });
      }),
    previewFeedDefaultTagBackfill: (feedId, request) =>
      mapRepositoryOperation(() => {
        const parsed = feedDefaultTagBackfillRequestSchema.parse(request);
        return options.repository.previewFeedDefaultTagBackfill(feedId, parsed.tagIds);
      }),
    confirmFeedDefaultTagBackfill: (feedId, request) =>
      mapRepositoryOperation(() => {
        const parsed = feedDefaultTagBackfillRequestSchema.parse(request);
        return options.repository.confirmFeedDefaultTagBackfill(feedId, parsed.tagIds, now());
      }),
  };
}

function normalizeRequestName(name: string): { name: string; normalizedName: string } {
  try {
    return normalizeTagName(name);
  } catch (error) {
    throw new TagServiceError(
      'INVALID_REQUEST',
      error instanceof Error ? error.message : 'Invalid Tag name',
      {},
      {
        cause: error,
      },
    );
  }
}

function mapRepositoryOperation<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (!(error instanceof TagRepositoryError)) throw error;
    throw new TagServiceError(
      error.code,
      error.message,
      {
        existingTagId: error.existingTagId,
        currentVersion: error.currentVersion,
        entryAssignmentCount: error.entryAssignmentCount,
        feedDefaultCount: error.feedDefaultCount,
        savedSearchReferenceCount: error.savedSearchReferenceCount,
        ruleReferenceCount: error.ruleReferenceCount,
        feedId: error.feedId,
        tagIds: error.tagIds,
      },
      { cause: error },
    );
  }
}
