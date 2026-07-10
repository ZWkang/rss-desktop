import { LOCAL_STORAGE_KEYS } from '@/constants';
import { ipc } from '@/ipc/manager';
import { themeModeSchema } from '@/ipc/theme/schemas';
import type { ThemeMode } from '@/types/theme-mode';

export type ThemePreferences = {
  local: ThemeMode | null;
  system: ThemeMode;
};

export async function getCurrentTheme(): Promise<ThemePreferences> {
  const system = themeModeSchema.parse(await ipc.client.theme.getCurrentThemeMode());
  const storedTheme = localStorage.getItem(LOCAL_STORAGE_KEYS.THEME);

  return {
    system,
    local: storedTheme === null ? null : themeModeSchema.parse(storedTheme),
  };
}

export async function setTheme(newTheme: ThemeMode): Promise<void> {
  const isDarkMode = await ipc.client.theme.setThemeMode(newTheme);
  localStorage.setItem(LOCAL_STORAGE_KEYS.THEME, newTheme);
  updateDocumentTheme(isDarkMode);
}

export async function toggleTheme(): Promise<void> {
  const isDarkMode = await ipc.client.theme.toggleThemeMode();
  localStorage.setItem(LOCAL_STORAGE_KEYS.THEME, isDarkMode ? 'dark' : 'light');
  updateDocumentTheme(isDarkMode);
}

export async function syncWithLocalTheme(): Promise<void> {
  const { local } = await getCurrentTheme();
  await setTheme(local ?? 'system');
}

function updateDocumentTheme(isDarkMode: boolean): void {
  document.documentElement.classList.toggle('dark', isDarkMode);
}
