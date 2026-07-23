import { resolve } from 'node:path';

import { describe, expect, test } from 'bun:test';

import type { Entry, Feed } from '@agent-collab/contracts';

import { createContentRepository } from '../db/content-repository';
import { createDatabase } from '../db/client';
import { createFeedRepository } from '../db/feed-repository';
import { createReadingRepository } from '../db/reading-repository';
import { createTagFeedTransactionConsumer, createTagRepository } from '../db/tag-repository';
import { createAdvancedSearchFeedTransactionConsumer } from './feed-consumer';
import { readAdvancedSearchIndexState } from './generation-state';
import { createAdvancedSearchIndexBuilder } from './index-builder';
import { createAdvancedSearchIndexWorker } from './index-worker';
import { createAdvancedSearchRepository } from './query-repository';

const RESOURCE_ROOT = resolve(import.meta.dir, '../../resources/advanced-search');
const FEED: Feed = {
  id: 'feed-1',
  url: 'https://example.com/feed.xml',
  siteUrl: null,
  title: '技术周刊',
  description: null,
  format: 'rss',
  folderId: null,
  lastCheckedAtMs: 1,
  lastSuccessfulAtMs: 1,
  lastHttpStatus: 200,
  consecutiveFailureCount: 0,
  lastError: null,
  entryCount: 0,
  createdAtMs: 1,
};
const ENTRY: Entry = {
  id: 'entry-1',
  feedId: FEED.id,
  sourceKey: 'source-1',
  url: 'https://example.com/entry',
  title: '初始标题',
  author: null,
  summary: '初始摘要',
  contentHtml: null,
  contentText: '初始正文',
  publishedAtMs: 2,
  updatedAtMs: 2,
  createdAtMs: 2,
};

