import { Database } from 'bun:sqlite';

import {
  entryTagCommandResponseSchema,
  entryTagListResponseSchema,
  feedDefaultTagBackfillPreviewResponseSchema,
  feedDefaultTagBackfillResponseSchema,
  feedDefaultTagCommandResponseSchema,
  feedDefaultTagListResponseSchema,
  tagSchema,
  type EntryTagCommandResponse,
  type EntryTagItem,
  type FeedDefaultTagBackfillPreviewResponse,
  type FeedDefaultTagBackfillResponse,
  type FeedDefaultTagCommandResponse,
  type FeedDefaultTagItem,
  type Tag,
} from '@agent-collab/contracts';

import type { FeedWriteTransactionConsumer } from './feed-repository';
import { markAdvancedSearchDocumentsDirty } from '../advanced-search/generation-state';

type TagRow = {
  id: string;
  name: string;
  normalized_name: string;
  version: number;
  created_at_ms: number;
  updated_at_ms: number;
};

type EntryTagItemRow = TagRow & {
  entry_id: string;
  tag_id: string;
  assigned_at_ms: number;
};

type FeedDefaultTagItemRow = TagRow & {
  feed_id: string;
  tag_id: string;
  default_created_at_ms: number;
};

type CountRow = { count: number };

export type TagRepositoryErrorCode =
  | 'ENTRY_NOT_FOUND'
  | 'FEED_DEFAULT_TAG_CONFLICT'
  | 'FEED_NOT_FOUND'
  | 'TAG_IN_USE'
  | 'TAG_NAME_CONFLICT'
  | 'TAG_NOT_FOUND'
  | 'TAG_VERSION_CONFLICT';

export type TagRepositoryErrorDetails = {
  existingTagId?: string;
  currentVersion?: number;
  entryAssignmentCount?: number;
  feedDefaultCount?: number;
  savedSearchReferenceCount?: number;
  ruleReferenceCount?: number;
  feedId?: string;
  tagIds?: readonly string[];
};

export class TagRepositoryError extends Error {
  readonly existingTagId: string | undefined;
  readonly currentVersion: number | undefined;
  readonly entryAssignmentCount: number | undefined;
  readonly feedDefaultCount: number | undefined;
  readonly savedSearchReferenceCount: number | undefined;
  readonly ruleReferenceCount: number | undefined;
  readonly feedId: string | undefined;
  readonly tagIds: readonly string[] | undefined;

