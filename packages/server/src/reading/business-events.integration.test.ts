import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { BusinessEvent, Entry, Feed } from '@agent-collab/contracts';
import { describe, expect, test } from 'bun:test';

import { createDatabase } from '../db/client';
import { createFeedRepository } from '../db/feed-repository';
import { createReadingRepository } from '../db/reading-repository';
import { createBusinessEventBus } from '../events/business-event-bus';
import { createReadingService } from './service';

const feed: Feed = {
  id: 'feed-1',
  url: 'https://example.com/feed.xml',
  siteUrl: null,
  title: 'Feed',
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
const entries: Entry[] = ['entry-1', 'entry-2'].map((id, index) => ({
  id,
  feedId: feed.id,
  sourceKey: id,
  url: null,
  title: id,
  author: null,
  summary: null,
  contentHtml: null,
  contentText: id,
  publishedAtMs: null,
  updatedAtMs: null,
  createdAtMs: 10 - index,
}));

describe('ReadingService business events', () => {
  test('publishes source-independent confirmed facts after successful transactions and nothing for failures', () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-reading-events-'));
    const database = createDatabase({ path: join(directory, 'reading.sqlite') });
    database.initialize();
    createFeedRepository(database.connection).createFeed(feed, entries, {
      validators: { etag: null, lastModified: null },
    });

    let nextId = 1;
    const eventBus = createBusinessEventBus({
      now: () => 1_000 + nextId,
      createId: () => `event-${nextId++}`,
    });
    const received: BusinessEvent[] = [];
    const unsubscribe = eventBus.subscribe(
      (event) => received.push(event),
      (error) => {
        throw error;
      },
    );
    const service = createReadingService({
      repository: createReadingRepository(database.connection),
      eventBus,
      now: () => 500,
    });

    try {
      service.command('entry-1', { command: 'mark-read' }, { requestId: 'mcp-request-1' });
      service.command('entry-1', { command: 'mark-read' }, { requestId: 'desktop-request-2' });
      service.commandBatch(
        { entryIds: ['entry-1', 'entry-2'], command: 'mark-unread' },
        { requestId: 'mcp-request-3' },
      );
      service.commandScope({ scope: { kind: 'unread' }, command: 'mark-read' }, { requestId: 'desktop-request-4' });

      expect(received.map((event) => [event.sequence, event.eventId, event.requestId, event.kind])).toEqual([
        [2, 'event-1', 'mcp-request-1', 'reading.entries-changed'],
        [3, 'event-2', 'desktop-request-2', 'reading.entries-changed'],
        [4, 'event-3', 'mcp-request-3', 'reading.entries-changed'],
        [5, 'event-4', 'desktop-request-4', 'reading.scope-changed'],
      ]);
      expect(received[0]).toMatchObject({
        change: { type: 'entry', entryId: 'entry-1', result: { state: { isRead: true } } },
      });
      expect(received[1]).toMatchObject({
        change: { type: 'entry', entryId: 'entry-1', result: { state: { isRead: true } } },
      });
      expect(received[2]).toMatchObject({
        change: {
          type: 'batch',
          entryIds: ['entry-1', 'entry-2'],
          result: { affectedCount: 1, items: [{ isRead: false }, { isRead: false }] },
        },
      });
      expect(received[3]).toMatchObject({ change: { committedAtMs: 500, result: { affectedCount: 2 } } });
      expect(Object.isFrozen(received[0])).toBe(true);
      expect(Object.isFrozen(received[0]?.change)).toBe(true);

      expect(() => service.command('missing', { command: 'mark-read' }, { requestId: 'failed-single' })).toThrow(
        'Entry not found',
      );
      expect(() =>
        service.commandBatch(
          { entryIds: ['entry-1', 'missing'], command: 'mark-unread' },
          { requestId: 'failed-batch' },
        ),
      ).toThrow('Entry not found');
      expect(() =>
        service.commandScope(
          { scope: { kind: 'folder', folderId: 'missing' }, command: 'mark-read' },
          { requestId: 'failed-scope' },
        ),
      ).toThrow('Folder not found');

      database.connection.exec(`
        CREATE TRIGGER abort_reading_state_update
        BEFORE UPDATE ON entry_reading_states
        BEGIN
          SELECT RAISE(ABORT, 'forced reading rollback');
        END;
      `);
      expect(() =>
        service.command('entry-1', { command: 'mark-unread' }, { requestId: 'rolled-back-command' }),
      ).toThrow('forced reading rollback');
      expect(
        service
          .listEntries({ scope: { kind: 'feed', feedId: feed.id }, limit: 50 })
          .entries.find((item) => item.entry.id === 'entry-1')?.state.isRead,
      ).toBe(true);
      expect(received).toHaveLength(4);
    } finally {
      unsubscribe();
      database.close();
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
