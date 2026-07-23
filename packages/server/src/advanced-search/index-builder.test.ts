import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { describe, expect, test } from 'bun:test';

import { createDatabase } from '../db/client';
import { createStoredEntryRevision, insertEntryRevision } from '../revision/materializer';
import { createAdvancedSearchIndexBuilder } from './index-builder';
import { markAdvancedSearchDocumentsDirty, readAdvancedSearchIndexState } from './generation-state';

const RESOURCE_ROOT = resolve(import.meta.dir, '../../resources/advanced-search');

describe('advanced search index builder', () => {
  test('publishes complete lexical and semantic generations and reuses unchanged embeddings', async () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    try {
      const longBody = Array.from({ length: 500 }, (_, index) => `人工智能${index}`).join(' ');
      seedSearchSource(database.connection, longBody);
      const targetRevision = markAdvancedSearchDocumentsDirty(database.connection, ['entry-1'], 'entry-created', 100);
      const builder = createAdvancedSearchIndexBuilder({
        connection: database.connection,
        resourceRoot: RESOURCE_ROOT,
        now: () => 101,
      });

      const first = await builder.rebuild();
      expect(first.documentRevision).toBe(targetRevision);
      expect(first.documentCount).toBe(1);
      expect(first.chunkCount).toBeGreaterThan(1);
      expect(first.reusedEmbeddingEntryCount).toBe(0);

      const firstState = readAdvancedSearchIndexState(database.connection);
      expect(firstState.lexical_status).toBe('ready');
      expect(firstState.semantic_status).toBe('ready');
      expect(firstState.active_lexical_build_generation).toBe(first.buildGeneration);
      expect(firstState.active_semantic_build_generation).toBe(first.buildGeneration);
      expect(firstState.active_lexical_document_revision).toBe(targetRevision);
      expect(firstState.active_semantic_document_revision).toBe(targetRevision);
      expect(
        database.connection
          .query<{ count: number }, []>('SELECT COUNT(*) AS count FROM entry_search_dirty_entries')
          .get(),
      ).toEqual({ count: 0 });
      expect(
        database.connection
          .query<
            {
              content_kind: string;
              content_snapshot_id: string;
              tag_ids_json: string;
              body_text: string;
              tags_tokens: string;
            },
            [string, string]
          >(
            `SELECT content_kind, content_snapshot_id, tag_ids_json, body_text, tags_tokens
               FROM entry_search_index_documents
               WHERE build_generation = ? AND entry_id = ?`,
          )
          .get(first.buildGeneration, 'entry-1'),
      ).toMatchObject({
        content_kind: 'web',
        content_snapshot_id: 'snapshot-1',
        tag_ids_json: '["tag-1"]',
        body_text: longBody,
        tags_tokens: '工程',
      });
      expect(
        database.connection
          .query<{ entry_id: string }, [string, string]>(
            `SELECT entry_id
               FROM entry_search_lexical_fts
               WHERE entry_search_lexical_fts MATCH ?
                 AND build_generation = ?`,
          )
          .get('"长江大桥"', first.buildGeneration),
      ).toEqual({ entry_id: 'entry-1' });
      expect(
        database.connection
          .query<
            { ordinal: number; body_token_start: number; body_token_end: number; embedding_length: number },
            string
          >(
            `SELECT
                 ordinal,
                 body_token_start,
                 body_token_end,
                 length(embedding) AS embedding_length
               FROM entry_search_embedding_chunks
               WHERE build_generation = ?
               ORDER BY ordinal ASC`,
          )
          .all(first.buildGeneration)
          .slice(0, 2),
      ).toEqual([
        { ordinal: 0, body_token_start: 0, body_token_end: 384, embedding_length: 2048 },
        { ordinal: 1, body_token_start: 320, body_token_end: 704, embedding_length: 2048 },
      ]);

      database.connection
        .query(
          `UPDATE entry_content_extraction_states
           SET status = 'failed',
               last_error_code = 'CONTENT_FETCH_FAILED',
               last_error_message = '受控抓取失败'
           WHERE base_revision_id = (
             SELECT id FROM entry_revisions WHERE entry_id = 'entry-1' AND is_current = 1
           )`,
        )
        .run();
      const second = await builder.rebuild();
      expect(second.buildGeneration).not.toBe(first.buildGeneration);
      expect(second.reusedEmbeddingEntryCount).toBe(1);
      expect(second.chunkCount).toBe(first.chunkCount);
      expect(
        database.connection
          .query<{ text_hash: string }, string>(
            `SELECT text_hash
               FROM entry_search_embedding_chunks
               WHERE build_generation = ?
               ORDER BY ordinal ASC`,
          )
          .all(second.buildGeneration),
      ).toEqual(
        database.connection
          .query<{ text_hash: string }, string>(
            `SELECT text_hash
               FROM entry_search_embedding_chunks
               WHERE build_generation = ?
               ORDER BY ordinal ASC`,
          )
          .all(first.buildGeneration),
      );
      expect(
        database.connection
          .query<{ content_kind: string; content_snapshot_id: string }, [string, string]>(
            `SELECT content_kind, content_snapshot_id
             FROM entry_search_index_documents
             WHERE build_generation = ? AND entry_id = ?`,
          )
          .get(second.buildGeneration, 'entry-1'),
      ).toEqual({ content_kind: 'web', content_snapshot_id: 'snapshot-1' });

      database.connection
        .query(
          `UPDATE entry_search_embedding_chunks
           SET embedding = zeroblob(2048)
           WHERE build_generation = ? AND entry_id = ? AND ordinal = 0`,
        )
        .run(second.buildGeneration, 'entry-1');
      await expect(builder.rebuild()).rejects.toThrow('non-ready capability');
      const corruptedState = readAdvancedSearchIndexState(database.connection);
      expect(corruptedState.lexical_status).toBe('ready');
      expect(corruptedState.semantic_status).toBe('failed');
      expect(corruptedState.semantic_error_code).toBe('SEARCH_SEMANTIC_BUILD_FAILED');
      expect(corruptedState.active_semantic_build_generation).toBe(second.buildGeneration);
    } finally {
      database.close();
    }
  }, 60_000);

  test('records explicit unavailable state when local search resources are unavailable', async () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    try {
      const builder = createAdvancedSearchIndexBuilder({
        connection: database.connection,
        resourceRoot: resolve(import.meta.dir, 'missing-resources'),
        now: () => 200,
      });
      await expect(builder.rebuild()).rejects.toThrow();
      const state = readAdvancedSearchIndexState(database.connection);
      expect(state.lexical_status).toBe('unavailable');
      expect(state.semantic_status).toBe('unavailable');
      expect(state.lexical_error_code).toBe('SEARCH_LEXICAL_UNAVAILABLE');
      expect(state.semantic_error_code).toBe('SEARCH_SEMANTIC_UNAVAILABLE');
      expect(state.lexical_error_request_id).toBeString();
      expect(state.semantic_error_request_id).toBeString();
    } finally {
      database.close();
    }
  });

  test('publishes semantic independently when lexical resources are unavailable', async () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const resourceRoot = createSubsetResourceRoot(['model', 'wasm', 'runtime', 'licenses']);
    try {
      seedSearchSource(database.connection, '语义能力仍可独立索引');
      markAdvancedSearchDocumentsDirty(database.connection, ['entry-1'], 'entry-created', 300);
      const builder = createAdvancedSearchIndexBuilder({
        connection: database.connection,
        resourceRoot,
        now: () => 301,
      });

      await expect(builder.rebuild()).rejects.toThrow('non-ready capability');
      const state = readAdvancedSearchIndexState(database.connection);
      expect(state.lexical_status).toBe('unavailable');
      expect(state.lexical_error_code).toBe('SEARCH_LEXICAL_UNAVAILABLE');
      expect(state.semantic_status).toBe('ready');
      expect(state.active_semantic_document_revision).toBe(state.document_revision);
    } finally {
      rmSync(resourceRoot, { recursive: true, force: true });
      database.close();
    }
  }, 60_000);

  test('publishes lexical independently when semantic resources are unavailable', async () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const resourceRoot = createSubsetResourceRoot(['jieba']);
    try {
      seedSearchSource(database.connection, '词法能力仍可独立索引');
      markAdvancedSearchDocumentsDirty(database.connection, ['entry-1'], 'entry-created', 400);
      const builder = createAdvancedSearchIndexBuilder({
        connection: database.connection,
        resourceRoot,
        now: () => 401,
      });

      await expect(builder.rebuild()).rejects.toThrow('non-ready capability');
      const state = readAdvancedSearchIndexState(database.connection);
      expect(state.lexical_status).toBe('ready');
      expect(state.active_lexical_document_revision).toBe(state.document_revision);
      expect(state.semantic_status).toBe('unavailable');
      expect(state.semantic_error_code).toBe('SEARCH_SEMANTIC_UNAVAILABLE');
    } finally {
      rmSync(resourceRoot, { recursive: true, force: true });
      database.close();
    }
  });
});

