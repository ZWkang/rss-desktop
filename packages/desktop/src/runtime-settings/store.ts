import { randomUUID } from 'node:crypto';

import type { DesktopRuntimeSettings } from '@agent-collab/contracts';
import { desktopRuntimeSettingsSchema } from '@agent-collab/contracts';
import { z } from 'zod';

import { safeFileErrorMessage, writeUtf8FileAtomically, type AtomicWriteFileSystem } from '@/files/atomic-write';

const runtimeSettingsDocumentSchema = z
  .object({
    version: z.literal(1),
    preventSystemSleep: z.boolean(),
  })
  .strict();

export const DEFAULT_DESKTOP_RUNTIME_SETTINGS: DesktopRuntimeSettings = Object.freeze({
  preventSystemSleep: false,
});

export type RuntimeSettingsFileSystem = AtomicWriteFileSystem & {
  readFile: (filePath: string, encoding: 'utf8') => Promise<string>;
};

export type RuntimeSettingsStore = {
  readSettings: () => Promise<DesktopRuntimeSettings>;
  writeSettings: (settings: DesktopRuntimeSettings) => Promise<void>;
};

export function createRuntimeSettingsStore(options: {
  filePath: string;
  fileSystem: RuntimeSettingsFileSystem;
  randomSuffix?: () => string;
}): RuntimeSettingsStore {
  const { filePath, fileSystem, randomSuffix = randomUUID } = options;

  return {
    async readSettings() {
      let serialized: string;
      try {
        serialized = await fileSystem.readFile(filePath, 'utf8');
      } catch (error) {
        if (isMissingFileError(error)) return { ...DEFAULT_DESKTOP_RUNTIME_SETTINGS };
        throw createSafeStoreError('读取运行时设置失败', error, filePath);
      }

      try {
        const document = runtimeSettingsDocumentSchema.parse(JSON.parse(serialized));
        return desktopRuntimeSettingsSchema.parse({ preventSystemSleep: document.preventSystemSleep });
      } catch (error) {
        throw createSafeStoreError('读取运行时设置失败', error, filePath);
      }
    },

    async writeSettings(settings) {
      const confirmed = desktopRuntimeSettingsSchema.parse(settings);
      const document = `${JSON.stringify({ version: 1, ...confirmed }, null, 2)}\n`;
      try {
        await writeUtf8FileAtomically(fileSystem, filePath, document, randomSuffix());
      } catch (error) {
        throw createSafeStoreError('保存运行时设置失败', error, filePath);
      }
    },
  };
}

function createSafeStoreError(context: string, error: unknown, filePath: string): Error {
  // Do not retain the raw filesystem error as `cause`: Node/Bun deep inspection
  // would print its absolute userData path even though the public message is redacted.
  return new Error(`${context}：${safeFileErrorMessage(error, [filePath])}`);
}

function isMissingFileError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}
