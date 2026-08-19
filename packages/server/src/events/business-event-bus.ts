import { randomUUID } from 'node:crypto';

import {
  businessEventReadyFrameSchema,
  businessEventSchema,
  type BusinessEvent,
  type BusinessEventReadyFrame,
  type ReadingEntriesChangedBusinessEvent,
  type ReadingScopeChangedBusinessEvent,
} from '@agent-collab/contracts';

export type BusinessEventPayload =
  | Pick<ReadingEntriesChangedBusinessEvent, 'kind' | 'requestId' | 'change'>
  | Pick<ReadingScopeChangedBusinessEvent, 'kind' | 'requestId' | 'change'>;

export type BusinessEventBus = {
  currentSequence: () => number;
  subscriberCount: () => number;
  createReadyFrame: () => BusinessEventReadyFrame;
  publish: (payload: BusinessEventPayload) => BusinessEvent;
  subscribe: (listener: (event: BusinessEvent) => void, onError: (error: unknown) => void) => () => void;
};

export type CreateBusinessEventBusOptions = {
  now?: () => number;
  createId?: () => string;
};

type Subscriber = {
  listener: (event: BusinessEvent) => void;
  onError: (error: unknown) => void;
};

export function createBusinessEventBus(options: CreateBusinessEventBusOptions = {}): BusinessEventBus {
  const now = options.now ?? Date.now;
  const createId = options.createId ?? randomUUID;
  const subscribers = new Set<Subscriber>();
  let sequence = 1;

  return {
    currentSequence: () => sequence,
    subscriberCount: () => subscribers.size,
    createReadyFrame: () =>
      deepFreeze(
        businessEventReadyFrameSchema.parse({
          version: 1,
          kind: 'stream.ready',
          eventId: createId(),
          sequence,
          occurredAtMs: now(),
          connectionId: createId(),
        }),
      ),
    publish: (payload) => {
      const event = deepFreeze(
        businessEventSchema.parse({
          version: 1,
          eventId: createId(),
          sequence: ++sequence,
          occurredAtMs: now(),
          ...payload,
        }),
      );
      for (const subscriber of Array.from(subscribers)) {
        try {
          subscriber.listener(event);
        } catch (error) {
          subscribers.delete(subscriber);
          try {
            subscriber.onError(error);
          } catch (handlerError) {
            console.error('Business event subscriber error handler failed', handlerError);
          }
        }
      }
      return event;
    },
    subscribe: (listener, onError) => {
      const subscriber = { listener, onError };
      subscribers.add(subscriber);
      return () => subscribers.delete(subscriber);
    },
  };
}

function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
  return Object.freeze(value);
}
