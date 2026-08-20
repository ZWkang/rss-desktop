import type { DesktopRuntimeSettings } from '@agent-collab/contracts';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { createRuntimeSettingsManager } from '@/runtime-settings/manager';

function dependencies(initial: DesktopRuntimeSettings = { preventSystemSleep: false }) {
  let nextId = 10;
  const started = new Set<number>();
  const store = {
    readSettings: vi.fn().mockResolvedValue(initial),
    writeSettings: vi.fn().mockResolvedValue(undefined),
  };
  const powerSaveBlocker = {
    start: vi.fn((_type: 'prevent-app-suspension') => {
      const id = nextId;
      nextId += 1;
      started.add(id);
      return id;
    }),
    stop: vi.fn((id: number) => {
      started.delete(id);
    }),
    isStarted: vi.fn((id: number) => started.has(id)),
  };
  return { powerSaveBlocker, started, store };
}

describe('runtime settings manager', () => {
  beforeEach(() => vi.clearAllMocks());

  test('requires successful initialization before exposing settings', () => {
    const input = dependencies();
    const manager = createRuntimeSettingsManager(input);

    expect(() => manager.getSettings()).toThrow('尚未初始化');
  });

  test('keeps the missing-file default off without starting a blocker', async () => {
    const input = dependencies();
    const manager = createRuntimeSettingsManager(input);

    await expect(manager.initialize()).resolves.toEqual({ preventSystemSleep: false });
    expect(manager.getSettings()).toEqual({ preventSystemSleep: false });
    expect(input.powerSaveBlocker.start).not.toHaveBeenCalled();
    expect(input.store.writeSettings).not.toHaveBeenCalled();
  });

  test('restores one verified prevent-app-suspension blocker at startup', async () => {
    const input = dependencies({ preventSystemSleep: true });
    const manager = createRuntimeSettingsManager(input);

    await expect(manager.initialize()).resolves.toEqual({ preventSystemSleep: true });
    expect(input.powerSaveBlocker.start).toHaveBeenCalledOnce();
    expect(input.powerSaveBlocker.start).toHaveBeenCalledWith('prevent-app-suspension');
    expect(input.powerSaveBlocker.isStarted).toHaveBeenCalledWith(10);

    await expect(manager.initialize()).resolves.toEqual({ preventSystemSleep: true });
    expect(input.store.readSettings).toHaveBeenCalledOnce();
    expect(input.powerSaveBlocker.start).toHaveBeenCalledOnce();
  });

  test('enables, disables, and ignores repeated confirmed values without duplicate blockers or writes', async () => {
    const input = dependencies();
    const manager = createRuntimeSettingsManager(input);
    await manager.initialize();

    await expect(manager.updateSettings({ preventSystemSleep: true })).resolves.toEqual({ preventSystemSleep: true });
    await expect(manager.updateSettings({ preventSystemSleep: true })).resolves.toEqual({ preventSystemSleep: true });
    expect(input.powerSaveBlocker.start).toHaveBeenCalledOnce();
    expect(input.store.writeSettings).toHaveBeenCalledTimes(1);
    expect(input.store.writeSettings).toHaveBeenLastCalledWith({ preventSystemSleep: true });

    await expect(manager.updateSettings({ preventSystemSleep: false })).resolves.toEqual({ preventSystemSleep: false });
    await expect(manager.updateSettings({ preventSystemSleep: false })).resolves.toEqual({ preventSystemSleep: false });
    expect(input.powerSaveBlocker.stop).toHaveBeenCalledOnce();
    expect(input.powerSaveBlocker.stop).toHaveBeenCalledWith(10);
    expect(input.store.writeSettings).toHaveBeenCalledTimes(2);
    expect(input.store.writeSettings).toHaveBeenLastCalledWith({ preventSystemSleep: false });
    expect(input.started).toEqual(new Set());
  });

  test('does not write when blocker start cannot be verified', async () => {
    const input = dependencies();
    input.powerSaveBlocker.isStarted.mockReturnValue(false);
    const manager = createRuntimeSettingsManager(input);
    await manager.initialize();

    await expect(manager.updateSettings({ preventSystemSleep: true })).rejects.toThrow('启动防休眠失败');
    expect(input.store.writeSettings).not.toHaveBeenCalled();
    expect(input.powerSaveBlocker.stop).toHaveBeenCalledWith(10);
    expect(input.started).toEqual(new Set());
    expect(manager.getSettings()).toEqual({ preventSystemSleep: false });
  });

  test('retains an unverified blocker ID when cleanup fails so shutdown can retry without creating a duplicate', async () => {
    const input = dependencies();
    input.powerSaveBlocker.isStarted
      .mockImplementationOnce(() => false)
      .mockImplementation((id: number) => input.started.has(id));
    input.powerSaveBlocker.stop
      .mockImplementationOnce(() => {
        throw new Error('native cleanup failed');
      })
      .mockImplementationOnce((id: number) => {
        input.started.delete(id);
      });
    const manager = createRuntimeSettingsManager(input);
    await manager.initialize();

    await expect(manager.updateSettings({ preventSystemSleep: true })).rejects.toThrow('native cleanup failed');
    await expect(manager.updateSettings({ preventSystemSleep: true })).resolves.toEqual({ preventSystemSleep: true });
    expect(input.powerSaveBlocker.start).toHaveBeenCalledOnce();
    expect(input.store.writeSettings).toHaveBeenCalledOnce();
    expect(input.started).toEqual(new Set([10]));

    await manager.dispose();

    expect(input.powerSaveBlocker.stop).toHaveBeenCalledTimes(2);
    expect(input.started).toEqual(new Set());
  });

  test('does not write or change the confirmed value when blocker stop fails', async () => {
    const input = dependencies({ preventSystemSleep: true });
    const manager = createRuntimeSettingsManager(input);
    await manager.initialize();
    input.powerSaveBlocker.stop.mockImplementation(() => {
      throw new Error('native stop failed');
    });

    await expect(manager.updateSettings({ preventSystemSleep: false })).rejects.toThrow('native stop failed');
    expect(input.store.writeSettings).not.toHaveBeenCalled();
    expect(manager.getSettings()).toEqual({ preventSystemSleep: true });
  });

  test('rolls an enabled blocker back off when persistence fails', async () => {
    const input = dependencies();
    input.store.writeSettings.mockRejectedValue(new Error('disk full'));
    const manager = createRuntimeSettingsManager(input);
    await manager.initialize();

    await expect(manager.updateSettings({ preventSystemSleep: true })).rejects.toThrow('disk full');
    expect(input.powerSaveBlocker.start).toHaveBeenCalledOnce();
    expect(input.powerSaveBlocker.stop).toHaveBeenCalledWith(10);
    expect(input.started).toEqual(new Set());
    expect(manager.getSettings()).toEqual({ preventSystemSleep: false });
  });

  test('restores a new blocker when disabling could not be persisted', async () => {
    const input = dependencies({ preventSystemSleep: true });
    input.store.writeSettings.mockRejectedValue(new Error('read-only volume'));
    const manager = createRuntimeSettingsManager(input);
    await manager.initialize();

    await expect(manager.updateSettings({ preventSystemSleep: false })).rejects.toThrow('read-only volume');
    expect(input.powerSaveBlocker.stop).toHaveBeenCalledWith(10);
    expect(input.powerSaveBlocker.start).toHaveBeenCalledTimes(2);
    expect(input.started).toEqual(new Set([11]));
    expect(manager.getSettings()).toEqual({ preventSystemSleep: true });
  });

  test('reports both persistence and rollback failures', async () => {
    const input = dependencies();
    input.store.writeSettings.mockRejectedValue(new Error('disk full'));
    input.powerSaveBlocker.stop.mockImplementation(() => {
      throw new Error('native rollback failed');
    });
    const manager = createRuntimeSettingsManager(input);
    await manager.initialize();

    const failure = await manager.updateSettings({ preventSystemSleep: true }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect(String(failure)).toContain('disk full');
    expect(String(failure)).toContain('native rollback failed');
    expect((failure as Error).cause).toBeInstanceOf(AggregateError);
    expect(manager.getSettings()).toEqual({ preventSystemSleep: false });
  });

  test('dispose releases only the runtime blocker and preserves the confirmed preference', async () => {
    const input = dependencies({ preventSystemSleep: true });
    const manager = createRuntimeSettingsManager(input);
    await manager.initialize();

    await manager.dispose();
    await manager.dispose();

    expect(input.powerSaveBlocker.stop).toHaveBeenCalledOnce();
    expect(input.store.writeSettings).not.toHaveBeenCalled();
    expect(manager.getSettings()).toEqual({ preventSystemSleep: true });
    expect(input.started).toEqual(new Set());
  });
});
