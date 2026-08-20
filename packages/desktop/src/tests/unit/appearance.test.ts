import { LOCAL_STORAGE_KEYS } from '@/constants';
import {
  DEFAULT_APPEARANCE_PREFERENCES,
  getAppearancePreferences,
  setAppearancePreferences,
  syncAppearancePreferences,
  type AppearancePreferences,
} from '@/actions/appearance';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const SAVED_PREFERENCES: AppearancePreferences = {
  version: 1,
  accent: 'cool-blue',
  highContrast: true,
  bodyFontSizePx: 20,
  density: 'compact',
};

beforeEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  document.documentElement.removeAttribute('data-accent');
  document.documentElement.removeAttribute('data-high-contrast');
  document.documentElement.removeAttribute('data-density');
  document.documentElement.style.removeProperty('--reader-font-size');
});

describe('appearance preferences storage boundary', () => {
  test('returns the current visual defaults when no preference has been saved', () => {
    expect(getAppearancePreferences()).toEqual(DEFAULT_APPEARANCE_PREFERENCES);
    expect(localStorage.getItem(LOCAL_STORAGE_KEYS.APPEARANCE)).toBeNull();
  });

  test('syncs the visual defaults to the root without creating a stored preference', () => {
    expect(syncAppearancePreferences()).toEqual(DEFAULT_APPEARANCE_PREFERENCES);
    expect(document.documentElement).toHaveAttribute('data-accent', 'terracotta');
    expect(document.documentElement).toHaveAttribute('data-high-contrast', 'false');
    expect(document.documentElement).toHaveAttribute('data-density', 'default');
    expect(document.documentElement.style.getPropertyValue('--reader-font-size')).toBe('17px');
    expect(localStorage.getItem(LOCAL_STORAGE_KEYS.APPEARANCE)).toBeNull();
  });

  test('parses a saved version 1 preference without rewriting it', () => {
    const serialized = JSON.stringify(SAVED_PREFERENCES);
    localStorage.setItem(LOCAL_STORAGE_KEYS.APPEARANCE, serialized);

    expect(getAppearancePreferences()).toEqual(SAVED_PREFERENCES);
    expect(localStorage.getItem(LOCAL_STORAGE_KEYS.APPEARANCE)).toBe(serialized);
  });

  test.each([
    ['broken JSON', '{'],
    ['unknown version', JSON.stringify({ ...SAVED_PREFERENCES, version: 2 })],
    ['unknown accent', JSON.stringify({ ...SAVED_PREFERENCES, accent: 'violet' })],
    ['unknown density', JSON.stringify({ ...SAVED_PREFERENCES, density: 'spacious' })],
    ['font size below the range', JSON.stringify({ ...SAVED_PREFERENCES, bodyFontSizePx: 13 })],
    ['font size above the range', JSON.stringify({ ...SAVED_PREFERENCES, bodyFontSizePx: 25 })],
    ['fractional font size', JSON.stringify({ ...SAVED_PREFERENCES, bodyFontSizePx: 17.5 })],
  ])('rejects %s and leaves the untrusted value untouched', (_label, serialized) => {
    localStorage.setItem(LOCAL_STORAGE_KEYS.APPEARANCE, serialized);

    expect(() => getAppearancePreferences()).toThrow();
    expect(localStorage.getItem(LOCAL_STORAGE_KEYS.APPEARANCE)).toBe(serialized);
  });

  test('syncs a confirmed preference to the root appearance contract', () => {
    localStorage.setItem(LOCAL_STORAGE_KEYS.APPEARANCE, JSON.stringify(SAVED_PREFERENCES));

    expect(syncAppearancePreferences()).toEqual(SAVED_PREFERENCES);
    expect(document.documentElement).toHaveAttribute('data-accent', 'cool-blue');
    expect(document.documentElement).toHaveAttribute('data-high-contrast', 'true');
    expect(document.documentElement).toHaveAttribute('data-density', 'compact');
    expect(document.documentElement.style.getPropertyValue('--reader-font-size')).toBe('20px');
  });

  test('surfaces a localStorage read failure without mutating the root appearance', () => {
    document.documentElement.dataset.accent = 'amber';
    document.documentElement.dataset.highContrast = 'true';
    document.documentElement.dataset.density = 'relaxed';
    document.documentElement.style.setProperty('--reader-font-size', '22px');
    const storageError = new Error('localStorage read denied');
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw storageError;
    });

    expect(() => syncAppearancePreferences()).toThrow(storageError);
    expect(document.documentElement).toHaveAttribute('data-accent', 'amber');
    expect(document.documentElement).toHaveAttribute('data-high-contrast', 'true');
    expect(document.documentElement).toHaveAttribute('data-density', 'relaxed');
    expect(document.documentElement.style.getPropertyValue('--reader-font-size')).toBe('22px');
  });

  test.each([
    [{ accent: 'terracotta' as const }, ['data-accent', 'terracotta']],
    [{ accent: 'cool-blue' as const }, ['data-accent', 'cool-blue']],
    [{ accent: 'teal' as const }, ['data-accent', 'teal']],
    [{ accent: 'amber' as const }, ['data-accent', 'amber']],
    [{ accent: 'rose' as const }, ['data-accent', 'rose']],
    [{ highContrast: true }, ['data-high-contrast', 'true']],
    [{ bodyFontSizePx: 14 }, ['--reader-font-size', '14px']],
    [{ bodyFontSizePx: 24 }, ['--reader-font-size', '24px']],
    [{ density: 'compact' as const }, ['data-density', 'compact']],
    [{ density: 'default' as const }, ['data-density', 'default']],
    [{ density: 'relaxed' as const }, ['data-density', 'relaxed']],
  ])('persists and applies a complete preference update for %o', (change, [name, expected]) => {
    const next = { ...DEFAULT_APPEARANCE_PREFERENCES, ...change };

    expect(setAppearancePreferences(next)).toEqual(next);
    expect(localStorage.getItem(LOCAL_STORAGE_KEYS.APPEARANCE)).toBe(JSON.stringify(next));
    const actual = name.startsWith('--')
      ? document.documentElement.style.getPropertyValue(name)
      : document.documentElement.getAttribute(name);
    expect(actual).toBe(expected);
  });

  test('restores the complete prior DOM state when storage rejects the update', () => {
    const previousPreferences: AppearancePreferences = {
      version: 1,
      accent: 'teal',
      highContrast: false,
      bodyFontSizePx: 16,
      density: 'compact',
    };
    localStorage.setItem(LOCAL_STORAGE_KEYS.APPEARANCE, JSON.stringify(previousPreferences));
    document.documentElement.dataset.accent = 'teal';
    document.documentElement.dataset.highContrast = 'false';
    document.documentElement.dataset.density = 'compact';
    document.documentElement.style.setProperty('--reader-font-size', '16px');
    const storageError = new Error('storage quota exceeded');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw storageError;
    });

    expect(() => setAppearancePreferences(SAVED_PREFERENCES)).toThrow('storage quota exceeded');
    expect(document.documentElement).toHaveAttribute('data-accent', 'teal');
    expect(document.documentElement).toHaveAttribute('data-high-contrast', 'false');
    expect(document.documentElement).toHaveAttribute('data-density', 'compact');
    expect(document.documentElement.style.getPropertyValue('--reader-font-size')).toBe('16px');
    expect(localStorage.getItem(LOCAL_STORAGE_KEYS.APPEARANCE)).toBe(JSON.stringify(previousPreferences));
  });

  test('removes newly applied root state when storage fails from an uninitialized DOM', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage unavailable');
    });

    expect(() => setAppearancePreferences(SAVED_PREFERENCES)).toThrow('storage unavailable');
    expect(document.documentElement).not.toHaveAttribute('data-accent');
    expect(document.documentElement).not.toHaveAttribute('data-high-contrast');
    expect(document.documentElement).not.toHaveAttribute('data-density');
    expect(document.documentElement.style.getPropertyValue('--reader-font-size')).toBe('');
  });
});
