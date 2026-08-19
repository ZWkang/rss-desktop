import type { BusinessEvent } from '@agent-collab/contracts';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { subscribeBusinessEvents } from '@/actions/business-events';

const validEvent = {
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
      state: {
        entryId: 'entry-1',
        isRead: true,
        readAtMs: 200,
        isStarred: false,
        starredAtMs: null,
        isSavedForLater: false,
        savedForLaterAtMs: null,
        isArchived: false,
        archivedAtMs: null,
      },
      counts: { inbox: 1, unread: 0, favorite: 0, later: 0, archive: 0 },
    },
  },
} as const;

let rawListener: ((event: unknown) => void) | undefined;
const unsubscribeBridge = vi.fn();

beforeEach(() => {
  rawListener = undefined;
  unsubscribeBridge.mockClear();
  Object.defineProperty(window, 'agentCollab', {
    configurable: true,
    value: {
      platform: process.platform,
      subscribeBusinessEvents: (listener: (event: unknown) => void) => {
        rawListener = listener;
        return unsubscribeBridge;
      },
    } satisfies AgentCollabDesktopBridge,
  });
});

describe('business event renderer action', () => {
  test('re-parses valid events and forwards unsubscribe', () => {
    const listener = vi.fn<(event: BusinessEvent) => void>();
    const unsubscribe = subscribeBusinessEvents(listener);

    rawListener?.(validEvent);
    expect(listener).toHaveBeenCalledWith(validEvent);

    unsubscribe();
    expect(unsubscribeBridge).toHaveBeenCalledOnce();
  });

  test('surfaces malformed bridge payloads instead of delivering them', () => {
    const listener = vi.fn<(event: BusinessEvent) => void>();
    subscribeBusinessEvents(listener);

    expect(() => rawListener?.({ ...validEvent, sequence: 0 })).toThrow();
    expect(listener).not.toHaveBeenCalled();
  });
});
