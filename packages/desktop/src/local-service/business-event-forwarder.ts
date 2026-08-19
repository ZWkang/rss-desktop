import type { BusinessEvent } from '@agent-collab/contracts';

import { IPC_CHANNELS } from '../constants';
import type { LocalServiceManager } from './manager';

export type BusinessEventWindowTarget = {
  send: (channel: string, event: BusinessEvent) => void;
  onClosed: (listener: () => void) => void;
};

export function forwardBusinessEventsToWindow(
  manager: LocalServiceManager,
  target: BusinessEventWindowTarget,
): () => void {
  let active = true;
  const unsubscribeManager = manager.subscribeBusinessEvents((event) => {
    target.send(IPC_CHANNELS.BUSINESS_EVENT, event);
  });
  const unsubscribe = (): void => {
    if (!active) return;
    active = false;
    unsubscribeManager();
  };
  target.onClosed(unsubscribe);
  return unsubscribe;
}
