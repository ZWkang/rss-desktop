import { os } from '@orpc/server';
import { nativeTheme } from 'electron';

import { themeModeSchema } from './schemas';

export const getCurrentThemeMode = os.handler(() => nativeTheme.themeSource);

export const toggleThemeMode = os.handler(() => {
  nativeTheme.themeSource = nativeTheme.shouldUseDarkColors ? 'light' : 'dark';
  return nativeTheme.shouldUseDarkColors;
});

export const setThemeMode = os.input(themeModeSchema).handler(({ input }) => {
  nativeTheme.themeSource = input;
  return nativeTheme.shouldUseDarkColors;
});
