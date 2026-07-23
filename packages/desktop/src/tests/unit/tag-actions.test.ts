import { beforeEach, describe, expect, test, vi } from 'vitest';

const tagClient = vi.hoisted(() => ({
  commandEntryTags: vi.fn(),
  commandEntryTagsBatch: vi.fn(),
  commandFeedDefaultTags: vi.fn(),
  confirmFeedDefaultTagBackfill: vi.fn(),
  createTag: vi.fn(),
  deleteTag: vi.fn(),
  listEntryTags: vi.fn(),
  listFeedDefaultTags: vi.fn(),
  listTags: vi.fn(),
  previewFeedDefaultTagBackfill: vi.fn(),
  renameTag: vi.fn(),
}));

vi.mock('@/ipc/manager', () => ({ ipc: { client: { tag: tagClient } } }));

import {
  commandEntryTags,
  commandEntryTagsBatch,
  commandFeedDefaultTags,
  confirmFeedDefaultTagBackfill,
  createTag,
  listEntryTags,
  listFeedDefaultTags,
  listTags,
  previewFeedDefaultTagBackfill,
  TagActionError,
} from '@/actions/tag';

const tag = {
  id: 'tag-1',
  name: 'Tech',
  version: 1,
  createdAtMs: 10,
  updatedAtMs: 10,
};

beforeEach(() => vi.clearAllMocks());

describe('Tag renderer actions', () => {
  test('parses successful CRUD/list responses and preserves request-scoped failures', async () => {
    tagClient.listTags.mockResolvedValue({ success: true, data: { tags: [tag] } });
    tagClient.createTag.mockResolvedValue({ success: true, data: { tag } });
    tagClient.listEntryTags.mockResolvedValue({
      success: true,
      data: {
        entryId: 'entry-1',
        items: [
          {
            tag,
            assignment: { entryId: 'entry-1', tagId: tag.id, assignedAtMs: 11 },
          },
        ],
      },
    });
    tagClient.listFeedDefaultTags.mockResolvedValue({
      success: true,
      data: {
        feedId: 'feed-1',
        items: [
          {
            tag,
            defaultTag: { feedId: 'feed-1', tagId: tag.id, createdAtMs: 12 },
          },
        ],
      },
    });
    await expect(listTags()).resolves.toEqual([tag]);
    await expect(listEntryTags('entry-1')).resolves.toHaveLength(1);
    await expect(listFeedDefaultTags('feed-1')).resolves.toHaveLength(1);
    await expect(createTag({ name: 'Tech' })).resolves.toEqual(tag);

    tagClient.listTags.mockResolvedValueOnce({
      success: false,
      error: { code: 'INTERNAL_SERVER_ERROR', message: 'Failed', requestId: 'request-1' },
    });
    const error = await listTags().catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(TagActionError);
    expect(error).toMatchObject({ code: 'INTERNAL_SERVER_ERROR', requestId: 'request-1' });
  });

  test('binds Entry and Tag identity sets before applying command results', async () => {
    const request = { tagIds: ['tag-b', 'tag-a'], command: 'add' as const };
    tagClient.commandEntryTags.mockResolvedValue({
      success: true,
      data: {
        entryIds: ['entry-1'],
        tagIds: ['tag-a', 'tag-b'],
        command: 'add',
        affectedCount: 2,
      },
    });
    await expect(commandEntryTags('entry-1', request)).resolves.toMatchObject({ affectedCount: 2 });
    expect(tagClient.commandEntryTags).toHaveBeenCalledWith({
      entryId: 'entry-1',
      tagIds: ['tag-a', 'tag-b'],
      command: 'add',
    });

    tagClient.commandEntryTags.mockResolvedValueOnce({
      success: true,
      data: {
        entryIds: ['entry-2'],
        tagIds: ['tag-a', 'tag-b'],
        command: 'add',
        affectedCount: 2,
      },
    });
    await expect(commandEntryTags('entry-1', request)).rejects.toThrow('Entry Tag response ids do not match');

    const batch = {
      entryIds: ['entry-1', 'entry-2'],
      tagIds: ['tag-a'],
      command: 'remove' as const,
    };
    tagClient.commandEntryTagsBatch.mockResolvedValue({
      success: true,
      data: { ...batch, affectedCount: 2 },
    });
    await expect(commandEntryTagsBatch(batch)).resolves.toMatchObject({ affectedCount: 2 });
    tagClient.commandEntryTagsBatch.mockResolvedValueOnce({
      success: true,
      data: { ...batch, tagIds: ['tag-b'], affectedCount: 2 },
    });
    await expect(commandEntryTagsBatch(batch)).rejects.toThrow('Entry Tag response ids do not match');
  });

  test('binds Feed defaults and backfill responses to the requested Feed and Tags', async () => {
    tagClient.commandFeedDefaultTags.mockResolvedValue({
      success: true,
      data: { feedId: 'feed-1', tagIds: ['tag-a'], command: 'add', affectedCount: 1 },
    });
    await expect(commandFeedDefaultTags('feed-1', { tagIds: ['tag-a'], command: 'add' })).resolves.toMatchObject({
      affectedCount: 1,
    });

    tagClient.previewFeedDefaultTagBackfill.mockResolvedValue({
      success: true,
      data: {
        feedId: 'feed-2',
        tagIds: ['tag-a'],
        candidateEntryCount: 1,
        candidateAssignmentCount: 1,
      },
    });
    await expect(previewFeedDefaultTagBackfill('feed-1', { tagIds: ['tag-a'] })).rejects.toThrow(
      'Feed default Tag response identity does not match',
    );

    tagClient.confirmFeedDefaultTagBackfill.mockResolvedValueOnce({
      success: false,
      error: {
        code: 'FEED_DEFAULT_TAG_CONFLICT',
        message: 'Default changed',
        requestId: 'request-backfill',
        feedId: 'feed-1',
        tagIds: ['tag-a'],
      },
    });
    await expect(confirmFeedDefaultTagBackfill('feed-1', { tagIds: ['tag-a'] })).rejects.toMatchObject({
      code: 'FEED_DEFAULT_TAG_CONFLICT',
      requestId: 'request-backfill',
      feedId: 'feed-1',
      tagIds: ['tag-a'],
    });

    tagClient.confirmFeedDefaultTagBackfill.mockResolvedValueOnce({
      success: false,
      error: {
        code: 'FEED_DEFAULT_TAG_CONFLICT',
        message: 'Malformed conflict',
        requestId: 'request-malformed',
      },
    });
    const malformed = await confirmFeedDefaultTagBackfill('feed-1', { tagIds: ['tag-a'] }).catch(
      (reason: unknown) => reason,
    );
    expect(malformed).not.toBeInstanceOf(TagActionError);
  });
});