function createSubsetResourceRoot(directories: readonly string[]): string {
  const resourceRoot = mkdtempSync(join(tmpdir(), 'agent-collab-search-resources-'));
  for (const directory of directories) {
    symlinkSync(resolve(RESOURCE_ROOT, directory), resolve(resourceRoot, directory), 'dir');
  }
  return resourceRoot;
}

function seedSearchSource(connection: import('bun:sqlite').Database, webBody: string): void {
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
      null,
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
  connection
    .query(
      `INSERT INTO entries (
         id, feed_id, source_key, url, title, author, summary,
         content_html, content_text, published_at_ms, updated_at_ms, created_at_ms
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      'entry-1',
      'feed-1',
      'source-1',
      'https://example.com/entry',
      '南京市长江大桥 Agent 2026',
      '作者',
      'Feed 摘要',
      '<p>旧 Feed 正文</p>',
      '旧 Feed 正文',
      2,
      3,
      4,
    );
  const revision = createStoredEntryRevision(
    {
      id: 'entry-1',
      feedId: 'feed-1',
      sourceKey: 'source-1',
      url: 'https://example.com/entry',
      title: '南京市长江大桥 Agent 2026',
      author: '作者',
      summary: 'Feed 摘要',
      contentHtml: '<p>旧 Feed 正文</p>',
      contentText: '旧 Feed 正文',
      publishedAtMs: 2,
      updatedAtMs: 3,
      createdAtMs: 4,
    },
    1,
    4,
    true,
  );
  insertEntryRevision(connection, revision);
  connection
    .query(
      'INSERT INTO tags (id, name, normalized_name, version, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .run('tag-1', '工程', '工程', 1, 5, 5);
  connection
    .query('INSERT INTO entry_tag_assignments (entry_id, tag_id, assigned_at_ms) VALUES (?, ?, ?)')
    .run('entry-1', 'tag-1', 5);
  connection
    .query(
      `INSERT INTO entry_content_snapshots (
         id, entry_id, base_revision_id, extractor_version, source_url, final_url,
         title, byline, excerpt, content_html, content_text, content_hash, extracted_at_ms
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      'snapshot-1',
      'entry-1',
      revision.id,
      'readability-v1',
      'https://example.com/entry',
      'https://example.com/entry',
      null,
      null,
      null,
      `<p>${webBody}</p>`,
      webBody,
      'a'.repeat(64),
      6,
    );
  connection
    .query(
      `INSERT INTO entry_content_extraction_states (
         base_revision_id, entry_id, status, last_extractor_version, last_attempted_at_ms,
         last_http_status, last_error_code, last_error_message, latest_snapshot_id
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(revision.id, 'entry-1', 'succeeded', 'readability-v1', 6, 200, null, null, 'snapshot-1');
}
