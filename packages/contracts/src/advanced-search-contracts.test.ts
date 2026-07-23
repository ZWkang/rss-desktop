import { describe, expect, test } from 'bun:test';

import {
  advancedSearchCursorPayloadSchema,
  advancedSearchErrorCodeSchema,
  advancedSearchHitSchema,
  advancedSearchResponseSchema,
  advancedSearchStatusSchema,
  assertEntryQueryAllowedForRule,
  canonicalizeEntryQueryV1,
  entryFilterNodeSchema,
  entryQueryV1Schema,
  stableEntryQueryJson,
  type EntryQueryV1,
} from './index';

const scope = { type: 'scope' as const, scope: { kind: 'inbox' as const } };
const tags = { type: 'tags-all' as const, tagIds: ['tag-a', 'tag-b'] };
const lexicalQuery: EntryQueryV1 = {
  queryVersion: 1,
  text: { value: '  ＡI   阅读  ', retrieval: 'lexical' },
  filter: { type: 'all', children: [tags, scope] },
  sort: { kind: 'relevance' },
  limit: 20,
};

const readingEntry = {
  entry: {
    id: 'entry-1',
    feedId: 'feed-1',
    sourceKey: 'entry-1',
    url: 'https://example.com/1',
    title: '本地检索',
    author: null,
    summary: null,
    contentHtml: '<p>正文</p>',
    contentText: '正文',
    publishedAtMs: 1,
    updatedAtMs: null,
    createdAtMs: 2,
  },
  state: {
    entryId: 'entry-1',
    isRead: false,
    readAtMs: null,
    isStarred: false,
    starredAtMs: null,
    isSavedForLater: false,
    savedForLaterAtMs: null,
    isArchived: false,
    archivedAtMs: null,
  },
};

