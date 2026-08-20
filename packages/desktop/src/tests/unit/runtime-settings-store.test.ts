import { inspect } from 'node:util';

import { describe, expect, test, vi } from 'vitest';

import { createRuntimeSettingsStore } from '@/runtime-settings/store';

function dependencies() {
  const fileHandle = {
    close: vi.fn().mockResolvedValue(undefined),
    sync: vi.fn().mockResolvedValue(undefined),
    writeFile: vi.fn().mockResolvedValue(undefined),
  };
  return {
    fileHandle,
    fileSystem: {
      open: vi.fn().mockResolvedValue(fileHandle),
      readFile: vi.fn(),
      rename: vi.fn().mockResolvedValue(undefined),
      unlink: vi.fn().mockResolvedValue(undefined),
    },
  };
}

describe('runtime settings store', () => {
  test('treats a missing settings file as the explicit default without creating it', async () => {
    const input = dependencies();
    input.fileSystem.readFile.mockRejectedValue(Object.assign(new Error('missing'), { code: 'ENOENT' }));
    const store = createRuntimeSettingsStore({
      filePath: '/private/user/runtime-settings.json',
      fileSystem: input.fileSystem,
      randomSuffix: () => 'test-suffix',
    });

    await expect(store.readSettings()).resolves.toEqual({ preventSystemSleep: false });
    expect(input.fileSystem.open).not.toHaveBeenCalled();
  });

  test('reads a strict version 1 document', async () => {
    const input = dependencies();
    input.fileSystem.readFile.mockResolvedValue('{"version":1,"preventSystemSleep":true}\n');
    const store = createRuntimeSettingsStore({
      filePath: '/private/user/runtime-settings.json',
      fileSystem: input.fileSystem,
      randomSuffix: () => 'test-suffix',
    });

    await expect(store.readSettings()).resolves.toEqual({ preventSystemSleep: true });
    expect(input.fileSystem.readFile).toHaveBeenCalledWith('/private/user/runtime-settings.json', 'utf8');
  });

  test.each([
    ['invalid JSON', '{'],
    ['unknown version', '{"version":2,"preventSystemSleep":true}'],
    ['invalid field', '{"version":1,"preventSystemSleep":"yes"}'],
    ['extra field', '{"version":1,"preventSystemSleep":true,"blockerId":42}'],
  ])('exposes %s instead of silently resetting the preference', async (_label, document) => {
    const input = dependencies();
    input.fileSystem.readFile.mockResolvedValue(document);
    const store = createRuntimeSettingsStore({
      filePath: '/private/user/runtime-settings.json',
      fileSystem: input.fileSystem,
      randomSuffix: () => 'test-suffix',
    });

    await expect(store.readSettings()).rejects.toThrow('读取运行时设置失败');
  });

  test('redacts the user data path from read failures', async () => {
    const input = dependencies();
    input.fileSystem.readFile.mockRejectedValue(new Error("EACCES '/private/user/runtime-settings.json'"));
    const store = createRuntimeSettingsStore({
      filePath: '/private/user/runtime-settings.json',
      fileSystem: input.fileSystem,
      randomSuffix: () => 'test-suffix',
    });

    const failure = await store.readSettings().catch((error: unknown) => error);
    expect(String(failure)).toContain('读取运行时设置失败');
    expect(String(failure)).toContain('runtime-settings.json');
    expect(String(failure)).not.toContain('/private/user');
    expect(inspect(failure, { depth: null })).not.toContain('/private/user');
  });

  test('atomically writes the strict version 1 document', async () => {
    const input = dependencies();
    const store = createRuntimeSettingsStore({
      filePath: '/private/user/runtime-settings.json',
      fileSystem: input.fileSystem,
      randomSuffix: () => 'test-suffix',
    });

    await store.writeSettings({ preventSystemSleep: true });

    expect(input.fileSystem.open).toHaveBeenCalledWith('/private/user/.runtime-settings.json.test-suffix.tmp', 'wx');
    expect(input.fileHandle.writeFile).toHaveBeenCalledWith('{\n  "version": 1,\n  "preventSystemSleep": true\n}\n', {
      encoding: 'utf8',
    });
    expect(input.fileHandle.sync).toHaveBeenCalledOnce();
    expect(input.fileHandle.close).toHaveBeenCalledOnce();
    expect(input.fileSystem.rename).toHaveBeenCalledWith(
      '/private/user/.runtime-settings.json.test-suffix.tmp',
      '/private/user/runtime-settings.json',
    );
  });

  test('surfaces atomic write failures without exposing the user data path', async () => {
    const input = dependencies();
    input.fileSystem.rename.mockRejectedValue(new Error("rename denied '/private/user/runtime-settings.json'"));
    const store = createRuntimeSettingsStore({
      filePath: '/private/user/runtime-settings.json',
      fileSystem: input.fileSystem,
      randomSuffix: () => 'test-suffix',
    });

    const failure = await store.writeSettings({ preventSystemSleep: true }).catch((error: unknown) => error);
    expect(String(failure)).toContain('保存运行时设置失败');
    expect(String(failure)).toContain('rename denied');
    expect(String(failure)).not.toContain('/private/user');
    expect(inspect(failure, { depth: null })).not.toContain('/private/user');
  });
});
