import { describe, expect, test } from 'bun:test';

import {
  createTagRequestSchema,
  deleteTagRequestSchema,
  entryTagBatchCommandSchema,
  entryTagCommandResponseSchema,
  entryTagCommandSchema,
  entryTagListResponseSchema,
  feedDefaultTagBackfillResponseSchema,
  feedDefaultTagBackfillPreviewResponseSchema,
  feedDefaultTagBackfillRequestSchema,
  feedDefaultTagCommandResponseSchema,
  feedDefaultTagCommandSchema,
  feedDefaultTagListResponseSchema,
  readingEntriesQuerySchema,
  renameTagRequestSchema,
  tagActionResultSchema,
  tagInUseErrorResponseSchema,
  tagListResponseSchema,
  tagNameConflictErrorResponseSchema,
  tagSchema,
} from './index';

const tag = {
  id: 'tag-1',
  name: '技术 阅读',
  version: 1,
  createdAtMs: 10,
  updatedAtMs: 10,
};

describe('tag contracts', () => {
  test('parses strict domain objects and validates relationship ownership', () => {
    expect(tagSchema.parse(tag)).toEqual(tag);
    expect(() => tagSchema.parse({ ...tag, version: 0 })).toThrow();
    expect(() => tagSchema.parse({ ...tag, updatedAtMs: -1 })).toThrow();
    expect(() => tagSchema.parse({ ...tag, normalizedName: '技术 阅读' })).toThrow();

    expect(
      entryTagListResponseSchema.parse({
        success: true,
        data: {
          entryId: 'entry-1',
          items: [{ tag, assignment: { entryId: 'entry-1', tagId: tag.id, assignedAtMs: 20 } }],
        },
      }).data.items,
    ).toHaveLength(1);
    expect(() =>
      entryTagListResponseSchema.parse({
        success: true,
        data: {
          entryId: 'entry-1',
          items: [{ tag, assignment: { entryId: 'entry-2', tagId: tag.id, assignedAtMs: 20 } }],
        },
      }),
    ).toThrow();
    expect(() =>
      entryTagListResponseSchema.parse({
        success: true,
        data: {
          entryId: 'entry-1',
          items: [{ tag, assignment: { entryId: 'entry-1', tagId: 'tag-2', assignedAtMs: 20 } }],
        },
      }),
    ).toThrow();

    expect(
      feedDefaultTagListResponseSchema.parse({
        success: true,
        data: {
          feedId: 'feed-1',
          items: [{ tag, defaultTag: { feedId: 'feed-1', tagId: tag.id, createdAtMs: 20 } }],
        },
      }).data.items,
    ).toHaveLength(1);
    expect(() =>
      feedDefaultTagListResponseSchema.parse({
        success: true,
        data: {
          feedId: 'feed-1',
          items: [{ tag, defaultTag: { feedId: 'feed-2', tagId: tag.id, createdAtMs: 20 } }],
        },
      }),
    ).toThrow();
  });

  test('keeps tag name normalization server-owned while rejecting unknown request fields', () => {
    expect(createTagRequestSchema.parse({ name: '  Ｔｅｃｈ　News  ' })).toEqual({
      name: '  Ｔｅｃｈ　News  ',
    });
    expect(renameTagRequestSchema.parse({ name: 'Tech', expectedVersion: 2 })).toEqual({
      name: 'Tech',
      expectedVersion: 2,
    });
    expect(deleteTagRequestSchema.parse({ expectedVersion: 2 })).toEqual({ expectedVersion: 2 });
    expect(() => createTagRequestSchema.parse({ name: '' })).toThrow();
    expect(() => createTagRequestSchema.parse({ name: 'Tech', normalizedName: 'tech' })).toThrow();
    expect(() => renameTagRequestSchema.parse({ name: 'Tech', expectedVersion: 0 })).toThrow();
    expect(() => deleteTagRequestSchema.parse({ expectedVersion: 1, force: true })).toThrow();
  });

  test('canonicalizes tag ids once and rejects empty or duplicate explicit commands', () => {
    expect(entryTagCommandSchema.parse({ tagIds: ['tag-z', 'tag-a'], command: 'add' })).toEqual({
      tagIds: ['tag-a', 'tag-z'],
      command: 'add',
    });
    expect(
      entryTagBatchCommandSchema.parse({
        entryIds: ['entry-2', 'entry-1'],
        tagIds: ['tag-z', 'tag-a'],
        command: 'remove',
      }),
    ).toEqual({
      entryIds: ['entry-2', 'entry-1'],
      tagIds: ['tag-a', 'tag-z'],
      command: 'remove',
    });
    expect(feedDefaultTagCommandSchema.parse({ tagIds: ['tag-2', 'tag-1'], command: 'add' }).tagIds).toEqual([
      'tag-1',
      'tag-2',
    ]);
    expect(feedDefaultTagBackfillRequestSchema.parse({ tagIds: ['tag-b', 'tag-a'] }).tagIds).toEqual([
      'tag-a',
      'tag-b',
    ]);

    for (const schema of [entryTagCommandSchema, feedDefaultTagCommandSchema]) {
      expect(() => schema.parse({ tagIds: [], command: 'add' })).toThrow();
      expect(() => schema.parse({ tagIds: ['tag-1', 'tag-1'], command: 'add' })).toThrow();
    }
    expect(() => entryTagBatchCommandSchema.parse({ entryIds: [], tagIds: ['tag-1'], command: 'add' })).toThrow();
    expect(() =>
      entryTagBatchCommandSchema.parse({
        entryIds: ['entry-1', 'entry-1'],
        tagIds: ['tag-1'],
        command: 'add',
      }),
    ).toThrow();
  });

  test('binds command and backfill success to canonical request identities and real counts', () => {
    expect(
      entryTagCommandResponseSchema.parse({
        success: true,
        data: {
          entryIds: ['entry-1'],
          tagIds: ['tag-1', 'tag-2'],
          command: 'add',
          affectedCount: 2,
        },
      }).data,
    ).toEqual({
      entryIds: ['entry-1'],
      tagIds: ['tag-1', 'tag-2'],
      command: 'add',
      affectedCount: 2,
    });
    expect(() =>
      entryTagCommandResponseSchema.parse({
        success: true,
        data: {
          entryIds: ['entry-1'],
          tagIds: ['tag-2', 'tag-1'],
          command: 'add',
          affectedCount: 2,
        },
      }),
    ).toThrow();
    expect(() =>
      entryTagCommandResponseSchema.parse({
        success: true,
        data: {
          entryIds: ['entry-1'],
          tagIds: ['tag-1'],
          command: 'add',
          affectedCount: 2,
        },
      }),
    ).toThrow();
    expect(
      feedDefaultTagCommandResponseSchema.parse({
        success: true,
        data: { feedId: 'feed-1', tagIds: ['tag-1'], command: 'remove', affectedCount: 1 },
      }).data.feedId,
    ).toBe('feed-1');

    expect(
      feedDefaultTagBackfillPreviewResponseSchema.parse({
        success: true,
        data: {
          feedId: 'feed-1',
          tagIds: ['tag-1', 'tag-2'],
          candidateEntryCount: 3,
          candidateAssignmentCount: 5,
        },
      }).data,
    ).toEqual({
      feedId: 'feed-1',
      tagIds: ['tag-1', 'tag-2'],
      candidateEntryCount: 3,
      candidateAssignmentCount: 5,
    });
    expect(() =>
      feedDefaultTagBackfillPreviewResponseSchema.parse({
        success: true,
        data: {
          feedId: 'feed-1',
          tagIds: ['tag-1', 'tag-2'],
          candidateEntryCount: 3,
          candidateAssignmentCount: 7,
        },
      }),
    ).toThrow();
    expect(
      feedDefaultTagBackfillResponseSchema.parse({
        success: true,
        data: {
          feedId: 'feed-1',
          tagIds: ['tag-1'],
          affectedEntryCount: 0,
          affectedAssignmentCount: 0,
        },
      }).data.affectedAssignmentCount,
    ).toBe(0);
    expect(() =>
      feedDefaultTagBackfillResponseSchema.parse({
        success: true,
        data: {
          feedId: 'feed-1',
          tagIds: ['tag-1', 'tag-2'],
          affectedEntryCount: 2,
          affectedAssignmentCount: 1,
        },
      }),
    ).toThrow();
  });

  test('parses list/action results and rejects malformed typed errors', () => {
    expect(tagListResponseSchema.parse({ success: true, data: { tags: [tag] } }).data.tags).toEqual([tag]);
    expect(
      tagActionResultSchema.parse({
        success: false,
        error: {
          code: 'TAG_NAME_CONFLICT',
          message: 'Tag name already exists',
          requestId: 'request-1',
          existingTagId: 'tag-1',
        },
      }).success,
    ).toBe(false);
    expect(
      tagNameConflictErrorResponseSchema.safeParse({
        success: false,
        error: {
          code: 'TAG_NAME_CONFLICT',
          message: 'Tag name already exists',
          requestId: 'request-1',
        },
      }).success,
    ).toBe(false);
    expect(
      tagActionResultSchema.safeParse({
        success: false,
        error: {
          code: 'TAG_NAME_CONFLICT',
          message: 'Tag name already exists',
          requestId: 'request-1',
        },
      }).success,
    ).toBe(false);
    expect(
      tagInUseErrorResponseSchema.parse({
        success: false,
        error: {
          code: 'TAG_IN_USE',
          message: 'Tag is still referenced',
          requestId: 'request-2',
          entryAssignmentCount: 2,
          feedDefaultCount: 1,
          savedSearchReferenceCount: 1,
          ruleReferenceCount: 1,
        },
      }).error.feedDefaultCount,
    ).toBe(1);
  });

  test('adds only canonical AND tag ids to reading pages', () => {
    expect(
      readingEntriesQuerySchema.parse({
        scope: { kind: 'folder', folderId: 'folder-1' },
        tagIds: ['tag-z', 'tag-a'],
      }),
    ).toEqual({
      scope: { kind: 'folder', folderId: 'folder-1' },
      limit: 50,
      tagIds: ['tag-a', 'tag-z'],
    });
    expect(() => readingEntriesQuerySchema.parse({ scope: { kind: 'inbox' }, tagIds: [] })).toThrow();
    expect(() => readingEntriesQuerySchema.parse({ scope: { kind: 'inbox' }, tagIds: ['tag-1', 'tag-1'] })).toThrow();
    expect(() =>
      readingEntriesQuerySchema.parse({ scope: { kind: 'inbox' }, tagIds: ['tag-1'], matchMode: 'or' }),
    ).toThrow();
  });
});
