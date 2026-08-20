import type { DesktopRuntimeSettings } from '@agent-collab/contracts';
import { desktopRuntimeSettingsSchema, updateDesktopRuntimeSettingsSchema } from '@agent-collab/contracts';
import { os } from '@orpc/server';

import type { RuntimeSettingsManager } from '@/runtime-settings/manager';

import { ipcContext } from '../context';

type RuntimeSettingsReader = Pick<RuntimeSettingsManager, 'getSettings'>;
type RuntimeSettingsWriter = Pick<RuntimeSettingsManager, 'updateSettings'>;

export function readRuntimeSettings(manager: RuntimeSettingsReader): DesktopRuntimeSettings {
  return desktopRuntimeSettingsSchema.parse(manager.getSettings());
}

export async function writeRuntimeSettings(
  manager: RuntimeSettingsWriter,
  input: unknown,
): Promise<DesktopRuntimeSettings> {
  const parsedInput = updateDesktopRuntimeSettingsSchema.parse(input);
  return desktopRuntimeSettingsSchema.parse(await manager.updateSettings(parsedInput));
}

export const getSettings = os.handler(() => readRuntimeSettings(ipcContext.runtimeSettings));

export const updateSettings = os
  .input(updateDesktopRuntimeSettingsSchema)
  .handler(async ({ input }) => writeRuntimeSettings(ipcContext.runtimeSettings, input));
