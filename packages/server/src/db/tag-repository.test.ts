import type { Entry, Feed } from '@agent-collab/contracts';
import { afterEach, describe, expect, test } from 'bun:test';

import { createDatabase, type AgentCollabDatabase } from './client';
import { createFeedRepository } from './feed-repository';
import { createSavedSearchRuleRepository } from './saved-search-rule-repository';
import { createTagRepository, TagRepositoryError } from './tag-repository';

const FEED: Feed = {
  id: 'feed-1',
  url: 'https://example.com/feed.xml',
  siteUrl: null,
  title: 'Feed',
  description: null,
  format: 'rss',
  folderId: null,
  lastCheckedAtMs: 10,
  lastSuccessfulAtMs: 10,
  lastHttpStatus: 200,
  consecutiveFailureCount: 0,
  lastError: null,
  entryCount: 2,
  createdAtMs: 10,
};

const ENTRY_A: Entry = {
  id: 'entry-a',
  feedId: FEED.id,
  sourceKey: 'source-a',
  url: null,
  title: 'A',
  author: null,
  summary: null,
  contentHtml: null,
  contentText: null,
  publishedAtMs: null,
  updatedAtMs: null,
  createdAtMs: 11,
};

const ENTRY_B: Entry = {
  ...ENTRY_A,
  id: 'entry-b',
  sourceKey: 'source-b',
  title: 'B',
  createdAtMs: 12,
};

let database: AgentCollabDatabase | undefined;

afterEach(() => {
  database?.close();
  database = undefined;
});

function setup() {
  database = createDatabase({ path: ':memory:' });
  database.initialize();
  createFeedRepository(database.connection).createFeed(FEED, [ENTRY_A, ENTRY_B], {
    validators: { etag: null, lastModified: null },
  });
  return createTagRepository(database.connection);
}

