import { describe, expect, test } from 'bun:test';

import {
  duplicateGroupListQuerySchema,
  duplicateGroupPageActionResultSchema,
  duplicateGroupPageResponseSchema,
  duplicateGroupPageSchema,
  duplicateGroupRebuildRequestSchema,
  duplicateGroupRebuildResponseSchema,
  duplicateGroupStatusResponseSchema,
} from './index';

const state = {
  entryId: 'entry-a',
  isRead: false,
  readAtMs: null,
  isStarred: false,
  starredAtMs: null,
  isSavedForLater: false,
  savedForLaterAtMs: null,
  isArchived: false,
  archivedAtMs: null,
};

const entry = {
  id: 'entry-a',
  feedId: 'feed-a',
  sourceKey: 'source-a',
  url: 'https://example.com/a',
  title: '稳定标题',
  author: '作者',
  summary: null,
  contentHtml: null,
  contentText: '正文',
  publishedAtMs: 10,
  updatedAtMs: 11,
  createdAtMs: 12,
};

const source = {
  feedId: 'feed-a',
  feedTitle: '来源 A',
  feedUrl: 'https://example.com/feed-a.xml',
  entryId: 'entry-a',
  sourceKey: 'source-a',
  entryUrl: 'https://example.com/a',
};

const representative = {
  readingEntry: { entry, state },
  revisionId: 'revision-a',
  source,
  score: 1,
  reasons: [{ kind: 'exact-content' as const, digest: 'a'.repeat(64) }],
};

const memberB = {
  readingEntry: {
    entry: {
      ...entry,
      id: 'entry-b',
      feedId: 'feed-b',
      sourceKey: 'source-b',
      url: 'https://example.net/b',
    },
    state: { ...state, entryId: 'entry-b', isStarred: true, starredAtMs: 20 },
  },
  revisionId: 'revision-b',
  source: {
    feedId: 'feed-b',
    feedTitle: '来源 B',
    feedUrl: 'https://example.net/feed-b.xml',
    entryId: 'entry-b',
    sourceKey: 'source-b',
    entryUrl: 'https://example.net/b',
  },
  score: 1,
  reasons: [{ kind: 'exact-content' as const, digest: 'a'.repeat(64) }],
};

const group = {
  groupId: 'group-a',
  generationId: 'generation-a',
  algorithmVersion: 'complete-link-v1',
  kind: 'exact' as const,
  score: 1,
  representativeTimeMs: 10,
  representative,
  members: [representative, memberB],
  sources: [source, memberB.source],
  freshness: 'fresh' as const,
  recentFailure: null,
};

