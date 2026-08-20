import { describe, expect, test, vi } from 'vitest';

import { IPCContext } from '@/ipc/context';
import { readRuntimeSettings, writeRuntimeSettings } from '@/ipc/runtime-settings/handlers';

describe('runtime settings IPC handlers', () => {
  test('fails explicitly when the main-process manager has not been injected', () => {
    expect(() => new IPCContext().runtimeSettings).toThrow('Runtime settings manager is not set');
  });

  test('parses handler input and output through the shared contract', async () => {
    const manager = {
      dispose: vi.fn(),
      getSettings: vi.fn().mockReturnValue({ preventSystemSleep: false }),
      initialize: vi.fn(),
      updateSettings: vi.fn().mockResolvedValue({ preventSystemSleep: true }),
    };

    expect(readRuntimeSettings(manager)).toEqual({ preventSystemSleep: false });
    await expect(writeRuntimeSettings(manager, { preventSystemSleep: true })).resolves.toEqual({
      preventSystemSleep: true,
    });
    expect(manager.updateSettings).toHaveBeenCalledWith({ preventSystemSleep: true });

    await expect(writeRuntimeSettings(manager, { preventSystemSleep: 'yes' })).rejects.toThrow();
    expect(manager.updateSettings).toHaveBeenCalledTimes(1);
    manager.updateSettings.mockResolvedValueOnce({ preventSystemSleep: true, blockerId: 42 });
    await expect(writeRuntimeSettings(manager, { preventSystemSleep: true })).rejects.toThrow();
  });
});