describe('advanced search mutation integration', () => {
  test('marks only document mutations dirty and bumps reading-only facts without rebuilding embeddings', async () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    try {
      const feedRepository = createFeedRepository(database.connection, {
        transactionConsumers: [
          createTagFeedTransactionConsumer({ now: () => 10 }),
          createAdvancedSearchFeedTransactionConsumer({ now: () => 10 }),
        ],
      });
      feedRepository.createFeed(FEED, [ENTRY], {
        validators: { etag: null, lastModified: null },
      });
      expectState(database.connection, { factRevision: 1, documentRevision: 1, dirtyCount: 1 });
      expect(readDirtyReason(database.connection)).toBe('entry-created');

      const builder = createAdvancedSearchIndexBuilder({
        connection: database.connection,
        resourceRoot: RESOURCE_ROOT,
        now: () => 11,
      });
      await builder.rebuild();
      const built = readAdvancedSearchIndexState(database.connection);
      expectState(database.connection, { factRevision: 1, documentRevision: 1, dirtyCount: 0 });

      feedRepository.recordSuccessfulFetch(
        { ...FEED, lastCheckedAtMs: 12, lastSuccessfulAtMs: 12, entryCount: 1 },
        [ENTRY],
        { etag: null, lastModified: null },
      );
      expectState(database.connection, { factRevision: 1, documentRevision: 1, dirtyCount: 0 });

      feedRepository.recordSuccessfulFetch(
        {
          ...FEED,
          title: '重命名周刊',
          lastCheckedAtMs: 13,
          lastSuccessfulAtMs: 13,
          entryCount: 1,
        },
        [ENTRY],
        { etag: null, lastModified: null },
      );
      expectState(database.connection, { factRevision: 2, documentRevision: 2, dirtyCount: 1 });
      expect(readDirtyReason(database.connection)).toBe('feed-title-changed');

      const revisedEntry = { ...ENTRY, title: '修订标题', updatedAtMs: 14 };
      feedRepository.recordSuccessfulFetch(
        {
          ...FEED,
          title: '重命名周刊',
          lastCheckedAtMs: 14,
          lastSuccessfulAtMs: 14,
          entryCount: 1,
        },
        [revisedEntry],
        { etag: null, lastModified: null },
      );
      expectState(database.connection, { factRevision: 3, documentRevision: 3, dirtyCount: 1 });
      expect(readDirtyReason(database.connection)).toBe('entry-revised');

      const currentRevisionId = database.connection
        .query<{ id: string }, []>("SELECT id FROM entry_revisions WHERE entry_id = 'entry-1' AND is_current = 1")
        .get()?.id;
      if (currentRevisionId === undefined) throw new Error('Current revision fixture is missing');
      createContentRepository(database.connection).recordSuccess({
        entryId: ENTRY.id,
        baseRevisionId: currentRevisionId,
        extractorVersion: 'readability-v1',
        snapshotId: 'snapshot-1',
        sourceUrl: ENTRY.url!,
        finalUrl: ENTRY.url!,
        title: null,
        byline: null,
        excerpt: null,
        contentHtml: '<p>网页正文</p>',
        contentText: '网页正文',
        contentHash: 'a'.repeat(64),
        attemptedAtMs: 15,
        httpStatus: 200,
      });
      expectState(database.connection, { factRevision: 4, documentRevision: 4, dirtyCount: 1 });
      expect(readDirtyReason(database.connection)).toBe('effective-content-changed');

      const tags = createTagRepository(database.connection);
      tags.createTag({ id: 'tag-1', name: '工程', normalizedName: '工程', nowMs: 16 });
      tags.commandEntryTags({
        entryIds: [ENTRY.id],
        tagIds: ['tag-1'],
        command: 'add',
        nowMs: 16,
      });
      expectState(database.connection, { factRevision: 5, documentRevision: 5, dirtyCount: 1 });
      expect(readDirtyReason(database.connection)).toBe('tag-assignment-changed');
      tags.commandEntryTags({
        entryIds: [ENTRY.id],
        tagIds: ['tag-1'],
        command: 'add',
        nowMs: 17,
      });
      expectState(database.connection, { factRevision: 5, documentRevision: 5, dirtyCount: 1 });
      tags.renameTag({
        tagId: 'tag-1',
        name: '工程实践',
        normalizedName: '工程实践',
        expectedVersion: 1,
        nowMs: 18,
      });
      expectState(database.connection, { factRevision: 6, documentRevision: 6, dirtyCount: 1 });
      expect(readDirtyReason(database.connection)).toBe('tag-renamed');

      const reading = createReadingRepository(database.connection);
      reading.setReadState(ENTRY.id, 'mark-read', 19);
      const afterReading = readAdvancedSearchIndexState(database.connection);
      expect(afterReading.fact_revision).toBe(7);
      expect(afterReading.document_revision).toBe(6);
      expect(afterReading.active_semantic_build_generation).toBe(built.active_semantic_build_generation);
      expect(readDirtyReason(database.connection)).toBe('tag-renamed');
      reading.setReadState(ENTRY.id, 'mark-read', 20);
      expect(readAdvancedSearchIndexState(database.connection).fact_revision).toBe(7);

      database.connection.query('DELETE FROM entries WHERE id = ?').run(ENTRY.id);
      expectState(database.connection, { factRevision: 8, documentRevision: 7, dirtyCount: 0 });
    } finally {
      database.close();
    }
  }, 60_000);

  test('automatically rebuilds a current generation and never retries terminal failures', async () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const logger = {
      debug: () => {},
      info: () => {},
      warn: () => {},
      error: () => {},
      child() {
        return this;
      },
    };
    const feedRepository = createFeedRepository(database.connection, {
      transactionConsumers: [createAdvancedSearchFeedTransactionConsumer({ now: () => 30 })],
    });
    feedRepository.createFeed(FEED, [ENTRY], {
      validators: { etag: null, lastModified: null },
    });
    const builder = createAdvancedSearchIndexBuilder({
      connection: database.connection,
      resourceRoot: RESOURCE_ROOT,
      now: () => 31,
    });
    const repository = createAdvancedSearchRepository({
      connection: database.connection,
      resourceRoot: RESOURCE_ROOT,
    });
    const worker = createAdvancedSearchIndexWorker({
      repository,
      builder,
      logger,
      pollIntervalMs: 10,
    });
    try {
      worker.start();
      await waitFor(() => repository.getStatus().hybrid.status === 'ready');
      const firstGeneration = readAdvancedSearchIndexState(database.connection).active_semantic_build_generation;

      feedRepository.recordSuccessfulFetch(
        { ...FEED, lastCheckedAtMs: 32, lastSuccessfulAtMs: 32, entryCount: 1 },
        [{ ...ENTRY, contentText: '自动重建后的正文', updatedAtMs: 32 }],
        { etag: null, lastModified: null },
      );
      await waitFor(() => {
        const state = readAdvancedSearchIndexState(database.connection);
        return state.semantic_status === 'ready' && state.active_semantic_build_generation !== firstGeneration;
      });
      expect(repository.getStatus().dirtyEntryCount).toBe(0);

      database.connection.run(
        `UPDATE entry_search_index_state
           SET semantic_status = 'failed',
               semantic_error_code = 'SEARCH_SEMANTIC_BUILD_FAILED',
               semantic_error_message = 'Local semantic index build failed',
               semantic_error_request_id = 'terminal-request',
               target_semantic_build_generation = NULL`,
      );
      const terminalBuildNumber = readAdvancedSearchIndexState(database.connection).next_build_number;
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 40));
      expect(readAdvancedSearchIndexState(database.connection).next_build_number).toBe(terminalBuildNumber);

      database.connection.run(
        `UPDATE entry_search_index_state
         SET lexical_status = 'building',
             target_lexical_build_generation = NULL`,
      );
      await waitFor(() => readAdvancedSearchIndexState(database.connection).lexical_status === 'ready');
      const independentState = readAdvancedSearchIndexState(database.connection);
      expect(independentState.semantic_status).toBe('failed');
      expect(independentState.semantic_error_request_id).toBe('terminal-request');
      expect(independentState.next_build_number).toBe(terminalBuildNumber + 1);
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 40));
      expect(readAdvancedSearchIndexState(database.connection).next_build_number).toBe(terminalBuildNumber + 1);
    } finally {
      await worker.stop();
      database.close();
    }
  }, 60_000);
});

function expectState(
  connection: import('bun:sqlite').Database,
  expected: { factRevision: number; documentRevision: number; dirtyCount: number },
): void {
  const state = readAdvancedSearchIndexState(connection);
  const dirtyCount =
    connection.query<{ count: number }, []>('SELECT COUNT(*) AS count FROM entry_search_dirty_entries').get()?.count ??
    -1;
  expect({
    factRevision: state.fact_revision,
    documentRevision: state.document_revision,
    dirtyCount,
  }).toEqual(expected);
}

function readDirtyReason(connection: import('bun:sqlite').Database): string | null {
  return (
    connection
      .query<{ reason: string }, []>("SELECT reason FROM entry_search_dirty_entries WHERE entry_id = 'entry-1'")
      .get()?.reason ?? null
  );
}

async function waitFor(condition: () => boolean, timeoutMs = 10_000): Promise<void> {
  const startedAt = Date.now();
  while (!condition()) {
    if (Date.now() - startedAt > timeoutMs) throw new Error('Timed out waiting for advanced search state');
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 10));
  }
}
