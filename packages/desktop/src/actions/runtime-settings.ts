import type { DesktopRuntimeSettings } from '@agent-collab/contracts';
import { desktopRuntimeSettingsSchema, updateDesktopRuntimeSettingsSchema } from '@agent-collab/contracts';

import { ipc } from '@/ipc/manager';

export async function getRuntimeSettings(): Promise<DesktopRuntimeSettings> {
  return desktopRuntimeSettingsSchema.parse(await ipc.client.runtimeSettings.getSettings());
}

export async function setRuntimeSettings(next: DesktopRuntimeSettings): Promise<DesktopRuntimeSettings> {
  const input = updateDesktopRuntimeSettingsSchema.parse(next);
  return desktopRuntimeSettingsSchema.parse(await ipc.client.runtimeSettings.updateSettings(input));
}