describe('duplicate group contracts', () => {
  test('parses a complete exact group page and action result', () => {
    const response = {
      success: true as const,
      data: {
        generationId: 'generation-a',
        algorithmVersion: 'complete-link-v1',
        freshness: 'fresh' as const,
        recentFailure: null,
        groups: [group],
        nextCursor: 'cursor-a',
      },
    };

    expect(duplicateGroupPageResponseSchema.parse(response)).toEqual(response);
    expect(duplicateGroupPageActionResultSchema.parse(response)).toEqual(response);
  });

  test('parses available/unavailable status and a strict rebuild result', () => {
    const available = {
      availability: 'available' as const,
      generationId: 'generation-a',
      algorithmVersion: 'complete-link-v1',
      freshness: 'fresh' as const,
      recentFailure: null,
      groupCount: 1,
      completedAtMs: 30,
    };
    expect(duplicateGroupStatusResponseSchema.parse({ success: true, data: available }).data).toEqual(available);
    expect(duplicateGroupRebuildResponseSchema.parse({ success: true, data: available }).data).toEqual(available);
    expect(
      duplicateGroupStatusResponseSchema.parse({
        success: true,
        data: {
          availability: 'unavailable',
          dirty: true,
          recentFailure: { code: 'DUPLICATE_REBUILD_FAILED', message: 'failed', failedAtMs: 31 },
        },
      }).data.availability,
    ).toBe('unavailable');
    expect(() =>
      duplicateGroupStatusResponseSchema.parse({
        success: true,
        data: { availability: 'unavailable', dirty: false, recentFailure: null },
      }),
    ).toThrow();
    expect(duplicateGroupRebuildRequestSchema.parse({})).toEqual({});
    expect(() => duplicateGroupRebuildRequestSchema.parse({ vector: true })).toThrow();
    expect(() =>
      duplicateGroupRebuildResponseSchema.parse({
        success: true,
        data: {
          ...available,
          freshness: 'stale',
          recentFailure: { code: 'DUPLICATE_REBUILD_FAILED', message: 'failed', failedAtMs: 31 },
        },
      }),
    ).toThrow();
  });

  test('parses a near group with complete deterministic score reasons', () => {
    const nearReasons = [
      { kind: 'near-jaccard' as const, score: 0.84, threshold: 0.82 as const },
      { kind: 'near-containment' as const, score: 0.95, threshold: 0.94 as const },
      { kind: 'near-length-ratio' as const, score: 0.9, threshold: 0.72 as const },
      { kind: 'title-support' as const, score: 0.75, threshold: 0.5 as const },
    ];
    const nearRepresentative = { ...representative, reasons: nearReasons };
    const nearMember = { ...memberB, score: 0.84, reasons: nearReasons };

    expect(
      duplicateGroupPageSchema.parse({
        generationId: 'generation-near',
        algorithmVersion: 'complete-link-v1',
        freshness: 'stale',
        recentFailure: { code: 'DUPLICATE_REBUILD_FAILED', message: 'integrity failed', failedAtMs: 30 },
        groups: [
          {
            ...group,
            generationId: 'generation-near',
            kind: 'near',
            score: 0.84,
            representative: nearRepresentative,
            members: [nearRepresentative, nearMember],
            freshness: 'stale',
            recentFailure: { code: 'DUPLICATE_REBUILD_FAILED', message: 'integrity failed', failedAtMs: 30 },
          },
        ],
        nextCursor: null,
      }).groups[0]?.kind,
    ).toBe('near');
  });

  test('rejects malformed query, scores, identities, duplicates, unknown fields, and inconsistent fresh state', () => {
    expect(duplicateGroupListQuerySchema.parse({ limit: '20' })).toEqual({ limit: 20 });
    for (const query of [{ limit: 0 }, { limit: 101 }, { cursor: '' }, { extra: true }]) {
      expect(() => duplicateGroupListQuerySchema.parse(query)).toThrow();
    }

    const base = {
      generationId: 'generation-a',
      algorithmVersion: 'complete-link-v1',
      freshness: 'fresh' as const,
      recentFailure: null,
      groups: [group],
      nextCursor: null,
    };
    const invalidPages = [
      {
        ...base,
        freshness: 'fresh',
        recentFailure: { code: 'DUPLICATE_REBUILD_FAILED', message: 'failed', failedAtMs: 1 },
      },
      { ...base, groups: [{ ...group, score: 1.1 }] },
      { ...base, groups: [{ ...group, representative: { ...representative, revisionId: 'missing' } }] },
      { ...base, groups: [{ ...group, members: [representative, representative] }] },
      { ...base, groups: [{ ...group, sources: [source] }] },
      {
        ...base,
        groups: [
          {
            ...group,
            members: [{ ...representative, source: { ...source, entryId: 'entry-other' } }, memberB],
          },
        ],
      },
      {
        ...base,
        groups: [
          {
            ...group,
            members: [
              {
                ...representative,
                reasons: [...representative.reasons, { kind: 'exact-content' as const, digest: 'a'.repeat(64) }],
              },
              memberB,
            ],
          },
        ],
      },
      { ...base, unknown: true },
    ];
    for (const page of invalidPages) {
      expect(() => duplicateGroupPageSchema.parse(page)).toThrow();
    }
  });

  test('rejects exact/near reason mismatches and unstable ordering', () => {
    const nearReasons = [
      { kind: 'near-jaccard' as const, score: 0.84, threshold: 0.82 as const },
      { kind: 'near-containment' as const, score: 0.95, threshold: 0.94 as const },
      { kind: 'near-length-ratio' as const, score: 0.9, threshold: 0.72 as const },
      { kind: 'title-support' as const, score: 0.75, threshold: 0.5 as const },
    ];
    const base = {
      generationId: 'generation-a',
      algorithmVersion: 'complete-link-v1',
      freshness: 'fresh' as const,
      recentFailure: null,
      nextCursor: null,
    };
    const invalidGroups = [
      { ...group, representative: { ...representative, reasons: nearReasons } },
      {
        ...group,
        kind: 'near',
        score: 0.84,
        representative: { ...representative, reasons: representative.reasons },
      },
      { ...group, members: [memberB, representative] },
      { ...group, sources: [memberB.source, source] },
      {
        ...group,
        groupId: 'group-b',
        representativeTimeMs: 9,
      },
    ];

    for (const invalidGroup of invalidGroups.slice(0, 4)) {
      expect(() => duplicateGroupPageSchema.parse({ ...base, groups: [invalidGroup] })).toThrow();
    }
    expect(() =>
      duplicateGroupPageSchema.parse({
        ...base,
        groups: [invalidGroups[4], group],
      }),
    ).toThrow();
  });
});