describe('advanced search contracts', () => {
  test('canonicalizes version 1 text and recursively sorts filter children without locale state', () => {
    const canonical = canonicalizeEntryQueryV1(lexicalQuery);
    expect(canonical.text?.value).toBe('AI 阅读');
    expect(canonical.filter).toEqual({ type: 'all', children: [scope, tags] });
    expect(stableEntryQueryJson({ ...lexicalQuery, cursor: 'page-2' })).toBe(stableEntryQueryJson(lexicalQuery));
  });

  test('rejects unknown fields, invalid sort combinations, empty queries, and noncanonical Tag ids', () => {
    for (const invalid of [
      { ...lexicalQuery, extra: true },
      { ...lexicalQuery, queryVersion: 2 },
      { ...lexicalQuery, text: { value: ' ', retrieval: 'lexical' } },
      { ...lexicalQuery, sort: { kind: 'created-at', direction: 'desc' } },
      {
        ...lexicalQuery,
        text: null,
        filter: null,
        sort: { kind: 'created-at', direction: 'desc' },
      },
      {
        ...lexicalQuery,
        filter: { type: 'tags-all', tagIds: ['tag-b', 'tag-a'] },
      },
      {
        ...lexicalQuery,
        filter: { type: 'tags-all', tagIds: ['tag-a', 'tag-a'] },
      },
    ]) {
      expect(() => entryQueryV1Schema.parse(invalid)).toThrow();
    }
    expect(() => entryFilterNodeSchema.parse({ type: 'any', children: [scope] })).toThrow();
    expect(() => entryFilterNodeSchema.parse({ type: 'all', children: [scope, scope] })).toThrow();
    expect(() =>
      entryFilterNodeSchema.parse({
        type: 'all',
        children: [{ type: 'all', children: [scope, tags] }, scope],
      }),
    ).toThrow();
  });

  test('publishes a stable unsupported query-version error code', () => {
    expect(advancedSearchErrorCodeSchema.parse('ENTRY_QUERY_VERSION_UNSUPPORTED')).toBe(
      'ENTRY_QUERY_VERSION_UNSUPPORTED',
    );
  });

  test('accepts deeply nested all/any/not and keeps every branch representable', () => {
    const parsed = entryFilterNodeSchema.parse({
      type: 'not',
      child: {
        type: 'any',
        children: [
          scope,
          {
            type: 'all',
            children: [tags, { type: 'scope', scope: { kind: 'archive' } }],
          },
        ],
      },
    });
    expect(parsed.type).toBe('not');
  });

  test('allows only lexical or filter-only queries for deterministic rules', () => {
    expect(assertEntryQueryAllowedForRule(lexicalQuery).text?.retrieval).toBe('lexical');
    for (const retrieval of ['semantic', 'hybrid'] as const) {
      expect(() =>
        assertEntryQueryAllowedForRule({
          ...lexicalQuery,
          text: { value: 'query', retrieval },
        }),
      ).toThrow('Rules only support lexical');
    }
  });

  test('validates generation-bound cursor identity, capability errors, and hit explanation', () => {
    const hash = 'a'.repeat(64);
    expect(
      advancedSearchCursorPayloadSchema.parse({
        version: 1,
        queryHash: hash,
        filterHash: hash,
        sort: { kind: 'relevance' },
        indexGeneration: 'generation-1',
        lastRank: 1,
        lastEntryId: 'entry-1',
      }).indexGeneration,
    ).toBe('generation-1');
    expect(() =>
      advancedSearchStatusSchema.parse({
        indexGeneration: 'generation-1',
        dirtyEntryCount: 1,
        lexical: { status: 'ready', generation: null, error: null },
        semantic: { status: 'building', generation: null, error: null },
        hybrid: { status: 'unavailable', generation: null, error: null },
      }),
    ).toThrow();

    const hit = advancedSearchHitSchema.parse({
      entry: readingEntry,
      ranking: {
        overallRank: 1,
        score: 1 / 61,
        lexical: {
          rank: 1,
          bm25: -1,
          matchedFields: ['title'],
          excerpt: '本地检索',
        },
        semantic: null,
      },
      indexedSource: {
        baseRevisionId: 'revision-1',
        contentSnapshotId: null,
        contentKind: 'feed-text',
        tagIds: ['tag-a'],
        indexGeneration: 'generation-1',
      },
      filterTrace: {
        type: 'all',
        matched: true,
        children: [
          { type: 'scope', matched: true, scope: { kind: 'inbox' } },
          {
            type: 'tags-all',
            matched: true,
            tagIds: ['tag-a'],
            matchedTagIds: ['tag-a'],
          },
        ],
      },
    });
    expect(hit.ranking.lexical?.matchedFields).toEqual(['title']);
    expect(() =>
      advancedSearchHitSchema.parse({
        ...hit,
        indexedSource: { ...hit.indexedSource, tagIds: ['tag-a', 'tag-a'] },
      }),
    ).toThrow();
    expect(
      advancedSearchHitSchema.parse({
        ...hit,
        ranking: {
          ...hit.ranking,
          lexical: {
            ...hit.ranking.lexical!,
            excerpt: '😀'.repeat(240),
          },
        },
      }).ranking.lexical?.excerpt,
    ).toHaveLength(480);
    expect(
      advancedSearchResponseSchema.parse({
        success: true,
        data: {
          query: canonicalizeEntryQueryV1(lexicalQuery),
          queryHash: hash,
          filterHash: hash,
          indexGeneration: 'generation-1',
          hits: [hit],
          nextCursor: null,
        },
      }).data.hits,
    ).toHaveLength(1);
    expect(() =>
      advancedSearchResponseSchema.parse({
        success: true,
        data: {
          query: canonicalizeEntryQueryV1(lexicalQuery),
          queryHash: hash,
          filterHash: hash,
          indexGeneration: 'generation-2',
          hits: [hit],
          nextCursor: null,
        },
      }),
    ).toThrow();
  });
});
