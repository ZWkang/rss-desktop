import { z } from 'zod';

import { LOCAL_STORAGE_KEYS } from '@/constants';

const appearancePreferencesSchema = z
  .object({
    version: z.literal(1),
    accent: z.enum(['terracotta', 'cool-blue', 'teal', 'amber', 'rose']),
    highContrast: z.boolean(),
    bodyFontSizePx: z.number().int().min(14).max(24),
    density: z.enum(['compact', 'default', 'relaxed']),
  })
  .strict();

export type AppearancePreferences = z.infer<typeof appearancePreferencesSchema>;
export type AccentPreference = AppearancePreferences['accent'];
export type DensityPreference = AppearancePreferences['density'];

export const DEFAULT_APPEARANCE_PREFERENCES: AppearancePreferences = {
  version: 1,
  accent: 'terracotta',
  highContrast: false,
  bodyFontSizePx: 17,
  density: 'default',
};

type RootAppearanceSnapshot = {
  accent: string | null;
  highContrast: string | null;
  density: string | null;
  readerFontSize: string;
};

export function getAppearancePreferences(): AppearancePreferences {
  const storedPreferences = localStorage.getItem(LOCAL_STORAGE_KEYS.APPEARANCE);
  if (storedPreferences === null) return { ...DEFAULT_APPEARANCE_PREFERENCES };
  return appearancePreferencesSchema.parse(JSON.parse(storedPreferences));
}

export function syncAppearancePreferences(): AppearancePreferences {
  const preferences = getAppearancePreferences();
  applyAppearancePreferences(preferences);
  return preferences;
}

export function setAppearancePreferences(next: AppearancePreferences): AppearancePreferences {
  const preferences = appearancePreferencesSchema.parse(next);
  const snapshot = captureRootAppearance();

  applyAppearancePreferences(preferences);
  try {
    localStorage.setItem(LOCAL_STORAGE_KEYS.APPEARANCE, JSON.stringify(preferences));
  } catch (error: unknown) {
    restoreRootAppearance(snapshot);
    throw new Error(`保存外观偏好失败，已恢复原外观：${formatError(error)}`, { cause: error });
  }

  return preferences;
}

function applyAppearancePreferences(preferences: AppearancePreferences): void {
  const root = document.documentElement;
  root.dataset.accent = preferences.accent;
  root.dataset.highContrast = String(preferences.highContrast);
  root.dataset.density = preferences.density;
  root.style.setProperty('--reader-font-size', `${preferences.bodyFontSizePx}px`);
}

function captureRootAppearance(): RootAppearanceSnapshot {
  const root = document.documentElement;
  return {
    accent: root.getAttribute('data-accent'),
    highContrast: root.getAttribute('data-high-contrast'),
    density: root.getAttribute('data-density'),
    readerFontSize: root.style.getPropertyValue('--reader-font-size'),
  };
}

function restoreRootAppearance(snapshot: RootAppearanceSnapshot): void {
  restoreAttribute('data-accent', snapshot.accent);
  restoreAttribute('data-high-contrast', snapshot.highContrast);
  restoreAttribute('data-density', snapshot.density);
  if (snapshot.readerFontSize.length === 0) {
    document.documentElement.style.removeProperty('--reader-font-size');
  } else {
    document.documentElement.style.setProperty('--reader-font-size', snapshot.readerFontSize);
  }
}

function restoreAttribute(name: string, value: string | null): void {
  if (value === null) {
    document.documentElement.removeAttribute(name);
  } else {
    document.documentElement.setAttribute(name, value);
  }
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
