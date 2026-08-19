import type { BusinessEvent } from '@agent-collab/contracts';
import { describe, expect, test, vi } from 'vitest';

import { IPC_CHANNELS } from '@/constants';
import { forwardBusinessEventsToWindow } from '@/local-service/business-event-forwarder';
import type { LocalServiceManager } from '@/local-service/manager';

describe('main-process business event forwarder', () => {
  test('sends manager events only on the fixed channel and unsubscribes when the window closes', () => {
    let managerListener: ((event: BusinessEvent) => void) | undefined;
    const unsubscribe = vi.fn();
    const manager = {
      subscribeBusinessEvents: (listener: (event: BusinessEvent) => void) => {
        managerListener = listener;
        return unsubscribe;
      },
    } as unknown as LocalServiceManager;
    const send = vi.fn();
    let closeListener: (() => void) | undefined;

    forwardBusinessEventsToWindow(manager, {
      send,
      onClosed: (listener) => {
        closeListener = listener;
      },
    });
    const event = { kind: 'event' } as unknown as BusinessEvent;
    managerListener?.(event);
    expect(send).toHaveBeenCalledWith(IPC_CHANNELS.BUSINESS_EVENT, event);

    closeListener?.();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });
});