  constructor(
    readonly code: TagRepositoryErrorCode,
    message: string,
    details: TagRepositoryErrorDetails = {},
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'TagRepositoryError';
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

export type CreateStoredTag = {
  id: string;
  name: string;
  normalizedName: string;
  nowMs: number;
};

export type RenameStoredTag = {
  tagId: string;
  name: string;
  normalizedName: string;
  expectedVersion: number;
  nowMs: number;
};

export type EntryTagMutation = {
  entryIds: readonly string[];
  tagIds: readonly string[];
  command: 'add' | 'remove';
  nowMs: number;
};

export type FeedDefaultTagMutation = {
  feedId: string;
  tagIds: readonly string[];
  command: 'add' | 'remove';
  nowMs: number;
};

export type TagRepository = {
  listTags: () => Tag[];
  createTag: (request: CreateStoredTag) => Tag;
  renameTag: (request: RenameStoredTag) => Tag;
  deleteTag: (tagId: string, expectedVersion: number) => { tagId: string; expectedVersion: number };
  listEntryTags: (entryId: string) => { entryId: string; items: EntryTagItem[] };
  commandEntryTags: (request: EntryTagMutation) => EntryTagCommandResponse['data'];
  listFeedDefaultTags: (feedId: string) => { feedId: string; items: FeedDefaultTagItem[] };
  commandFeedDefaultTags: (request: FeedDefaultTagMutation) => FeedDefaultTagCommandResponse['data'];
  previewFeedDefaultTagBackfill: (
    feedId: string,
    tagIds: readonly string[],
  ) => FeedDefaultTagBackfillPreviewResponse['data'];
  confirmFeedDefaultTagBackfill: (
    feedId: string,
    tagIds: readonly string[],
    nowMs: number,
  ) => FeedDefaultTagBackfillResponse['data'];
};

const TAG_SELECT = `
  SELECT id, name, normalized_name, version, created_at_ms, updated_at_ms
  FROM tags
`;

export function createTagRepository(connection: Database): TagRepository {
  const createTagTransaction = connection.transaction((request: CreateStoredTag): Tag => {
    const existing = selectTagByNormalizedName(connection, request.normalizedName);
    if (existing !== null) {
      throw new TagRepositoryError('TAG_NAME_CONFLICT', 'Tag name already exists', {
        existingTagId: existing.id,
      });
    }
    connection
      .query<unknown, [string, string, string, number, number, number]>(
        `INSERT INTO tags (id, name, normalized_name, version, created_at_ms, updated_at_ms)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(request.id, request.name, request.normalizedName, 1, request.nowMs, request.nowMs);
    return requireTag(connection, request.id);
  });

  const renameTagTransaction = connection.transaction((request: RenameStoredTag): Tag => {
    const current = requireTagRow(connection, request.tagId);
    if (current.version !== request.expectedVersion) {
      throw new TagRepositoryError('TAG_VERSION_CONFLICT', 'Tag version no longer matches', {
        currentVersion: current.version,
      });
    }
    if (current.name === request.name && current.normalized_name === request.normalizedName) {
      return mapTagRow(current);
    }
    const affectedEntryIds = connection
      .query<{ entry_id: string }, string>(
        'SELECT entry_id FROM entry_tag_assignments WHERE tag_id = ? ORDER BY entry_id ASC',
      )
      .all(request.tagId)
      .map((row) => row.entry_id);
    const collision = selectTagByNormalizedName(connection, request.normalizedName);
    if (collision !== null && collision.id !== request.tagId) {
      throw new TagRepositoryError('TAG_NAME_CONFLICT', 'Tag name already exists', {
        existingTagId: collision.id,
      });
    }
    const result = connection
      .query<unknown, [string, string, number, number, string, number]>(
        `UPDATE tags
         SET name = ?, normalized_name = ?, version = ?, updated_at_ms = ?
         WHERE id = ? AND version = ?`,
      )
      .run(
        request.name,
        request.normalizedName,
        request.expectedVersion + 1,
        request.nowMs,
        request.tagId,
        request.expectedVersion,
      );
    if (result.changes !== 1) {
      const latest = requireTagRow(connection, request.tagId);
      throw new TagRepositoryError('TAG_VERSION_CONFLICT', 'Tag version no longer matches', {
        currentVersion: latest.version,
      });
    }
    markAdvancedSearchDocumentsDirty(connection, affectedEntryIds, 'tag-renamed', request.nowMs);
    return requireTag(connection, request.tagId);
  });

  const deleteTagTransaction = connection.transaction(
    (tagId: string, expectedVersion: number): { tagId: string; expectedVersion: number } => {
      const current = requireTagRow(connection, tagId);
      if (current.version !== expectedVersion) {
        throw new TagRepositoryError('TAG_VERSION_CONFLICT', 'Tag version no longer matches', {
          currentVersion: current.version,
        });
      }
      const entryAssignmentCount = count(
        connection,
        'SELECT COUNT(*) AS count FROM entry_tag_assignments WHERE tag_id = ?',
        tagId,
      );
      const feedDefaultCount = count(
        connection,
        'SELECT COUNT(*) AS count FROM feed_default_tags WHERE tag_id = ?',
        tagId,
      );
      const savedSearchReferenceCount = count(
        connection,
        'SELECT COUNT(*) AS count FROM saved_search_tag_refs WHERE tag_id = ?',
        tagId,
      );
      const ruleReferenceCount = count(
        connection,
        'SELECT COUNT(*) AS count FROM rule_tag_refs WHERE tag_id = ?',
        tagId,
      );
      if (
        entryAssignmentCount !== 0 ||
        feedDefaultCount !== 0 ||
        savedSearchReferenceCount !== 0 ||
        ruleReferenceCount !== 0
      ) {
        throw new TagRepositoryError('TAG_IN_USE', 'Tag is still referenced', {
          entryAssignmentCount,
          feedDefaultCount,
          savedSearchReferenceCount,
          ruleReferenceCount,
        });
      }
      const result = connection
        .query<unknown, [string, number]>('DELETE FROM tags WHERE id = ? AND version = ?')
        .run(tagId, expectedVersion);
      if (result.changes !== 1) {
        const latest = requireTagRow(connection, tagId);
        throw new TagRepositoryError('TAG_VERSION_CONFLICT', 'Tag version no longer matches', {
          currentVersion: latest.version,
        });
      }
      return { tagId, expectedVersion };
    },
  );

  const entryTagTransaction = connection.transaction((request: EntryTagMutation): EntryTagCommandResponse['data'] => {
    requireEntries(connection, request.entryIds);
    requireTags(connection, request.tagIds);
    let affectedCount = 0;
    const affectedEntryIds = new Set<string>();
    for (const entryId of request.entryIds) {
      for (const tagId of request.tagIds) {
        const result =
          request.command === 'add'
            ? connection
                .query<unknown, [string, string, number]>(
                  `INSERT INTO entry_tag_assignments (entry_id, tag_id, assigned_at_ms)
                     VALUES (?, ?, ?)
                     ON CONFLICT(entry_id, tag_id) DO NOTHING`,
                )
                .run(entryId, tagId, request.nowMs)
            : connection
                .query<unknown, [string, string]>('DELETE FROM entry_tag_assignments WHERE entry_id = ? AND tag_id = ?')
                .run(entryId, tagId);
        affectedCount += result.changes;
        if (result.changes === 1) affectedEntryIds.add(entryId);
      }
    }
    markAdvancedSearchDocumentsDirty(connection, [...affectedEntryIds], 'tag-assignment-changed', request.nowMs);
    return entryTagCommandResponseSchema.shape.data.parse({
      entryIds: request.entryIds,
      tagIds: request.tagIds,
      command: request.command,
      affectedCount,
    });
  });

  const feedDefaultTransaction = connection.transaction(
    (request: FeedDefaultTagMutation): FeedDefaultTagCommandResponse['data'] => {
      requireFeed(connection, request.feedId);
      requireTags(connection, request.tagIds);
      let affectedCount = 0;
      for (const tagId of request.tagIds) {
        const result =
          request.command === 'add'
            ? connection
                .query<unknown, [string, string, number]>(
                  `INSERT INTO feed_default_tags (feed_id, tag_id, created_at_ms)
                   VALUES (?, ?, ?)
                   ON CONFLICT(feed_id, tag_id) DO NOTHING`,
                )
                .run(request.feedId, tagId, request.nowMs)
            : connection
                .query<unknown, [string, string]>('DELETE FROM feed_default_tags WHERE feed_id = ? AND tag_id = ?')
                .run(request.feedId, tagId);
        affectedCount += result.changes;
      }
      return feedDefaultTagCommandResponseSchema.shape.data.parse({
        feedId: request.feedId,
        tagIds: request.tagIds,
        command: request.command,
        affectedCount,
      });
    },
  );

  const previewBackfillTransaction = connection.transaction(
    (feedId: string, tagIds: readonly string[]): FeedDefaultTagBackfillPreviewResponse['data'] =>
      buildBackfillPlan(connection, feedId, tagIds),
  );

  const confirmBackfillTransaction = connection.transaction(
    (feedId: string, tagIds: readonly string[], nowMs: number): FeedDefaultTagBackfillResponse['data'] => {
      const plan = buildBackfillPlan(connection, feedId, tagIds);
      const affectedEntries = new Set<string>();
      let affectedAssignmentCount = 0;
      for (const assignment of listMissingAssignments(connection, feedId, tagIds)) {
        const result = connection
          .query<unknown, [string, string, number]>(
            `INSERT INTO entry_tag_assignments (entry_id, tag_id, assigned_at_ms)
             VALUES (?, ?, ?)
             ON CONFLICT(entry_id, tag_id) DO NOTHING`,
          )
          .run(assignment.entryId, assignment.tagId, nowMs);
        if (result.changes === 1) {
          affectedEntries.add(assignment.entryId);
          affectedAssignmentCount += 1;
        }
      }
      if (
        affectedEntries.size !== plan.candidateEntryCount ||
        affectedAssignmentCount !== plan.candidateAssignmentCount
      ) {
        throw new Error(`Feed default tag backfill changed during transaction: ${feedId}`);
      }
      markAdvancedSearchDocumentsDirty(connection, [...affectedEntries], 'tag-assignment-changed', nowMs);
      return feedDefaultTagBackfillResponseSchema.shape.data.parse({
        feedId,
        tagIds,
        affectedEntryCount: affectedEntries.size,
        affectedAssignmentCount,
      });
    },
  );

  return {
    listTags: () =>
      connection.query<TagRow, []>(`${TAG_SELECT} ORDER BY normalized_name ASC, id ASC`).all().map(mapTagRow),
    createTag: (request) => createTagTransaction(request),
    renameTag: (request) => renameTagTransaction(request),
    deleteTag: (tagId, expectedVersion) => deleteTagTransaction(tagId, expectedVersion),
    listEntryTags: (entryId) => {
      requireEntry(connection, entryId);
      const response = entryTagListResponseSchema.shape.data.parse({
        entryId,
        items: connection
          .query<EntryTagItemRow, [string]>(
            `SELECT
               tags.id, tags.name, tags.normalized_name, tags.version,
               tags.created_at_ms, tags.updated_at_ms,
               assignments.entry_id, assignments.tag_id, assignments.assigned_at_ms
             FROM entry_tag_assignments AS assignments
             JOIN tags ON tags.id = assignments.tag_id
             WHERE assignments.entry_id = ?
             ORDER BY tags.normalized_name ASC, tags.id ASC`,
          )
          .all(entryId)
          .map(mapEntryTagItemRow),
      });
      return response;
    },
    commandEntryTags: (request) => entryTagTransaction(request),
    listFeedDefaultTags: (feedId) => {
      requireFeed(connection, feedId);
      return feedDefaultTagListResponseSchema.shape.data.parse({
        feedId,
        items: connection
          .query<FeedDefaultTagItemRow, [string]>(
            `SELECT
               tags.id, tags.name, tags.normalized_name, tags.version,
               tags.created_at_ms, tags.updated_at_ms,
               defaults.feed_id, defaults.tag_id, defaults.created_at_ms AS default_created_at_ms
             FROM feed_default_tags AS defaults
             JOIN tags ON tags.id = defaults.tag_id
             WHERE defaults.feed_id = ?
             ORDER BY tags.normalized_name ASC, tags.id ASC`,
          )
          .all(feedId)
          .map(mapFeedDefaultTagItemRow),
      });
    },
    commandFeedDefaultTags: (request) => feedDefaultTransaction(request),
    previewFeedDefaultTagBackfill: (feedId, tagIds) => previewBackfillTransaction(feedId, tagIds),
    confirmFeedDefaultTagBackfill: (feedId, tagIds, nowMs) => confirmBackfillTransaction(feedId, tagIds, nowMs),
  };
}

export function createTagFeedTransactionConsumer(options: { now?: () => number } = {}): FeedWriteTransactionConsumer {
  const now = options.now ?? Date.now;
  return ({ connection, feedId, changeSet }) => {
    const defaultTagIds = connection
      .query<{ tag_id: string }, [string]>('SELECT tag_id FROM feed_default_tags WHERE feed_id = ? ORDER BY tag_id ASC')
      .all(feedId)
      .map((row) => row.tag_id);
    for (const entryId of changeSet.insertedEntryIds) {
      const entry = connection
        .query<{ feed_id: string }, [string]>('SELECT feed_id FROM entries WHERE id = ?')
        .get(entryId);
      if (entry === null) {
        throw new TagRepositoryError(
          'ENTRY_NOT_FOUND',
          `Entry not found during default tag materialization: ${entryId}`,
        );
      }
      if (entry.feed_id !== feedId) {
        throw new Error(`Inserted Entry does not belong to Feed transaction: ${entryId}`);
      }
    }
    if (changeSet.insertedEntryIds.length === 0 || defaultTagIds.length === 0) return;
    const assignedAtMs = now();
    for (const entryId of changeSet.insertedEntryIds) {
      for (const tagId of defaultTagIds) {
        connection
          .query<unknown, [string, string, number]>(
            `INSERT INTO entry_tag_assignments (entry_id, tag_id, assigned_at_ms)
             VALUES (?, ?, ?)
             ON CONFLICT(entry_id, tag_id) DO NOTHING`,
          )
          .run(entryId, tagId, assignedAtMs);
      }
    }
  };
}

function buildBackfillPlan(
  connection: Database,
  feedId: string,
  tagIds: readonly string[],
): FeedDefaultTagBackfillPreviewResponse['data'] {
  requireFeed(connection, feedId);
  requireTags(connection, tagIds);
  const missingDefaults = tagIds.filter(
    (tagId) =>
      connection
        .query<{ present: number }, [string, string]>(
          'SELECT 1 AS present FROM feed_default_tags WHERE feed_id = ? AND tag_id = ?',
        )
        .get(feedId, tagId) === null,
  );
  if (missingDefaults.length > 0) {
    throw new TagRepositoryError('FEED_DEFAULT_TAG_CONFLICT', 'Requested Tag is no longer a Feed default', {
      feedId,
      tagIds: missingDefaults,
    });
  }
  const missingAssignments = listMissingAssignments(connection, feedId, tagIds);
  return feedDefaultTagBackfillPreviewResponseSchema.shape.data.parse({
    feedId,
    tagIds,
    candidateEntryCount: new Set(missingAssignments.map((item) => item.entryId)).size,
    candidateAssignmentCount: missingAssignments.length,
  });
}

function listMissingAssignments(
  connection: Database,
  feedId: string,
  tagIds: readonly string[],
): Array<{ entryId: string; tagId: string }> {
  const entryIds = connection
    .query<{ id: string }, [string]>('SELECT id FROM entries WHERE feed_id = ? ORDER BY id ASC')
    .all(feedId)
    .map((row) => row.id);
  const assignments: Array<{ entryId: string; tagId: string }> = [];
  for (const entryId of entryIds) {
    for (const tagId of tagIds) {
      const existing = connection
        .query<{ present: number }, [string, string]>(
          'SELECT 1 AS present FROM entry_tag_assignments WHERE entry_id = ? AND tag_id = ?',
        )
        .get(entryId, tagId);
      if (existing === null) assignments.push({ entryId, tagId });
    }
  }
  return assignments;
}

function requireEntries(connection: Database, entryIds: readonly string[]): void {
  for (const entryId of entryIds) requireEntry(connection, entryId);
}

function requireEntry(connection: Database, entryId: string): void {
  if (connection.query<{ id: string }, [string]>('SELECT id FROM entries WHERE id = ?').get(entryId) === null) {
    throw new TagRepositoryError('ENTRY_NOT_FOUND', `Entry not found: ${entryId}`);
  }
}

function requireFeed(connection: Database, feedId: string): void {
  if (connection.query<{ id: string }, [string]>('SELECT id FROM feeds WHERE id = ?').get(feedId) === null) {
    throw new TagRepositoryError('FEED_NOT_FOUND', `Feed not found: ${feedId}`);
  }
}

function requireTags(connection: Database, tagIds: readonly string[]): void {
  for (const tagId of tagIds) requireTagRow(connection, tagId);
}

function requireTag(connection: Database, tagId: string): Tag {
  return mapTagRow(requireTagRow(connection, tagId));
}

function requireTagRow(connection: Database, tagId: string): TagRow {
  const row = connection.query<TagRow, [string]>(`${TAG_SELECT} WHERE id = ?`).get(tagId);
  if (row === null) {
    throw new TagRepositoryError('TAG_NOT_FOUND', `Tag not found: ${tagId}`);
  }
  return row;
}

function selectTagByNormalizedName(connection: Database, normalizedName: string): TagRow | null {
  return connection.query<TagRow, [string]>(`${TAG_SELECT} WHERE normalized_name = ?`).get(normalizedName);
}

function mapTagRow(row: TagRow): Tag {
  return tagSchema.parse({
    id: row.id,
    name: row.name,
    version: row.version,
    createdAtMs: row.created_at_ms,
    updatedAtMs: row.updated_at_ms,
  });
}

function mapEntryTagItemRow(row: EntryTagItemRow): EntryTagItem {
  return {
    tag: mapTagRow(row),
    assignment: {
      entryId: row.entry_id,
      tagId: row.tag_id,
      assignedAtMs: row.assigned_at_ms,
    },
  };
}

function mapFeedDefaultTagItemRow(row: FeedDefaultTagItemRow): FeedDefaultTagItem {
  return {
    tag: mapTagRow(row),
    defaultTag: {
      feedId: row.feed_id,
      tagId: row.tag_id,
      createdAtMs: row.default_created_at_ms,
    },
  };
}

function count(connection: Database, sql: string, value: string): number {
  const row = connection.query<CountRow, [string]>(sql).get(value);
  if (row === null) throw new Error(`Count query returned no row: ${sql}`);
  return row.count;
}