describe('tag repository', () => {
  test('creates, lists, renames idempotently, and exposes stable conflicts', () => {
    const repository = setup();
    const second = repository.createTag({
      id: 'tag-2',
      name: 'Zebra',
      normalizedName: 'zebra',
      nowMs: 20,
    });
    const first = repository.createTag({
      id: 'tag-1',
      name: 'Alpha',
      normalizedName: 'alpha',
      nowMs: 21,
    });
    expect(repository.listTags()).toEqual([first, second]);
    expect(() => repository.createTag({ id: 'tag-3', name: 'ALPHA', normalizedName: 'alpha', nowMs: 22 })).toThrow(
      TagRepositoryError,
    );
    try {
      repository.createTag({ id: 'tag-3', name: 'ALPHA', normalizedName: 'alpha', nowMs: 22 });
    } catch (error) {
      expect(error).toMatchObject({ code: 'TAG_NAME_CONFLICT', existingTagId: first.id });
    }

    expect(
      repository.renameTag({
        tagId: first.id,
        name: first.name,
        normalizedName: 'alpha',
        expectedVersion: 1,
        nowMs: 30,
      }),
    ).toEqual(first);
    expect(
      repository.renameTag({
        tagId: first.id,
        name: 'Alpha Notes',
        normalizedName: 'alpha notes',
        expectedVersion: 1,
        nowMs: 31,
      }),
    ).toMatchObject({ name: 'Alpha Notes', version: 2, updatedAtMs: 31 });
    expect(() =>
      repository.renameTag({
        tagId: first.id,
        name: 'Stale',
        normalizedName: 'stale',
        expectedVersion: 1,
        nowMs: 32,
      }),
    ).toThrow(TagRepositoryError);
    expect(() =>
      repository.renameTag({
        tagId: first.id,
        name: 'ZEBRA',
        normalizedName: 'zebra',
        expectedVersion: 2,
        nowMs: 33,
      }),
    ).toThrow(TagRepositoryError);
  });

  test('blocks referenced deletion with both counts and deletes only the expected version', () => {
    const repository = setup();
    const tag = repository.createTag({ id: 'tag-1', name: 'Tech', normalizedName: 'tech', nowMs: 20 });
    repository.commandEntryTags({
      entryIds: [ENTRY_A.id, ENTRY_B.id],
      tagIds: [tag.id],
      command: 'add',
      nowMs: 21,
    });
    repository.commandFeedDefaultTags({
      feedId: FEED.id,
      tagIds: [tag.id],
      command: 'add',
      nowMs: 22,
    });
    const definitions = createSavedSearchRuleRepository(database!.connection);
    const query = {
      queryVersion: 1 as const,
      text: null,
      filter: { type: 'tags-all' as const, tagIds: [tag.id] },
      sort: { kind: 'created-at' as const, direction: 'desc' as const },
      limit: 50,
    };
    definitions.createSavedSearch({ id: 'saved-1', name: 'Tech search', query, nowMs: 22 });
    definitions.createRule({
      id: 'rule-1',
      name: 'Tech rule',
      priority: 1,
      enabled: true,
      decision: 'keep',
      query,
      nowMs: 22,
    });

    try {
      repository.deleteTag(tag.id, tag.version);
      throw new Error('Expected referenced delete to fail');
    } catch (error) {
      expect(error).toMatchObject({
        code: 'TAG_IN_USE',
        entryAssignmentCount: 2,
        feedDefaultCount: 1,
        savedSearchReferenceCount: 1,
        ruleReferenceCount: 1,
      });
    }
    expect(definitions.getSavedSearch('saved-1')).not.toBeNull();
    repository.commandEntryTags({
      entryIds: [ENTRY_A.id, ENTRY_B.id],
      tagIds: [tag.id],
      command: 'remove',
      nowMs: 23,
    });
    expect(definitions.getSavedSearch('saved-1')).not.toBeNull();
    repository.commandFeedDefaultTags({
      feedId: FEED.id,
      tagIds: [tag.id],
      command: 'remove',
      nowMs: 24,
    });
    expect(definitions.getSavedSearch('saved-1')).not.toBeNull();
    definitions.deleteSavedSearch('saved-1', 1);
    definitions.deleteRule('rule-1', 1, 24);
    expect(() => repository.deleteTag(tag.id, 2)).toThrow(TagRepositoryError);
    expect(repository.deleteTag(tag.id, 1)).toEqual({ tagId: tag.id, expectedVersion: 1 });
  });

  test('mutates one or many Entry assignments atomically with idempotent real affected counts', () => {
    const repository = setup();
    const tagA = repository.createTag({ id: 'tag-a', name: 'A', normalizedName: 'a', nowMs: 20 });
    const tagB = repository.createTag({ id: 'tag-b', name: 'B', normalizedName: 'b', nowMs: 20 });
    const request = {
      entryIds: [ENTRY_A.id, ENTRY_B.id],
      tagIds: [tagA.id, tagB.id],
      command: 'add' as const,
      nowMs: 30,
    };
    expect(repository.commandEntryTags(request)).toMatchObject({ affectedCount: 4 });
    expect(repository.commandEntryTags({ ...request, nowMs: 31 })).toMatchObject({ affectedCount: 0 });
    expect(repository.listEntryTags(ENTRY_A.id).items.map((item) => item.tag.id)).toEqual([tagA.id, tagB.id]);
    expect(repository.listEntryTags(ENTRY_A.id).items.map((item) => item.assignment.assignedAtMs)).toEqual([30, 30]);

    expect(() =>
      repository.commandEntryTags({
        entryIds: [ENTRY_A.id, 'missing-entry'],
        tagIds: [tagA.id],
        command: 'remove',
        nowMs: 32,
      }),
    ).toThrow(TagRepositoryError);
    expect(repository.listEntryTags(ENTRY_A.id).items).toHaveLength(2);
    expect(() =>
      repository.commandEntryTags({
        entryIds: [ENTRY_A.id],
        tagIds: [tagA.id, 'missing-tag'],
        command: 'remove',
        nowMs: 33,
      }),
    ).toThrow(TagRepositoryError);
    expect(repository.listEntryTags(ENTRY_A.id).items).toHaveLength(2);

    expect(
      repository.commandEntryTags({
        entryIds: [ENTRY_A.id],
        tagIds: [tagA.id],
        command: 'remove',
        nowMs: 34,
      }),
    ).toMatchObject({ affectedCount: 1 });
    expect(
      repository.commandEntryTags({
        entryIds: [ENTRY_A.id],
        tagIds: [tagA.id],
        command: 'add',
        nowMs: 35,
      }),
    ).toMatchObject({ affectedCount: 1 });
    expect(repository.listEntryTags(ENTRY_A.id).items[0]?.assignment.assignedAtMs).toBe(35);
  });

  test('keeps Feed defaults prospective and previews/confirms only current defaults', () => {
    const repository = setup();
    const tagA = repository.createTag({ id: 'tag-a', name: 'A', normalizedName: 'a', nowMs: 20 });
    const tagB = repository.createTag({ id: 'tag-b', name: 'B', normalizedName: 'b', nowMs: 20 });
    expect(
      repository.commandFeedDefaultTags({
        feedId: FEED.id,
        tagIds: [tagA.id, tagB.id],
        command: 'add',
        nowMs: 21,
      }),
    ).toMatchObject({ affectedCount: 2 });
    expect(repository.listEntryTags(ENTRY_A.id).items).toHaveLength(0);
    expect(repository.listFeedDefaultTags(FEED.id).items.map((item) => item.tag.id)).toEqual([tagA.id, tagB.id]);

    const preview = repository.previewFeedDefaultTagBackfill(FEED.id, [tagA.id, tagB.id]);
    expect(preview).toMatchObject({ candidateEntryCount: 2, candidateAssignmentCount: 4 });
    expect(repository.listEntryTags(ENTRY_A.id).items).toHaveLength(0);
    expect(repository.confirmFeedDefaultTagBackfill(FEED.id, [tagA.id, tagB.id], 30)).toMatchObject({
      affectedEntryCount: 2,
      affectedAssignmentCount: 4,
    });
    expect(repository.confirmFeedDefaultTagBackfill(FEED.id, [tagA.id, tagB.id], 31)).toMatchObject({
      affectedEntryCount: 0,
      affectedAssignmentCount: 0,
    });

    repository.commandFeedDefaultTags({
      feedId: FEED.id,
      tagIds: [tagB.id],
      command: 'remove',
      nowMs: 32,
    });
    expect(repository.listEntryTags(ENTRY_A.id).items).toHaveLength(2);
    expect(() => repository.previewFeedDefaultTagBackfill(FEED.id, [tagB.id])).toThrow(TagRepositoryError);
    expect(() => repository.confirmFeedDefaultTagBackfill(FEED.id, [tagB.id], 33)).toThrow(TagRepositoryError);
  });
});
