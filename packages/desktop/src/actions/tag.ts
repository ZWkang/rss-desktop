import {
  deleteTagResponseSchema,
  entryTagCommandActionResultSchema,
  entryTagBatchCommandSchema,
  entryTagCommandSchema,
  entryTagListActionResultSchema,
  feedDefaultTagBackfillActionResultSchema,
  feedDefaultTagBackfillPreviewActionResultSchema,
  feedDefaultTagBackfillRequestSchema,
  feedDefaultTagCommandActionResultSchema,
  feedDefaultTagCommandSchema,
  feedDefaultTagListActionResultSchema,
  tagActionResultSchema,
  tagListResponseSchema,
  tagMutationResponseSchema,
  type ApiErrorResponse,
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

import { ipc } from '@/ipc/manager';

export class TagActionError extends Error {
  readonly existingTagId: string | undefined;
  readonly currentVersion: number | undefined;
  readonly entryAssignmentCount: number | undefined;
  readonly feedDefaultCount: number | undefined;
  readonly savedSearchReferenceCount: number | undefined;
  readonly ruleReferenceCount: number | undefined;
  readonly feedId: string | undefined;
  readonly tagIds: readonly string[] | undefined;

  constructor(
    readonly code: string,
    message: string,
    readonly requestId: string,
    details: {
      existingTagId?: string;
      currentVersion?: number;
      entryAssignmentCount?: number;
      feedDefaultCount?: number;
      savedSearchReferenceCount?: number;
      ruleReferenceCount?: number;
      feedId?: string;
      tagIds?: readonly string[];
    } = {},
  ) {
    super(message);
    this.name = 'TagActionError';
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

export async function listTags(): Promise<Tag[]> {
  const result = tagActionResultSchema.parse(await ipc.client.tag.listTags());
  return unwrapSuccess(result, tagListResponseSchema).tags;
}

export async function createTag(request: CreateTagRequest): Promise<Tag> {
  const result = tagActionResultSchema.parse(await ipc.client.tag.createTag(request));
  return unwrapSuccess(result, tagMutationResponseSchema).tag;
}

export async function renameTag(tagId: string, request: RenameTagRequest): Promise<Tag> {
  const result = tagActionResultSchema.parse(await ipc.client.tag.renameTag({ tagId, ...request }));
  const tag = unwrapSuccess(result, tagMutationResponseSchema).tag;
  if (tag.id !== tagId) throw new Error('Tag mutation response id does not match the requested Tag');
  return tag;
}

export async function deleteTag(tagId: string, request: DeleteTagRequest): Promise<void> {
  const result = tagActionResultSchema.parse(await ipc.client.tag.deleteTag({ tagId, ...request }));
  const deleted = unwrapSuccess(result, deleteTagResponseSchema);
  if (deleted.tagId !== tagId || deleted.expectedVersion !== request.expectedVersion) {
    throw new Error('Tag delete response identity does not match the request');
  }
}

export async function listEntryTags(entryId: string): Promise<EntryTagItem[]> {
  const result = entryTagListActionResultSchema.parse(await ipc.client.tag.listEntryTags({ entryId }));
  const data = unwrap(result);
  if (data.entryId !== entryId) throw new Error('Entry Tag list response identity does not match the request');
  return data.items;
}

export async function commandEntryTags(
  entryId: string,
  request: EntryTagCommand,
): Promise<EntryTagCommandResponse['data']> {
  const parsed = entryTagCommandSchema.parse(request);
  const result = entryTagCommandActionResultSchema.parse(await ipc.client.tag.commandEntryTags({ entryId, ...parsed }));
  const data = unwrap(result);
  assertEntryTagCommandIdentity(data, [entryId], parsed.tagIds, parsed.command);
  return data;
}

export async function commandEntryTagsBatch(request: EntryTagBatchCommand): Promise<EntryTagCommandResponse['data']> {
  const parsed = entryTagBatchCommandSchema.parse(request);
  const result = entryTagCommandActionResultSchema.parse(await ipc.client.tag.commandEntryTagsBatch(parsed));
  const data = unwrap(result);
  assertEntryTagCommandIdentity(data, parsed.entryIds, parsed.tagIds, parsed.command);
  return data;
}

export async function listFeedDefaultTags(feedId: string): Promise<FeedDefaultTagItem[]> {
  const result = feedDefaultTagListActionResultSchema.parse(await ipc.client.tag.listFeedDefaultTags({ feedId }));
  const data = unwrap(result);
  if (data.feedId !== feedId) throw new Error('Feed default Tag list response identity does not match the request');
  return data.items;
}

export async function commandFeedDefaultTags(
  feedId: string,
  request: FeedDefaultTagCommand,
): Promise<FeedDefaultTagCommandResponse['data']> {
  const parsed = feedDefaultTagCommandSchema.parse(request);
  const result = feedDefaultTagCommandActionResultSchema.parse(
    await ipc.client.tag.commandFeedDefaultTags({ feedId, ...parsed }),
  );
  const data = unwrap(result);
  assertFeedIdentity(data.feedId, data.tagIds, feedId, parsed.tagIds);
  if (data.command !== parsed.command) throw new Error('Feed default Tag response command does not match');
  return data;
}

export async function previewFeedDefaultTagBackfill(
  feedId: string,
  request: FeedDefaultTagBackfillRequest,
): Promise<FeedDefaultTagBackfillPreviewResponse['data']> {
  const parsed = feedDefaultTagBackfillRequestSchema.parse(request);
  const result = feedDefaultTagBackfillPreviewActionResultSchema.parse(
    await ipc.client.tag.previewFeedDefaultTagBackfill({ feedId, ...parsed }),
  );
  const data = unwrap(result);
  assertFeedIdentity(data.feedId, data.tagIds, feedId, parsed.tagIds);
  return data;
}

export async function confirmFeedDefaultTagBackfill(
  feedId: string,
  request: FeedDefaultTagBackfillRequest,
): Promise<FeedDefaultTagBackfillResponse['data']> {
  const parsed = feedDefaultTagBackfillRequestSchema.parse(request);
  const result = feedDefaultTagBackfillActionResultSchema.parse(
    await ipc.client.tag.confirmFeedDefaultTagBackfill({ feedId, ...parsed }),
  );
  const data = unwrap(result);
  assertFeedIdentity(data.feedId, data.tagIds, feedId, parsed.tagIds);
  return data;
}

function unwrapSuccess<T extends { success: true; data: unknown }>(
  result: ReturnType<typeof tagActionResultSchema.parse>,
  schema: { parse: (value: unknown) => T },
): T['data'] {
  if (!result.success) throwActionError(result);
  return schema.parse(result).data;
}

function unwrap<T>(result: { success: true; data: T } | TagFailure): T {
  if (result.success) return result.data;
  throwActionError(result);
}

function throwActionError(result: {
  success: false;
  error: ApiErrorResponse['error'] & {
    existingTagId?: unknown;
    currentVersion?: unknown;
    entryAssignmentCount?: unknown;
    feedDefaultCount?: unknown;
    savedSearchReferenceCount?: unknown;
    ruleReferenceCount?: unknown;
    feedId?: unknown;
    tagIds?: unknown;
  };
}): never {
  throw new TagActionError(result.error.code, result.error.message, result.error.requestId, {
    existingTagId: typeof result.error.existingTagId === 'string' ? result.error.existingTagId : undefined,
    currentVersion: typeof result.error.currentVersion === 'number' ? result.error.currentVersion : undefined,
    entryAssignmentCount:
      typeof result.error.entryAssignmentCount === 'number' ? result.error.entryAssignmentCount : undefined,
    feedDefaultCount: typeof result.error.feedDefaultCount === 'number' ? result.error.feedDefaultCount : undefined,
    savedSearchReferenceCount:
      typeof result.error.savedSearchReferenceCount === 'number' ? result.error.savedSearchReferenceCount : undefined,
    ruleReferenceCount:
      typeof result.error.ruleReferenceCount === 'number' ? result.error.ruleReferenceCount : undefined,
    feedId: typeof result.error.feedId === 'string' ? result.error.feedId : undefined,
    tagIds:
      Array.isArray(result.error.tagIds) && result.error.tagIds.every((tagId) => typeof tagId === 'string')
        ? result.error.tagIds
        : undefined,
  });
}

type TagFailure = {
  success: false;
  error: ApiErrorResponse['error'] & {
    existingTagId?: string;
    currentVersion?: number;
    entryAssignmentCount?: number;
    feedDefaultCount?: number;
    savedSearchReferenceCount?: number;
    ruleReferenceCount?: number;
    feedId?: string;
    tagIds?: string[];
  };
};

function assertEntryTagCommandIdentity(
  data: EntryTagCommandResponse['data'],
  entryIds: readonly string[],
  tagIds: readonly string[],
  command: EntryTagCommand['command'],
): void {
  if (!isSameIdSet(data.entryIds, entryIds) || !isSameOrderedIds(data.tagIds, tagIds) || data.command !== command) {
    throw new Error('Entry Tag response ids do not match the request');
  }
}

function assertFeedIdentity(
  actualFeedId: string,
  actualTagIds: readonly string[],
  expectedFeedId: string,
  expectedTagIds: readonly string[],
): void {
  if (actualFeedId !== expectedFeedId || !isSameOrderedIds(actualTagIds, expectedTagIds)) {
    throw new Error('Feed default Tag response identity does not match the request');
  }
}

function isSameIdSet(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  const expected = new Set(right);
  return left.every((id) => expected.has(id));
}

function isSameOrderedIds(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}
