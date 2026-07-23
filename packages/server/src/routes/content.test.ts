import { describe, expect, test } from 'bun:test';
import {
  apiErrorResponseSchema,
  entryContentDetailResponseSchema,
  entryContentExtractionResponseSchema,
  type EntryContentDetail,
} from '@agent-collab/contracts';
import { Hono } from 'hono';

import { ContentOperationError } from '../content/errors';
import type { ContentService } from '../content/service';
import type { Logger } from '../lib/logger';
import { createErrorHandler } from '../middleware/error-handler';
import { requestContext } from '../middleware/request-context';
import type { AppBindings } from '../types';
import { createEntryContentRoutes } from './content';

const detail: EntryContentDetail = {
  entryId: 'entry-1',
  baseRevisionId: 'revision-1',
  currentExtractorVersion: 'readability-v1',
  sourceUrl: 'https://example.com/posts/1',
  extractionState: {
    status: 'not-requested',
    baseRevisionId: 'revision-1',
    currentExtractorVersion: 'readability-v1',
    latestSnapshot: null,
  },
  effectiveContent: {
    source: 'feed-text',
    contentHtml: null,
    contentText: 'Feed 正文',
    snapshotId: null,
  },
};

const noop = (): void => {};
const logger: Logger = {
  debug: noop,
  info: noop,
  warn: noop,
  error: noop,
  child: () => logger,
};

function createTestApp(service: ContentService): Hono<AppBindings> {
  const app = new Hono<AppBindings>();
  app.use('*', requestContext);
  app.onError(createErrorHandler(logger));
  app.route('/api/entries', createEntryContentRoutes(service));
  return app;
}

describe('entry content routes', () => {
  test('returns schema-validated GET detail and explicit POST extraction without accepting a URL', async () => {
    const requestedEntryIds: string[] = [];
    const service: ContentService = {
      getEntryContent: (entryId) => {
        requestedEntryIds.push(entryId);
        return detail;
      },
      extractEntryContent: async (entryId) => {
        requestedEntryIds.push(entryId);
        return {
          status: 'created',
          detail: {
            ...detail,
            extractionState: {
              status: 'succeeded',
              baseRevisionId: detail.baseRevisionId,
              lastExtractorVersion: 'readability-v1',
              lastAttemptedAtMs: 2_000,
              lastHttpStatus: 200,
              latestSnapshot: {
                id: 'snapshot-1',
                entryId,
                baseRevisionId: detail.baseRevisionId,
                extractorVersion: 'readability-v1',
                sourceUrl: detail.sourceUrl!,
                finalUrl: detail.sourceUrl!,
                title: null,
                byline: null,
                excerpt: null,
                contentHtml: '<p>网页正文</p>',
                contentText: '网页正文',
                contentHash: 'a'.repeat(64),
                extractedAtMs: 2_000,
              },
            },
            effectiveContent: {
              source: 'web-snapshot',
              contentHtml: '<p>网页正文</p>',
              contentText: '网页正文',
              snapshotId: 'snapshot-1',
            },
          },
        };
      },
    };
    const app = createTestApp(service);
    const getResponse = await app.request('/api/entries/entry-1/content');
    expect(getResponse.status).toBe(200);
    expect(entryContentDetailResponseSchema.parse(await getResponse.json()).data.entryId).toBe('entry-1');

    const postResponse = await app.request('/api/entries/entry-1/content/extraction', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: 'https://attacker.example/private', extractorVersion: 'attacker-v1' }),
    });
    expect(postResponse.status).toBe(200);
    expect(entryContentExtractionResponseSchema.parse(await postResponse.json()).data.status).toBe('created');
    expect(requestedEntryIds).toEqual(['entry-1', 'entry-1']);
  });

  test('maps every stable content error to its HTTP status and preserves request ids', async () => {
    const expected = [
      ['CONTENT_ENTRY_NOT_FOUND', 404],
      ['CONTENT_SOURCE_URL_MISSING', 422],
      ['CONTENT_URL_BLOCKED', 403],
      ['CONTENT_REDIRECT_BLOCKED', 403],
      ['CONTENT_FETCH_FAILED', 502],
      ['CONTENT_HTTP_ERROR', 502],
      ['CONTENT_TYPE_BLOCKED', 415],
      ['CONTENT_TOO_LARGE', 413],
      ['CONTENT_PARSE_FAILED', 422],
      ['CONTENT_NO_ARTICLE', 422],
      ['CONTENT_BASE_REVISION_CHANGED', 409],
    ] as const;
    for (const [code, status] of expected) {
      const service: ContentService = {
        getEntryContent: () => {
          throw new ContentOperationError(code, '稳定正文错误');
        },
        extractEntryContent: async () => {
          throw new ContentOperationError(code, '稳定正文错误');
        },
      };
      const response = await createTestApp(service).request('/api/entries/entry-1/content', {
        headers: { 'x-request-id': `request-${code}` },
      });
      expect(response.status).toBe(status);
      expect(apiErrorResponseSchema.parse(await response.json()).error).toEqual({
        code,
        message: '稳定正文错误',
        requestId: `request-${code}`,
      });
    }
  });

  test('lets malformed success and unknown errors reach the global error boundary', async () => {
    const malformedService: ContentService = {
      getEntryContent: () => ({ ...detail, entryId: '' }),
      extractEntryContent: async () => {
        throw new Error('unknown extraction failure');
      },
    };
    const app = createTestApp(malformedService);
    const malformed = await app.request('/api/entries/entry-1/content', {
      headers: { 'x-request-id': 'malformed-success' },
    });
    expect(malformed.status).toBe(500);
    expect(apiErrorResponseSchema.parse(await malformed.json()).error).toMatchObject({
      code: 'INTERNAL_SERVER_ERROR',
      requestId: 'malformed-success',
    });
    const unknown = await app.request('/api/entries/entry-1/content/extraction', {
      method: 'POST',
      headers: { 'x-request-id': 'unknown-error' },
    });
    expect(unknown.status).toBe(500);
    expect(apiErrorResponseSchema.parse(await unknown.json()).error).toMatchObject({
      code: 'INTERNAL_SERVER_ERROR',
      requestId: 'unknown-error',
    });
  });
});
