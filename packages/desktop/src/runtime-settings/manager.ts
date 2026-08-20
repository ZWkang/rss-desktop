import type { DesktopRuntimeSettings } from '@agent-collab/contracts';
import { desktopRuntimeSettingsSchema } from '@agent-collab/contracts';

import type { RuntimeSettingsStore } from './store';

export type PowerSaveBlockerPort = {
  start: (type: 'prevent-app-suspension') => number;
  stop: (id: number) => void;
  isStarted: (id: number) => boolean;
};

export type RuntimeSettingsManager = {
  initialize: () => Promise<DesktopRuntimeSettings>;
  getSettings: () => DesktopRuntimeSettings;
  updateSettings: (next: DesktopRuntimeSettings) => Promise<DesktopRuntimeSettings>;
  dispose: () => Promise<void>;
};

export function createRuntimeSettingsManager(options: {
  store: RuntimeSettingsStore;
  powerSaveBlocker: PowerSaveBlockerPort;
}): RuntimeSettingsManager {
  const { powerSaveBlocker, store } = options;
  let confirmedSettings: DesktopRuntimeSettings | undefined;
  let blockerId: number | undefined;

  const enableBlocker = (): void => {
    if (blockerId !== undefined) {
      try {
        if (powerSaveBlocker.isStarted(blockerId)) return;
      } catch (error) {
        throw new Error(`启动防休眠失败：无法验证已记录的系统阻止器：${formatError(error)}`, {
          cause: error,
        });
      }
      blockerId = undefined;
    }

    let startedId: number;
    try {
      startedId = powerSaveBlocker.start('prevent-app-suspension');
    } catch (error) {
      throw new Error(`启动防休眠失败：${formatError(error)}`, { cause: error });
    }
    if (!Number.isSafeInteger(startedId) || startedId < 0) {
      throw new Error(`启动防休眠失败：Electron 返回了无效的 blocker ID ${String(startedId)}`);
    }

    // Track the ID before verification so a failed cleanup can still be retried
    // by a later update or application shutdown instead of orphaning the blocker.
    blockerId = startedId;
    try {
      if (!powerSaveBlocker.isStarted(startedId)) throw new Error('Electron 未确认 blocker 已启动');
    } catch (verificationError) {
      try {
        powerSaveBlocker.stop(startedId);
        if (powerSaveBlocker.isStarted(startedId)) {
          throw new Error('Electron 仍报告未确认 blocker 正在运行');
        }
        blockerId = undefined;
      } catch (cleanupError) {
        throw new Error(
          `启动防休眠失败：${formatError(verificationError)}；清理未确认 blocker 失败：${formatError(cleanupError)}`,
          { cause: new AggregateError([verificationError, cleanupError]) },
        );
      }
      throw new Error(`启动防休眠失败：${formatError(verificationError)}`, { cause: verificationError });
    }
  };

  const disableBlocker = (): void => {
    const activeId = blockerId;
    if (activeId === undefined) return;

    try {
      powerSaveBlocker.stop(activeId);
      if (powerSaveBlocker.isStarted(activeId)) {
        throw new Error('Electron 仍报告 blocker 正在运行');
      }
    } catch (error) {
      throw new Error(`停止防休眠失败：${formatError(error)}`, { cause: error });
    }
    blockerId = undefined;
  };

  const applyRuntimeSettings = (settings: DesktopRuntimeSettings): void => {
    if (settings.preventSystemSleep) enableBlocker();
    else disableBlocker();
  };

  return {
    async initialize() {
      if (confirmedSettings !== undefined) return { ...confirmedSettings };
      const storedSettings = desktopRuntimeSettingsSchema.parse(await store.readSettings());
      applyRuntimeSettings(storedSettings);
      confirmedSettings = storedSettings;
      return { ...confirmedSettings };
    },

    getSettings() {
      if (confirmedSettings === undefined) throw new Error('运行时设置 manager 尚未初始化');
      return { ...confirmedSettings };
    },

    async updateSettings(next) {
      if (confirmedSettings === undefined) throw new Error('运行时设置 manager 尚未初始化');
      const target = desktopRuntimeSettingsSchema.parse(next);
      const previous = confirmedSettings;
      if (target.preventSystemSleep === previous.preventSystemSleep) return { ...previous };

      applyRuntimeSettings(target);
      try {
        await store.writeSettings(target);
      } catch (primaryError) {
        try {
          applyRuntimeSettings(previous);
        } catch (rollbackError) {
          throw new Error(
            `保存运行时设置失败，且无法恢复原运行时状态：${formatError(primaryError)}；恢复失败：${formatError(rollbackError)}`,
            { cause: new AggregateError([primaryError, rollbackError]) },
          );
        }
        throw new Error(`保存运行时设置失败，已恢复原运行时状态：${formatError(primaryError)}`, {
          cause: primaryError,
        });
      }

      confirmedSettings = target;
      return { ...confirmedSettings };
    },

    async dispose() {
      disableBlocker();
    },
  };
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
