import { LOCAL_STORAGE_KEYS } from '@/constants';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const themeIpc = vi.hoisted(() => ({
  getCurrentThemeMode: vi.fn(),
  setThemeMode: vi.fn(),
  toggleThemeMode: vi.fn(),
}));

vi.mock('@/ipc/manager', () => ({
  ipc: {
    client: {
      theme: themeIpc,
    },
  },
}));

import { getCurrentTheme, setTheme, subscribeToSystemTheme, syncWithLocalTheme, toggleTheme } from '@/actions/theme';

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  document.documentElement.classList.remove('dark');
  document.documentElement.style.removeProperty('color-scheme');
  themeIpc.getCurrentThemeMode.mockResolvedValue('system');
  themeIpc.setThemeMode.mockResolvedValue(false);
  themeIpc.toggleThemeMode.mockResolvedValue(false);
});

describe('theme actions', () => {
  test('reads the existing minimal saved preference through the theme schema', async () => {
    localStorage.setItem(LOCAL_STORAGE_KEYS.THEME, 'dark');

    await expect(getCurrentTheme()).resolves.toEqual({ local: 'dark', system: 'system' });
  });

  test('rejects an invalid saved preference instead of silently changing its meaning', async () => {
    localStorage.setItem(LOCAL_STORAGE_KEYS.THEME, 'midnight');

    await expect(getCurrentTheme()).rejects.toThrow();

    expect(localStorage.getItem(LOCAL_STORAGE_KEYS.THEME)).toBe('midnight');
  });

  test.each([
    ['light', false],
    ['dark', true],
  ] as const)('persists and applies a confirmed %s selection', async (mode, isDark) => {
    document.documentElement.classList.add('dark');
    themeIpc.setThemeMode.mockResolvedValue(isDark);

    await setTheme(mode);

    expect(themeIpc.setThemeMode).toHaveBeenCalledWith(mode);
    expect(localStorage.getItem(LOCAL_STORAGE_KEYS.THEME)).toBe(mode);
    expect(document.documentElement.classList.contains('dark')).toBe(isDark);
    expect(document.documentElement.style.colorScheme).toBe(isDark ? 'dark' : 'light');
  });

  test('does not change storage or the root class when setting nativeTheme fails', async () => {
    localStorage.setItem(LOCAL_STORAGE_KEYS.THEME, 'light');
    document.documentElement.classList.add('dark');
    themeIpc.setThemeMode.mockRejectedValue(new Error('nativeTheme failed'));

    await expect(setTheme('dark')).rejects.toThrow('nativeTheme failed');

    expect(localStorage.getItem(LOCAL_STORAGE_KEYS.THEME)).toBe('light');
    expect(document.documentElement).toHaveClass('dark');
  });

  test('rejects an invalid apply result without changing the last-confirmed theme', async () => {
    localStorage.setItem(LOCAL_STORAGE_KEYS.THEME, 'light');
    document.documentElement.style.colorScheme = 'light';
    themeIpc.getCurrentThemeMode.mockResolvedValue('light');
    themeIpc.setThemeMode.mockResolvedValueOnce('yes').mockResolvedValueOnce(false);

    await expect(setTheme('dark')).rejects.toThrow('主题 IPC 返回无效结果，已恢复原主题');

    expect(themeIpc.setThemeMode).toHaveBeenNthCalledWith(1, 'dark');
    expect(themeIpc.setThemeMode).toHaveBeenNthCalledWith(2, 'light');
    expect(localStorage.getItem(LOCAL_STORAGE_KEYS.THEME)).toBe('light');
    expect(document.documentElement).not.toHaveClass('dark');
    expect(document.documentElement.style.colorScheme).toBe('light');
  });

  test('reports both malformed apply and malformed compensation results', async () => {
    localStorage.setItem(LOCAL_STORAGE_KEYS.THEME, 'light');
    document.documentElement.style.colorScheme = 'light';
    themeIpc.getCurrentThemeMode.mockResolvedValue('light');
    themeIpc.setThemeMode.mockResolvedValueOnce('yes').mockResolvedValueOnce({ restored: false });

    await expect(setTheme('dark')).rejects.toThrow('主题 IPC 返回无效结果，且无法恢复原主题');

    expect(themeIpc.setThemeMode).toHaveBeenNthCalledWith(1, 'dark');
    expect(themeIpc.setThemeMode).toHaveBeenNthCalledWith(2, 'light');
    expect(localStorage.getItem(LOCAL_STORAGE_KEYS.THEME)).toBe('light');
    expect(document.documentElement).not.toHaveClass('dark');
    expect(document.documentElement.style.colorScheme).toBe('light');
  });

  test('restores nativeTheme and the document when persistence fails after Electron applies the change', async () => {
    localStorage.setItem(LOCAL_STORAGE_KEYS.THEME, 'light');
    document.documentElement.style.colorScheme = 'light';
    themeIpc.getCurrentThemeMode.mockResolvedValue('light');
    themeIpc.setThemeMode.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded');
    });

    try {
      await expect(setTheme('dark')).rejects.toThrow('保存主题偏好失败，已恢复原主题：quota exceeded');
    } finally {
      setItem.mockRestore();
    }

    expect(themeIpc.setThemeMode).toHaveBeenNthCalledWith(1, 'dark');
    expect(themeIpc.setThemeMode).toHaveBeenNthCalledWith(2, 'light');
    expect(localStorage.getItem(LOCAL_STORAGE_KEYS.THEME)).toBe('light');
    expect(document.documentElement).not.toHaveClass('dark');
    expect(document.documentElement.style.colorScheme).toBe('light');
  });

  test('reports both persistence and compensation errors when nativeTheme cannot be restored', async () => {
    localStorage.setItem(LOCAL_STORAGE_KEYS.THEME, 'light');
    themeIpc.getCurrentThemeMode.mockResolvedValue('light');
    themeIpc.setThemeMode.mockResolvedValueOnce(true).mockRejectedValueOnce(new Error('native rollback failed'));
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded');
    });

    try {
      await expect(setTheme('dark')).rejects.toThrow(
        '保存主题偏好失败，且无法恢复原主题：quota exceeded；恢复失败：native rollback failed',
      );
    } finally {
      setItem.mockRestore();
    }

    expect(themeIpc.setThemeMode).toHaveBeenNthCalledWith(1, 'dark');
    expect(themeIpc.setThemeMode).toHaveBeenNthCalledWith(2, 'light');
    expect(localStorage.getItem(LOCAL_STORAGE_KEYS.THEME)).toBe('light');
  });

  test('reports an invalid compensation result without changing the last-confirmed theme', async () => {
    localStorage.setItem(LOCAL_STORAGE_KEYS.THEME, 'light');
    document.documentElement.style.colorScheme = 'light';
    themeIpc.getCurrentThemeMode.mockResolvedValue('light');
    themeIpc.setThemeMode.mockResolvedValueOnce(true).mockResolvedValueOnce('restored');
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded');
    });

    try {
      await expect(setTheme('dark')).rejects.toThrow('保存主题偏好失败，且无法恢复原主题：quota exceeded；恢复失败：');
    } finally {
      setItem.mockRestore();
    }

    expect(themeIpc.setThemeMode).toHaveBeenNthCalledWith(1, 'dark');
    expect(themeIpc.setThemeMode).toHaveBeenNthCalledWith(2, 'light');
    expect(localStorage.getItem(LOCAL_STORAGE_KEYS.THEME)).toBe('light');
    expect(document.documentElement).not.toHaveClass('dark');
    expect(document.documentElement.style.colorScheme).toBe('light');
  });

  test('restores system mode when no preference exists', async () => {
    themeIpc.setThemeMode.mockResolvedValue(true);

    await syncWithLocalTheme();

    expect(themeIpc.setThemeMode).toHaveBeenCalledWith('system');
    expect(localStorage.getItem(LOCAL_STORAGE_KEYS.THEME)).toBe('system');
    expect(document.documentElement).toHaveClass('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
  });

  test('retains the homepage quick-toggle explicit light/dark semantics', async () => {
    document.documentElement.classList.add('dark');
    themeIpc.toggleThemeMode.mockResolvedValue(false);

    await toggleTheme();

    expect(localStorage.getItem(LOCAL_STORAGE_KEYS.THEME)).toBe('light');
    expect(document.documentElement).not.toHaveClass('dark');
    expect(document.documentElement.style.colorScheme).toBe('light');
  });

  test('rejects an invalid toggle result without changing the last-confirmed theme', async () => {
    localStorage.setItem(LOCAL_STORAGE_KEYS.THEME, 'light');
    document.documentElement.style.colorScheme = 'light';
    themeIpc.getCurrentThemeMode.mockResolvedValue('light');
    themeIpc.toggleThemeMode.mockResolvedValue({ isDark: true });
    themeIpc.setThemeMode.mockResolvedValue(false);

    await expect(toggleTheme()).rejects.toThrow('主题 IPC 返回无效结果，已恢复原主题');

    expect(themeIpc.toggleThemeMode).toHaveBeenCalledTimes(1);
    expect(themeIpc.setThemeMode).toHaveBeenCalledWith('light');
    expect(localStorage.getItem(LOCAL_STORAGE_KEYS.THEME)).toBe('light');
    expect(document.documentElement).not.toHaveClass('dark');
    expect(document.documentElement.style.colorScheme).toBe('light');
  });

  test('tracks live system appearance only while system mode is selected and subscribed', async () => {
    let systemChangeListener: ((event: MediaQueryListEvent) => void) | undefined;
    const mediaQueryList = {
      matches: false,
      addEventListener: vi.fn((_type: string, listener: (event: MediaQueryListEvent) => void) => {
        systemChangeListener = listener;
      }),
      removeEventListener: vi.fn((_type: string, listener: (event: MediaQueryListEvent) => void) => {
        if (systemChangeListener === listener) systemChangeListener = undefined;
      }),
    } as unknown as MediaQueryList;
    const matchMedia = vi.fn(() => mediaQueryList);
    Object.defineProperty(window, 'matchMedia', { configurable: true, value: matchMedia });
    themeIpc.setThemeMode.mockResolvedValue(false);
    await syncWithLocalTheme();
    const unsubscribe = subscribeToSystemTheme();

    systemChangeListener?.({ matches: true } as MediaQueryListEvent);

    expect(document.documentElement).toHaveClass('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
    expect(localStorage.getItem(LOCAL_STORAGE_KEYS.THEME)).toBe('system');
    expect(matchMedia).toHaveBeenCalledWith('(prefers-color-scheme: dark)');

    localStorage.setItem(LOCAL_STORAGE_KEYS.THEME, 'light');
    systemChangeListener?.({ matches: false } as MediaQueryListEvent);
    expect(document.documentElement).toHaveClass('dark');

    localStorage.setItem(LOCAL_STORAGE_KEYS.THEME, 'midnight');
    expect(() => systemChangeListener?.({ matches: false } as MediaQueryListEvent)).not.toThrow();
    expect(document.documentElement).toHaveClass('dark');

    localStorage.setItem(LOCAL_STORAGE_KEYS.THEME, 'system');
    unsubscribe();
    expect(mediaQueryList.removeEventListener).toHaveBeenCalledWith('change', expect.any(Function));
    systemChangeListener?.({ matches: false } as MediaQueryListEvent);
    expect(document.documentElement).toHaveClass('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
  });
});
