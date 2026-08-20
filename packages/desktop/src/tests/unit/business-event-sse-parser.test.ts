import { describe, expect, test } from 'vitest';

import { createBusinessEventSseParser } from '@/local-service/business-event-sse-parser';

const ready = {
  version: 1,
  kind: 'stream.ready',
  eventId: 'ready-1',
  sequence: 1,
  occurredAtMs: 100,
  connectionId: 'connection-1',
} as const;
const state = {
  entryId: 'entry-1',
  isRead: true,
  readAtMs: 200,
  isStarred: false,
  starredAtMs: null,
  isSavedForLater: false,
  savedForLaterAtMs: null,
  isArchived: false,
  archivedAtMs: null,
} as const;
const event = {
  version: 1,
  kind: 'reading.entries-changed',
  eventId: 'event-2',
  sequence: 2,
  occurredAtMs: 200,
  requestId: 'request-1',
  change: {
    type: 'entry',
    entryId: 'entry-1',
    command: 'mark-read',
    result: {
      state,
      counts: { inbox: 1, unread: 0, favorite: 0, later: 0, archive: 0 },
    },
  },
} as const;

describe('business event SSE parser', () => {
  test('parses arbitrary byte chunks, CRLF/LF, and multiple consecutive events', () => {
    const parser = createBusinessEventSseParser();
    const source = `${encode(ready, '\r\n')}${encode(event, '\n')}`;
    const bytes = new TextEncoder().encode(source);
    const frames = [
      parser.push(bytes.slice(0, 5)),
      parser.push(bytes.slice(5, 37)),
      parser.push(bytes.slice(37, 91)),
      parser.push(bytes.slice(91)),
      parser.finish(),
    ].flat();

    expect(frames).toEqual([ready, event]);
  });

  test('ignores an identical business event duplicate without advancing the sequence', () => {
    const parser = createBusinessEventSseParser();
    expect(parser.push(new TextEncoder().encode(encode(ready)))).toEqual([ready]);
    expect(parser.push(new TextEncoder().encode(encode(event)))).toEqual([event]);

    expect(parser.push(new TextEncoder().encode(encode(event)))).toEqual([]);

    const nextEvent = {
      ...event,
      eventId: 'event-3',
      sequence: 3,
      occurredAtMs: 300,
      requestId: 'request-2',
    } as const;
    expect(parser.push(new TextEncoder().encode(encode(nextEvent)))).toEqual([nextEvent]);
  });

  test('rejects a conflicting duplicate business event id', () => {
    const parser = createBusinessEventSseParser();
    parser.push(new TextEncoder().encode(encode(ready)));
    parser.push(new TextEncoder().encode(encode(event)));

    expect(() =>
      parser.push(new TextEncoder().encode(encode({ ...event, occurredAtMs: event.occurredAtMs + 1 }))),
    ).toThrow('Conflicting duplicate business event id');
  });

  test('rejects missing ready, id mismatch, malformed JSON, sequence gaps, duplicates, and truncated frames', () => {
    expect(() => createBusinessEventSseParser().push(new TextEncoder().encode(encode(event)))).toThrow(
      'first SSE frame must be stream.ready',
    );
    expect(() =>
      createBusinessEventSseParser().push(
        new TextEncoder().encode(encode(ready).replace('id: ready-1', 'id: another-id')),
      ),
    ).toThrow('SSE id does not match');
    expect(() =>
      createBusinessEventSseParser().push(new TextEncoder().encode('event: business-event\nid: ready-1\ndata: {\n\n')),
    ).toThrow('valid JSON');

    const gap = createBusinessEventSseParser();
    gap.push(new TextEncoder().encode(encode(ready)));
    expect(() => gap.push(new TextEncoder().encode(encode({ ...event, sequence: 3 })))).toThrow('sequence');

    const duplicateSequence = createBusinessEventSseParser();
    duplicateSequence.push(new TextEncoder().encode(encode(ready)));
    duplicateSequence.push(new TextEncoder().encode(encode(event)));
    expect(() =>
      duplicateSequence.push(new TextEncoder().encode(encode({ ...event, eventId: 'event-3', sequence: 2 }))),
    ).toThrow('sequence');

    const duplicateId = createBusinessEventSseParser();
    duplicateId.push(new TextEncoder().encode(encode(ready)));
    expect(() => duplicateId.push(new TextEncoder().encode(encode({ ...event, eventId: ready.eventId })))).toThrow(
      'event id',
    );

    const truncated = createBusinessEventSseParser();
    truncated.push(new TextEncoder().encode('event: business-event\nid: ready-1'));
    expect(() => truncated.finish()).toThrow('truncated');
  });

  test('rejects multiline data, unknown SSE fields, and a second ready frame', () => {
    expect(() =>
      createBusinessEventSseParser().push(
        new TextEncoder().encode(`event: business-event\nid: ready-1\ndata: ${JSON.stringify(ready)}\ndata: {}\n\n`),
      ),
    ).toThrow('exactly one data line');
    expect(() =>
      createBusinessEventSseParser().push(
        new TextEncoder().encode(`event: business-event\nid: ready-1\nretry: 100\ndata: ${JSON.stringify(ready)}\n\n`),
      ),
    ).toThrow('Unsupported SSE field');

    const parser = createBusinessEventSseParser();
    parser.push(new TextEncoder().encode(encode(ready)));
    expect(() => parser.push(new TextEncoder().encode(encode({ ...ready, eventId: 'ready-2', sequence: 2 })))).toThrow(
      'only be sent once',
    );
  });
});

function encode(frame: object, newline = '\n'): string {
  const eventId = 'eventId' in frame ? String(frame.eventId) : '';
  return ['event: business-event', `data: ${JSON.stringify(frame)}`, `id: ${eventId}`, '', ''].join(newline);
}
