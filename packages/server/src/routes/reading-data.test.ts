import {
  parseReadingDataDocument,
  readingDataExportResponseSchema,
  readingDataPreviewResponseSchema,
  readingDataRestoreResponseSchema,
  serializeReadingDataDocument,
  type Entry,
  type Feed,
} from '@agent-collab/contracts';
import { describe, expect, test } from 'bun:test';
import { Hono } from 'hono';

import { createDatabase } from '../db/client';
import { createFeedRepository } from '../db/feed-repository';
import { createReadingDataRepository } from '../db/reading-data-repository';
import { normalizeFeedUrl } from '../feed/fetcher';
import { requestContext } from '../middleware/request-context';
import { createReadingDataService, ReadingDataServiceError, type ReadingDataService } from '../reading-data/service';
import { createReadingDataRoutes } from './reading-data';
import type { AppBindings } from '../types';

const EMPTY_PREVIEW = {
  summary: { matchedCount: 0, changedCount: 0, unchangedCount: 0, unmatchedCount: 0 },
  entries: [],
  scopePositions: [],
};

function appFor(service: ReadingDataService): Hono<AppBindings> {
  const app = new Hono<AppBindings>();
  app.use('*', requestContext);
  app.route('/api/reading-data', createReadingDataRoutes(service));
  return app;
}

describe('reading data routes', () => {
  test('exports, previews and restores real SQLite facts through public routes', async () => {
    const database = createDatabase({ path: ':memory:' });
    database.initialize();
    const feedUrl = normalizeFeedUrl('https://example.com/feed');
    createFeedRepository(database.connection).createFeed(
      feed('feed-1', feedUrl),
      [entry('entry-1', 'feed-1', 'source:one')],
      { validators: { etag: null, lastModified: null } },
    );
    const app = appFor(
      createReadingDataService({
        repository: createReadingDataRepository(database.connection, { normalizeFeedUrl }),
        normalizeFeedUrl,
        now: () => 500,
      }),
    );

    try {
      const exported = readingDataExportResponseSchema.parse(
        await (await app.request('/api/reading-data/export')).json(),
      );
      const parsed = parseReadingDataDocument(exported.data.document);
      expect(parsed.entries).toHaveLength(1);
      const document = serializeReadingDataDocument({
        ...parsed,
        entries: parsed.entries.map((item) => ({
          ...item,
          state: { ...item.state, isRead: true, readAtMs: 10 },
        })),
      });

      const before = database.connection.query('SELECT * FROM entry_reading_states WHERE entry_id = ?').get('entry-1');
      const preview = readingDataPreviewResponseSchema.parse(
        await (await app.request('/api/reading-data/preview', documentRequest(document))).json(),
      );
      expect(preview.data.summary.changedCount).toBe(1);
      expect(database.connection.query('SELECT * FROM entry_reading_states WHERE entry_id = ?').get('entry-1')).toEqual(
        before,
      );

      const restored = readingDataRestoreResponseSchema.parse(
        await (await app.request('/api/reading-data/restore', documentRequest(document))).json(),
      );
      expect(restored.data.summary.changedCount).toBe(1);
      expect(
        database.connection.query('SELECT read_at_ms FROM entry_reading_states WHERE entry_id = ?').get('entry-1'),
      ).toEqual({ read_at_ms: 10 });
      const repeated = readingDataRestoreResponseSchema.parse(
        await (await app.request('/api/reading-data/restore', documentRequest(document))).json(),
      );
      expect(repeated.data.summary.changedCount).toBe(0);
    } finally {
      database.close();
    }
  });

  test('maps malformed request JSON and invalid or unknown-version documents with request ids', async () => {
    const service: ReadingDataService = {
      export: () => ({ document: '{}\n', suggestedFileName: 'reading.json' }),
      preview: () => {
        throw new ReadingDataServiceError('READING_DATA_INVALID_DOCUMENT', 'Unsupported version 2');
      },
      restore: () => EMPTY_PREVIEW,
    };
    const app = appFor(service);
    const malformed = await app.request('/api/reading-data/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{',
    });
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toMatchObject({
      success: false,
      error: { code: 'INVALID_REQUEST', requestId: expect.any(String) },
    });
    const invalidShape = await app.request('/api/reading-data/restore', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: '/tmp/backup.json' }),
    });
    expect(invalidShape.status).toBe(400);
    expect(await invalidShape.json()).toMatchObject({
      success: false,
      error: { code: 'INVALID_REQUEST', requestId: expect.any(String) },
    });
    const unknownVersion = await app.request('/api/reading-data/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ document: '{"version":2}' }),
    });
    expect(unknownVersion.status).toBe(422);
    expect(await unknownVersion.json()).toMatchObject({
      success: false,
      error: {
        code: 'READING_DATA_INVALID_DOCUMENT',
        message: 'Unsupported version 2',
        requestId: expect.any(String),
      },
    });
  });
});

function documentRequest(document: string): RequestInit {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ document }),
  };
}

function feed(id: string, url: string): Feed {
  return {
    id,
    url,
    siteUrl: null,
    title: id,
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
}

function entry(id: string, feedId: string, sourceKey: string): Entry {
  return {
    id,
    feedId,
    sourceKey,
    url: null,
    title: id,
    author: null,
    summary: null,
    contentHtml: null,
    contentText: id,
    publishedAtMs: null,
    updatedAtMs: null,
    createdAtMs: 1,
  };
}
