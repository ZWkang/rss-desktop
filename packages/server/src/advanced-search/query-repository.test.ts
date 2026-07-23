import { resolve } from 'node:path';

import { describe, expect, test } from 'bun:test';

import type { EntryQueryV1 } from '@agent-collab/contracts';
import { createAdvancedSearchEntryEvaluator } from '@agent-collab/server/advanced-search';

import { createDatabase } from '../db/client';
import { createReadingRepository } from '../db/reading-repository';
import { createStoredEntryRevision, insertEntryRevision } from '../revision/materializer';
import {
  bumpAdvancedSearchFactRevision,
  markAdvancedSearchDocumentsDirty,
  readAdvancedSearchIndexState,
} from './generation-state';
import { createAdvancedSearchIndexBuilder } from './index-builder';
import { AdvancedSearchRepositoryError, createAdvancedSearchRepository } from './query-repository';

const RESOURCE_ROOT = resolve(import.meta.dir, '../../resources/advanced-search');

describe('advanced search query repository', () => {
  test('runs lexical, semantic, hybrid, filter trace, deterministic cursor, and unavailable paths', async () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    try {
      seedQueryFixture(database.connection);
      markAdvancedSearchDocumentsDirty(database.connection, ['entry-a', 'entry-b', 'entry-c'], 'entry-created', 100);
      const builder = createAdvancedSearchIndexBuilder({
        connection: database.connection,
        resourceRoot: RESOURCE_ROOT,
        now: () => 101,
      });
      await builder.rebuild();
      const repository = createAdvancedSearchRepository({
        connection: database.connection,
        resourceRoot: RESOURCE_ROOT,
        now: () => 102,
      });

      const lexicalQuery: EntryQueryV1 = {
        queryVersion: 1,
        text: { value: '长江大桥', retrieval: 'lexical' },
        filter: null,
        sort: { kind: 'relevance' },
        limit: 1,
      };
      const lexicalFirst = await repository.query(lexicalQuery);
      expect(lexicalFirst.hits).toHaveLength(1);
      expect(lexicalFirst.hits[0]?.entry.entry.id).toBe('entry-a');
      expect(lexicalFirst.hits[0]?.ranking.lexical?.matchedFields).toContain('title');
      expect(lexicalFirst.hits[0]?.ranking.semantic).toBeNull();
      expect(lexicalFirst.nextCursor).toBeString();

      const lexicalSecond = await repository.query({
        ...lexicalQuery,
        cursor: lexicalFirst.nextCursor ?? undefined,
      });
      expect(lexicalSecond.hits).toHaveLength(1);
      expect(lexicalSecond.hits[0]?.entry.entry.id).toBe('entry-b');
      expect(lexicalSecond.hits[0]?.ranking.overallRank).toBe(2);
      expect(lexicalSecond.nextCursor).toBeNull();

      const semantic = await repository.query({
        queryVersion: 1,
        text: { value: '人工智能检索系统', retrieval: 'semantic' },
        filter: null,
        sort: { kind: 'relevance' },
        limit: 10,
      });
      expect(semantic.hits).toHaveLength(3);
      expect(semantic.hits.every((hit) => hit.ranking.semantic !== null)).toBeTrue();
      expect(semantic.hits.every((hit) => hit.ranking.lexical === null)).toBeTrue();
      expect(semantic.hits[0]?.ranking.semantic?.bestChunk.excerpt.length).toBeGreaterThan(0);

      const hybrid = await repository.query({
        queryVersion: 1,
        text: { value: '长江大桥', retrieval: 'hybrid' },
        filter: {
          type: 'all',
          children: [
            { type: 'scope', scope: { kind: 'unread' } },
            { type: 'tags-all', tagIds: ['tag-engineering'] },
          ],
        },
        sort: { kind: 'relevance' },
        limit: 10,
      });
      expect(hybrid.hits.map((hit) => hit.entry.entry.id)).toEqual(['entry-a', 'entry-b']);
      for (const hit of hybrid.hits) {
        expect(hit.filterTrace?.type).toBe('all');
        expect(hit.filterTrace?.matched).toBeTrue();
        const lexicalRank = hit.ranking.lexical?.rank;
        const semanticRank = hit.ranking.semantic?.rank;
        const expectedScore =
          (lexicalRank === undefined ? 0 : 1 / (60 + lexicalRank)) +
          (semanticRank === undefined ? 0 : 1 / (60 + semanticRank));
        expect(hit.ranking.score).toBeCloseTo(expectedScore, 12);
      }

      const filterOnly = await repository.query({
        queryVersion: 1,
        text: null,
        filter: {
          type: 'any',
          children: [
            { type: 'scope', scope: { kind: 'archive' } },
            { type: 'tags-all', tagIds: ['tag-engineering'] },
          ],
        },
        sort: { kind: 'created-at', direction: 'asc' },
        limit: 10,
      });
      expect(filterOnly.hits.map((hit) => hit.entry.entry.id)).toEqual(['entry-a', 'entry-b', 'entry-c']);
      expect(filterOnly.hits.every((hit) => hit.ranking.score === null)).toBeTrue();

      bumpAdvancedSearchFactRevision(database.connection, 103);
      await expect(
        repository.query({
          ...lexicalQuery,
          cursor: lexicalFirst.nextCursor ?? undefined,
        }),
      ).rejects.toMatchObject({
        code: 'SEARCH_CURSOR_STALE',
      });

      const missingResourcesRepository = createAdvancedSearchRepository({
        connection: database.connection,
        resourceRoot: resolve(import.meta.dir, 'missing-resources'),
        now: () => 104,
      });
      await expect(missingResourcesRepository.query(lexicalQuery)).rejects.toBeInstanceOf(
        AdvancedSearchRepositoryError,
      );
      await expect(missingResourcesRepository.query(lexicalQuery)).rejects.toMatchObject({
        code: 'SEARCH_LEXICAL_UNAVAILABLE',
      });
      const state = readAdvancedSearchIndexState(database.connection);
      expect(state.lexical_status).toBe('unavailable');
      expect(state.lexical_error_code).toBe('SEARCH_LEXICAL_UNAVAILABLE');
      expect(state.lexical_error_message).not.toContain('/');
    } finally {
      database.close();
    }
  }, 60_000);

  test('evaluates one entry with complete lexical and current-fact filter traces', async () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    try {
      seedQueryFixture(database.connection);
      markAdvancedSearchDocumentsDirty(database.connection, ['entry-a', 'entry-b', 'entry-c'], 'entry-created', 100);
      await createAdvancedSearchIndexBuilder({
        connection: database.connection,
        resourceRoot: RESOURCE_ROOT,
        now: () => 101,
      }).rebuild();
      const evaluator = createAdvancedSearchEntryEvaluator({
        connection: database.connection,
        resourceRoot: RESOURCE_ROOT,
        now: () => 102,
      });
      const query: EntryQueryV1 = {
        queryVersion: 1,
        text: { value: '长江大桥', retrieval: 'lexical' },
        filter: {
          type: 'all',
          children: [
            { type: 'scope', scope: { kind: 'unread' } },
            { type: 'tags-all', tagIds: ['tag-engineering'] },
          ],
        },
        sort: { kind: 'relevance' },
        limit: 10,
      };

      const matched = evaluator.evaluate({ entryId: 'entry-a', query });
      const currentRevision = database.connection
        .query<{ id: string }, string>('SELECT id FROM entry_revisions WHERE entry_id = ? AND is_current = 1')
        .get('entry-a');
      expect(currentRevision).not.toBeNull();
      expect(matched.matched).toBeTrue();
      expect(matched.query.text?.value).toBe('长江大桥');
      expect(matched.lexical).toMatchObject({
        matched: true,
        matchedFields: ['title'],
      });
      expect(matched.lexical?.bm25).toBeNumber();
      expect(matched.lexical?.excerpt).toContain('长江大桥');
      expect(matched.indexedSource).toMatchObject({
        baseRevisionId: currentRevision?.id,
        contentSnapshotId: null,
        contentKind: 'feed-text',
        tagIds: ['tag-engineering'],
      });
      expect(matched.filterTrace).toEqual({
        type: 'all',
        matched: true,
        children: [
          { type: 'scope', matched: true, scope: { kind: 'unread' } },
          {
            type: 'tags-all',
            matched: true,
            tagIds: ['tag-engineering'],
            matchedTagIds: ['tag-engineering'],
          },
        ],
      });

      const unmatched = evaluator.evaluate({ entryId: 'entry-c', query });
      expect(unmatched).toMatchObject({
        entryId: 'entry-c',
        matched: false,
        lexical: {
          matched: false,
          bm25: null,
          matchedFields: [],
          excerpt: null,
        },
      });
      expect(unmatched.filterTrace).toEqual({
        type: 'all',
        matched: false,
        children: [
          { type: 'scope', matched: false, scope: { kind: 'unread' } },
          {
            type: 'tags-all',
            matched: false,
            tagIds: ['tag-engineering'],
            matchedTagIds: [],
          },
        ],
      });

      createReadingRepository(database.connection).setReadState('entry-a', 'mark-read', 103);
      const currentFact = evaluator.evaluate({ entryId: 'entry-a', query });
      expect(currentFact.matched).toBeFalse();
      expect(currentFact.lexical?.matched).toBeTrue();
      expect(currentFact.filterTrace?.matched).toBeFalse();
      expect(currentFact.filterTrace?.type === 'all' ? currentFact.filterTrace.children[0] : undefined).toEqual({
        type: 'scope',
        matched: false,
        scope: { kind: 'unread' },
      });
      expect(currentFact.indexedSource.indexGeneration).not.toBe(matched.indexedSource.indexGeneration);

      const filterOnly = evaluator.evaluate({
        entryId: 'entry-c',
        query: {
          queryVersion: 1,
          text: null,
          filter: { type: 'scope', scope: { kind: 'archive' } },
          sort: { kind: 'created-at', direction: 'desc' },
          limit: 10,
        },
      });
      expect(filterOnly).toMatchObject({
        entryId: 'entry-c',
        matched: true,
        lexical: null,
        filterTrace: { type: 'scope', matched: true, scope: { kind: 'archive' } },
      });

      for (const retrieval of ['semantic', 'hybrid'] as const) {
        expect(() =>
          evaluator.evaluate({
            entryId: 'entry-a',
            query: {
              ...query,
              text: { value: '长江大桥', retrieval },
            },
          }),
        ).toThrow('Rules only support lexical');
      }
      expect(() => evaluator.evaluate({ entryId: 'missing-entry', query })).toThrow(
        expect.objectContaining({ code: 'ENTRY_NOT_FOUND' }),
      );

      const activeGeneration = readAdvancedSearchIndexState(database.connection).active_lexical_build_generation;
      expect(activeGeneration).toBeString();
      database.connection
        .query(
          `UPDATE entry_search_lexical_fts
           SET title = ?
           WHERE build_generation = ? AND entry_id = ?`,
        )
        .run('tampered tokens', activeGeneration, 'entry-a');
      expect(() => evaluator.evaluate({ entryId: 'entry-a', query })).toThrow(
        expect.objectContaining({ code: 'SEARCH_INDEX_CORRUPTED' }),
      );
    } finally {
      database.close();
    }
  }, 60_000);
});

