import type { Entry, Feed } from '@agent-collab/contracts';
import { businessEventStreamFrameSchema } from '@agent-collab/contracts';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { Hono } from 'hono';

import { createDatabase, type AgentCollabDatabase } from '../db/client';
import { createFeedRepository } from '../db/feed-repository';
import { createReadingRepository } from '../db/reading-repository';
import { createBusinessEventBus, type BusinessEventBus } from '../events/business-event-bus';
import { createLocalApiAuth } from '../middleware/local-api-auth';
import { requestContext } from '../middleware/request-context';
import { createReadingService } from '../reading/service';
import type { AppBindings } from '../types';
import { createBusinessEventRoutes } from './events';
import { createReadingRoutes } from './reading';

const TOKEN = 'local-secret-token';
const feed: Feed = {
  id: 'feed-1',
  url: 'https://example.com/feed.xml',
  siteUrl: null,
  title: 'Sensitive feed title',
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
const entry: Entry = {
  id: 'entry-1',
  feedId: feed.id,
  sourceKey: 'source-1',
  url: null,
  title: 'Sensitive article title',
  author: null,
  summary: 'Sensitive summary',
  contentHtml: '<p>Sensitive body</p>',
  contentText: 'Sensitive body',
  publishedAtMs: null,
  updatedAtMs: null,
  createdAtMs: 2,
};

let database: AgentCollabDatabase;
let eventBus: BusinessEventBus;
let app: Hono<AppBindings>;

beforeEach(() => {
  database = createDatabase({ path: ':memory:' });
  database.initialize();
  createFeedRepository(database.connection).createFeed(feed, [entry], {
    validators: { etag: null, lastModified: null },
  });
  let nextId = 1;
  eventBus = createBusinessEventBus({
    now: () => 1_000 + nextId,
    createId: () => `stream-id-${nextId++}`,
  });
  const readingService = createReadingService({
    repository: createReadingRepository(database.connection),
    eventBus,
    now: () => 500,
  });
  app = new Hono<AppBindings>();
  app.use('*', requestContext);
  app.use('/api/*', createLocalApiAuth(TOKEN));
  app.route('/api/events', createBusinessEventRoutes(eventBus));
  app.route('/api/reading', createReadingRoutes(readingService));
});

afterEach(() => database.close());

describe('GET /api/events', () => {
  test('requires the existing Bearer token', async () => {
    const response = await app.request('/api/events');
    expect(response.status).toBe(401);
    expect(response.headers.get('content-type')).toContain('application/json');
  });

  test('streams ready first, then committed single, batch, and scope events with matching SSE ids', async () => {
    const response = await app.request('/api/events', {
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    expect(response.headers.get('cache-control')).toBe('no-cache');
    expect(response.body).not.toBeNull();

    const stream = createSseReader(response.body!);
    const ready = await stream.next();
    expect(ready.event).toBe('business-event');
    expect(ready.id).toBe(ready.frame.eventId);
    expect(ready.frame.kind).toBe('stream.ready');

    const listenerFailure = new Error('subscriber projection failed');
    const subscriberErrors: unknown[] = [];
    eventBus.subscribe(
      () => {
        throw listenerFailure;
      },
      (error) => subscriberErrors.push(error),
    );
    await command('/api/reading/entries/entry-1/commands', { command: 'mark-read' }, 'single-request');
    expect(subscriberErrors).toEqual([listenerFailure]);
    const single = await stream.next();
    expect(single.id).toBe(single.frame.eventId);
    expect(single.frame).toMatchObject({
      kind: 'reading.entries-changed',
      requestId: 'single-request',
      change: { type: 'entry', entryId: 'entry-1' },
    });

    await command(
      '/api/reading/entries/batch-commands',
      { entryIds: ['entry-1'], command: 'mark-unread' },
      'batch-request',
    );
    const batch = await stream.next();
    expect(batch.frame).toMatchObject({
      kind: 'reading.entries-changed',
      requestId: 'batch-request',
      change: { type: 'batch', entryIds: ['entry-1'] },
    });

    await command('/api/reading/scope-commands', { scope: { kind: 'unread' }, command: 'mark-read' }, 'scope-request');
    const scope = await stream.next();
    expect(scope.frame).toMatchObject({ kind: 'reading.scope-changed', requestId: 'scope-request' });
    expect([ready.frame.sequence, single.frame.sequence, batch.frame.sequence, scope.frame.sequence]).toEqual([
      1, 2, 3, 4,
    ]);

    const raw = [ready.raw, single.raw, batch.raw, scope.raw].join('\n');
    expect(raw).not.toContain(TOKEN);
    expect(raw).not.toContain('Sensitive article title');
    expect(raw).not.toContain('Sensitive body');

    await stream.cancel();
    await Bun.sleep(0);
    expect(eventBus.subscriberCount()).toBe(0);
  });
});

async function command(path: string, body: unknown, requestId: string): Promise<void> {
  const response = await app.request(path, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${TOKEN}`,
      'content-type': 'application/json',
      'x-request-id': requestId,
    },
    body: JSON.stringify(body),
  });
  expect(response.status).toBe(200);
}

type ParsedSseEvent = {
  raw: string;
  id: string;
  event: string;
  frame: ReturnType<typeof businessEventStreamFrameSchema.parse>;
};

function createSseReader(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffered = '';
  return {
    async next(): Promise<ParsedSseEvent> {
      while (!buffered.includes('\n\n')) {
        const chunk = await reader.read();
        if (chunk.done) throw new Error('SSE stream ended before the next event');
        buffered += decoder.decode(chunk.value, { stream: true }).replaceAll('\r\n', '\n');
      }
      const boundary = buffered.indexOf('\n\n');
      const raw = buffered.slice(0, boundary);
      buffered = buffered.slice(boundary + 2);
      const fields = new Map(
        raw.split('\n').map((line) => {
          const separator = line.indexOf(':');
          return [line.slice(0, separator), line.slice(separator + 1).trimStart()] as const;
        }),
      );
      const id = fields.get('id');
      const event = fields.get('event');
      const data = fields.get('data');
      if (id === undefined || event === undefined || data === undefined)
        throw new Error(`Incomplete SSE event: ${raw}`);
      return { raw, id, event, frame: businessEventStreamFrameSchema.parse(JSON.parse(data)) };
    },
    cancel: () => reader.cancel(),
  };
}
