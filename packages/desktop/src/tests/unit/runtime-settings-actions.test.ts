import { beforeEach, describe, expect, test, vi } from 'vitest';

const runtimeSettingsClient = vi.hoisted(() => ({ getSettings: vi.fn(), updateSettings: vi.fn() }));

vi.mock('@/ipc/manager', () => ({ ipc: { client: { runtimeSettings: runtimeSettingsClient } } }));

import { getRuntimeSettings, setRuntimeSettings } from '@/actions/runtime-settings';

beforeEach(() => vi.clearAllMocks());

describe('runtime settings renderer actions', () => {
  test('parses get and update results again at the Renderer IPC boundary', async () => {
    runtimeSettingsClient.getSettings.mockResolvedValue({ preventSystemSleep: false });
    runtimeSettingsClient.updateSettings.mockResolvedValue({ preventSystemSleep: true });

    await expect(getRuntimeSettings()).resolves.toEqual({ preventSystemSleep: false });
    await expect(setRuntimeSettings({ preventSystemSleep: true })).resolves.toEqual({ preventSystemSleep: true });
    expect(runtimeSettingsClient.updateSettings).toHaveBeenCalledWith({ preventSystemSleep: true });
  });

  test('rejects malformed input before IPC and malformed IPC output before rendering', async () => {
    await expect(setRuntimeSettings({ preventSystemSleep: 'yes' } as never)).rejects.toThrow();
    expect(runtimeSettingsClient.updateSettings).not.toHaveBeenCalled();

    runtimeSettingsClient.getSettings.mockResolvedValue({ preventSystemSleep: false, blockerId: 42 });
    await expect(getRuntimeSettings()).rejects.toThrow();

    runtimeSettingsClient.updateSettings.mockResolvedValue({ preventSystemSleep: 'yes' });
    await expect(setRuntimeSettings({ preventSystemSleep: true })).rejects.toThrow();
  });
});
