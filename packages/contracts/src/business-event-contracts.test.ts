import { describe, expect, test } from 'bun:test';

import {
  agentRequestIdSchema,
  businessEventSchema,
  businessEventStreamFrameSchema,
  readingEntriesChangedBusinessEventSchema,
  readingScopeChangedBusinessEventSchema,
} from './index';

const counts = { inbox: 2, unread: 1, favorite: 0, later: 0, archive: 0 };
const unreadState = {
  entryId: 'entry-1',
  isRead: false,
  readAtMs: null,
  isStarred: false,
  starredAtMs: null,
  isSavedForLater: false,
  savedForLaterAtMs: null,
  isArchived: false,
  archivedAtMs: null,
} as const;
const base = {
  version: 1,
  eventId: 'event-1',
  sequence: 2,
  occurredAtMs: 1_000,
} as const;

describe('business event contracts', () => {
  test('strictly parses ready and Reading single, batch, and scope frames', () => {
    expect(
      businessEventStreamFrameSchema.parse({
        version: 1,
        kind: 'stream.ready',
        eventId: 'ready-1',
        sequence: 1,
        occurredAtMs: 900,
        connectionId: 'connection-1',
      }),
    ).toEqual({
      version: 1,
      kind: 'stream.ready',
      eventId: 'ready-1',
      sequence: 1,
      occurredAtMs: 900,
      connectionId: 'connection-1',
    });

    expect(
      businessEventSchema.parse({
        ...base,
        kind: 'reading.entries-changed',
        requestId: 'request-single',
        change: {
          type: 'entry',
          entryId: 'entry-1',
          command: 'mark-unread',
          result: { state: unreadState, counts },
        },
      }),
    ).toMatchObject({ kind: 'reading.entries-changed', change: { type: 'entry' } });
    expect(
      readingEntriesChangedBusinessEventSchema.parse({
        ...base,
        kind: 'reading.entries-changed',
        requestId: '  request-normalized  ',
        change: {
          type: 'entry',
          entryId: 'entry-1',
          command: 'mark-unread',
          result: { state: unreadState, counts },
        },
      }).requestId,
    ).toBe('request-normalized');

    expect(
      businessEventStreamFrameSchema.parse({
        ...base,
        eventId: 'event-2',
        sequence: 3,
        kind: 'reading.entries-changed',
        requestId: 'request-batch',
        change: {
          type: 'batch',
          entryIds: ['entry-1'],
          command: 'mark-unread',
          result: { items: [unreadState], affectedCount: 1, counts },
        },
      }),
    ).toMatchObject({ kind: 'reading.entries-changed', change: { type: 'batch' } });

    expect(
      businessEventSchema.parse({
        ...base,
        eventId: 'event-3',
        sequence: 4,
        kind: 'reading.scope-changed',
        requestId: 'request-scope',
        change: {
          scope: { kind: 'unread' },
          command: 'mark-read',
          committedAtMs: 950,
          result: { affectedCount: 1, counts },
        },
      }),
    ).toMatchObject({ kind: 'reading.scope-changed' });
  });

  test('trims surrounding spaces but rejects CR or LF anywhere in event identities', () => {
    const single = {
      ...base,
      eventId: '  event-normalized  ',
      kind: 'reading.entries-changed',
      requestId: 'request-single',
      change: {
        type: 'entry',
        entryId: 'entry-1',
        command: 'mark-unread',
        result: { state: unreadState, counts },
      },
    } as const;
    const ready = {
      version: 1,
      kind: 'stream.ready',
      eventId: '  ready-normalized  ',
      sequence: 1,
      occurredAtMs: 900,
      connectionId: '  connection-normalized  ',
    } as const;

    expect(readingEntriesChangedBusinessEventSchema.parse(single).eventId).toBe('event-normalized');
    expect(businessEventStreamFrameSchema.parse(ready)).toMatchObject({
      eventId: 'ready-normalized',
      connectionId: 'connection-normalized',
    });

    for (const identity of ['\revent', '\nevent', 'event\r', 'event\n', 'event\rid', 'event\nid']) {
      expect(() => readingEntriesChangedBusinessEventSchema.parse({ ...single, eventId: identity })).toThrow();
      expect(() => businessEventStreamFrameSchema.parse({ ...ready, connectionId: identity })).toThrow();
    }
  });

  test('rejects blank identities, invalid sequence and time, unknown fields, and inconsistent items', () => {
    const single = {
      ...base,
      kind: 'reading.entries-changed',
      requestId: 'request-single',
      change: {
        type: 'entry',
        entryId: 'entry-1',
        command: 'mark-unread',
        result: { state: unreadState, counts },
      },
    } as const;

    expect(() => businessEventSchema.parse({ ...single, eventId: ' ' })).toThrow();
    expect(() => businessEventSchema.parse({ ...single, requestId: ' ' })).toThrow();
    for (const requestId of ['request\rid', 'request\nid', '\rrequest', 'request\n']) {
      expect(agentRequestIdSchema.parse(requestId)).toBe(requestId.trim());
      expect(() => readingEntriesChangedBusinessEventSchema.parse({ ...single, requestId })).toThrow();
      expect(() =>
        readingScopeChangedBusinessEventSchema.parse({
          ...base,
          kind: 'reading.scope-changed',
          requestId,
          change: {
            scope: { kind: 'unread' },
            command: 'mark-read',
            committedAtMs: 950,
            result: { affectedCount: 1, counts },
          },
        }),
      ).toThrow();
    }
    expect(() => businessEventSchema.parse({ ...single, sequence: 0 })).toThrow();
    expect(() => businessEventSchema.parse({ ...single, occurredAtMs: -1 })).toThrow();
    expect(() => businessEventSchema.parse({ ...single, future: true })).toThrow();
    expect(() =>
      readingEntriesChangedBusinessEventSchema.parse({
        ...single,
        change: { ...single.change, entryId: 'entry-2' },
      }),
    ).toThrow();
    expect(() =>
      readingEntriesChangedBusinessEventSchema.parse({
        ...single,
        change: { ...single.change, command: 'mark-read' },
      }),
    ).toThrow();
    expect(() =>
      readingEntriesChangedBusinessEventSchema.parse({
        ...single,
        change: {
          type: 'batch',
          entryIds: ['entry-1', 'entry-2'],
          command: 'mark-unread',
          result: { items: [unreadState], affectedCount: 1, counts },
        },
      }),
    ).toThrow();
    expect(() =>
      readingEntriesChangedBusinessEventSchema.parse({
        ...single,
        change: {
          type: 'batch',
          entryIds: ['entry-1'],
          command: 'mark-read',
          result: { items: [unreadState], affectedCount: 1, counts },
        },
      }),
    ).toThrow();
    expect(() =>
      businessEventStreamFrameSchema.parse({
        version: 1,
        kind: 'stream.ready',
        eventId: 'ready-1',
        sequence: 1,
        occurredAtMs: 900,
        connectionId: '',
      }),
    ).toThrow();
  });
});
