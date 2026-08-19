import { beforeEach, describe, expect, test, vi } from 'vitest';

const electron = vi.hoisted(() => ({
  exposeInMainWorld: vi.fn(),
  on: vi.fn(),
  off: vi.fn(),
  postMessage: vi.fn(),
}));

vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: electron.exposeInMainWorld },
  ipcRenderer: { on: electron.on, off: electron.off, postMessage: electron.postMessage },
}));

import { IPC_CHANNELS } from '@/constants';

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
});

describe('business event preload bridge', () => {
  test('uses only the fixed channel and unregisters the exact listener', async () => {
    await import('@/preload');
    const bridge = electron.exposeInMainWorld.mock.calls.find(([name]) => name === 'agentCollab')?.[1] as
      AgentCollabDesktopBridge | undefined;
    expect(bridge).toBeDefined();
    expect(Object.keys(bridge ?? {}).sort()).toEqual(['platform', 'subscribeBusinessEvents']);

    const listener = vi.fn();
    const unsubscribe = bridge?.subscribeBusinessEvents(listener);
    expect(electron.on).toHaveBeenCalledOnce();
    const [channel, registered] = electron.on.mock.calls[0] as [string, (_event: unknown, payload: unknown) => void];
    expect(channel).toBe(IPC_CHANNELS.BUSINESS_EVENT);

    registered({}, { kind: 'payload' });
    expect(listener).toHaveBeenCalledWith({ kind: 'payload' });

    unsubscribe?.();
    expect(electron.off).toHaveBeenCalledWith(IPC_CHANNELS.BUSINESS_EVENT, registered);
  });
});