function seedQueryFixture(connection: import('bun:sqlite').Database): void {
  connection
    .query('INSERT INTO folders (id, parent_id, name, path_key, created_at_ms) VALUES (?, ?, ?, ?, ?)')
    .run('folder-root', null, '技术', '技术', 1);
  connection
    .query('INSERT INTO folders (id, parent_id, name, path_key, created_at_ms) VALUES (?, ?, ?, ?, ?)')
    .run('folder-child', 'folder-root', 'AI', '技术/AI', 2);
  connection
    .query(
      `INSERT INTO feeds (
         id, url, site_url, title, description, format, folder_id,
         last_checked_at_ms, last_successful_at_ms, etag, last_modified,
         last_http_status, consecutive_failure_count, last_error_code,
         last_error_message, last_error_at_ms, created_at_ms
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      'feed-1',
      'https://example.com/feed.xml',
      null,
      '技术周刊',
      null,
      'rss',
      'folder-child',
      1,
      1,
      null,
      null,
      200,
      0,
      null,
      null,
      null,
      1,
    );
  for (const tag of [
    ['tag-engineering', '工程'],
    ['tag-life', '生活'],
  ] as const) {
    connection
      .query(
        'INSERT INTO tags (id, name, normalized_name, version, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(tag[0], tag[1], tag[1], 1, 2, 2);
  }

  const entries = [
    {
      id: 'entry-a',
      sourceKey: 'source-a',
      title: '南京市长江大桥',
      summary: '城市工程',
      contentText: '人工智能检索与桥梁工程',
      createdAtMs: 10,
      tagId: 'tag-engineering',
      readAtMs: null,
      archivedAtMs: null,
    },
    {
      id: 'entry-b',
      sourceKey: 'source-b',
      title: 'Agent 系统',
      summary: '长江大桥的智能维护',
      contentText: '语义搜索和人工智能 Agent 系统',
      createdAtMs: 20,
      tagId: 'tag-engineering',
      readAtMs: null,
      archivedAtMs: null,
    },
    {
      id: 'entry-c',
      sourceKey: 'source-c',
      title: '周末阅读',
      summary: '咖啡与散步',
      contentText: '生活方式文章',
      createdAtMs: 30,
      tagId: 'tag-life',
      readAtMs: 31,
      archivedAtMs: 32,
    },
  ] as const;
  for (const entry of entries) {
    connection
      .query(
        `INSERT INTO entries (
           id, feed_id, source_key, url, title, author, summary,
           content_html, content_text, published_at_ms, updated_at_ms, created_at_ms
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.id,
        'feed-1',
        entry.sourceKey,
        `https://example.com/${entry.id}`,
        entry.title,
        '作者',
        entry.summary,
        null,
        entry.contentText,
        entry.createdAtMs,
        entry.createdAtMs,
        entry.createdAtMs,
      );
    const revision = createStoredEntryRevision(
      {
        id: entry.id,
        feedId: 'feed-1',
        sourceKey: entry.sourceKey,
        url: `https://example.com/${entry.id}`,
        title: entry.title,
        author: '作者',
        summary: entry.summary,
        contentHtml: null,
        contentText: entry.contentText,
        publishedAtMs: entry.createdAtMs,
        updatedAtMs: entry.createdAtMs,
        createdAtMs: entry.createdAtMs,
      },
      1,
      entry.createdAtMs,
      true,
    );
    insertEntryRevision(connection, revision);
    connection
      .query(
        `INSERT INTO entry_reading_states (
           entry_id, read_at_ms, starred_at_ms, saved_for_later_at_ms, archived_at_ms
         ) VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        entry.id,
        entry.readAtMs,
        entry.id === 'entry-a' ? 40 : null,
        entry.id === 'entry-b' ? 41 : null,
        entry.archivedAtMs,
      );
    connection
      .query('INSERT INTO entry_tag_assignments (entry_id, tag_id, assigned_at_ms) VALUES (?, ?, ?)')
      .run(entry.id, entry.tagId, entry.createdAtMs);
  }
}
