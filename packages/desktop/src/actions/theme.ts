import { LOCAL_STORAGE_KEYS } from '@/constants';
import { ipc } from '@/ipc/manager';
import { themeBooleanResultSchema, themeModeSchema } from '@/ipc/theme/schemas';
import type { ThemeMode } from '@/types/theme-mode';

export type ThemePreferences = {
  local: ThemeMode | null;
  system: ThemeMode;
};

const SYSTEM_DARK_MEDIA_QUERY = '(prefers-color-scheme: dark)';

export async function getCurrentTheme(): Promise<ThemePreferences> {
  const system = themeModeSchema.parse(await ipc.client.theme.getCurrentThemeMode());
  const storedTheme = localStorage.getItem(LOCAL_STORAGE_KEYS.THEME);

  return {
    system,
    local: storedTheme === null ? null : themeModeSchema.parse(storedTheme),
  };
}

export async function setTheme(newTheme: ThemeMode): Promise<void> {
  const previousTheme = themeModeSchema.parse(await ipc.client.theme.getCurrentThemeMode());
  await applyAndPersistTheme(newTheme, previousTheme, () => ipc.client.theme.setThemeMode(newTheme));
}

export async function toggleTheme(): Promise<void> {
  const previousTheme = themeModeSchema.parse(await ipc.client.theme.getCurrentThemeMode());
  const isDarkMode = await parseAppliedThemeResult(await ipc.client.theme.toggleThemeMode(), previousTheme);
  await persistAppliedTheme(isDarkMode ? 'dark' : 'light', previousTheme, isDarkMode);
}

export async function syncWithLocalTheme(): Promise<void> {
  const { local } = await getCurrentTheme();
  await setTheme(local ?? 'system');
}

export function subscribeToSystemTheme(): () => void {
  const mediaQuery = window.matchMedia(SYSTEM_DARK_MEDIA_QUERY);
  const handleSystemThemeChange = (event: MediaQueryListEvent): void => {
    const storedTheme = localStorage.getItem(LOCAL_STORAGE_KEYS.THEME);
    if (storedTheme === null || storedTheme === 'system') updateDocumentTheme(event.matches);
  };

  mediaQuery.addEventListener('change', handleSystemThemeChange);
  return () => {
    mediaQuery.removeEventListener('change', handleSystemThemeChange);
  };
}

async function applyAndPersistTheme(
  newTheme: ThemeMode,
  previousTheme: ThemeMode,
  applyTheme: () => Promise<unknown>,
): Promise<void> {
  const isDarkMode = await parseAppliedThemeResult(await applyTheme(), previousTheme);
  await persistAppliedTheme(newTheme, previousTheme, isDarkMode);
}

async function parseAppliedThemeResult(result: unknown, previousTheme: ThemeMode): Promise<boolean> {
  try {
    return themeBooleanResultSchema.parse(result);
  } catch (resultError: unknown) {
    return restoreThemeAndThrow(previousTheme, resultError, '主题 IPC 返回无效结果');
  }
}

async function persistAppliedTheme(newTheme: ThemeMode, previousTheme: ThemeMode, isDarkMode: boolean): Promise<void> {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEYS.THEME, newTheme);
  } catch (storageError: unknown) {
    return restoreThemeAndThrow(previousTheme, storageError, '保存主题偏好失败');
  }

  updateDocumentTheme(isDarkMode);
}

async function restoreThemeAndThrow(previousTheme: ThemeMode, primaryError: unknown, context: string): Promise<never> {
  try {
    const restoredIsDarkMode = themeBooleanResultSchema.parse(await ipc.client.theme.setThemeMode(previousTheme));
    updateDocumentTheme(restoredIsDarkMode);
  } catch (restoreError: unknown) {
    throw new Error(
      `${context}，且无法恢复原主题：${formatError(primaryError)}；恢复失败：${formatError(restoreError)}`,
      { cause: primaryError },
    );
  }

  throw new Error(`${context}，已恢复原主题：${formatError(primaryError)}`, { cause: primaryError });
}

function updateDocumentTheme(isDarkMode: boolean): void {
  document.documentElement.classList.toggle('dark', isDarkMode);
  document.documentElement.style.colorScheme = isDarkMode ? 'dark' : 'light';
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
