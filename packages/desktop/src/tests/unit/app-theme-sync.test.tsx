import { render, waitFor } from '@testing-library/react';
import type { ComponentType } from 'react';
import { beforeAll, beforeEach, expect, test, vi } from 'vitest';

const themeActions = vi.hoisted(() => ({
  subscribeToSystemTheme: vi.fn(),
  syncWithLocalTheme: vi.fn(),
}));
const appearanceActions = vi.hoisted(() => ({ syncAppearancePreferences: vi.fn() }));
const languageActions = vi.hoisted(() => ({ updateAppLanguage: vi.fn() }));
const toastActions = vi.hoisted(() => ({ error: vi.fn() }));
const unsubscribe = vi.hoisted(() => vi.fn());
const i18n = vi.hoisted(() => ({ language: 'zh-CN' }));

vi.mock('@/actions/theme', () => themeActions);
vi.mock('@/actions/appearance', () => appearanceActions);
vi.mock('@/actions/language', () => languageActions);
vi.mock('@/components/ui/sonner', () => ({ Toaster: () => null }));
vi.mock('sonner', () => ({ toast: toastActions }));
vi.mock('@/utils/routes', () => ({ router: {} }));
vi.mock('@tanstack/react-router', () => ({ RouterProvider: () => null }));
vi.mock('react-dom/client', () => ({ createRoot: () => ({ render: vi.fn() }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ i18n }) }));

let App: ComponentType;

beforeAll(async () => {
  document.body.innerHTML = '<div id="app"></div>';
  ({ default: App } = await import('@/app'));
});

beforeEach(() => {
  vi.clearAllMocks();
  themeActions.subscribeToSystemTheme.mockReturnValue(unsubscribe);
  themeActions.syncWithLocalTheme.mockResolvedValue(undefined);
  appearanceActions.syncAppearancePreferences.mockReturnValue(undefined);
  languageActions.updateAppLanguage.mockResolvedValue(undefined);
});

test('subscribes to live system theme changes for the App lifetime', async () => {
  const view = render(<App />);

  await waitFor(() => expect(themeActions.syncWithLocalTheme).toHaveBeenCalledTimes(1));
  expect(themeActions.subscribeToSystemTheme).toHaveBeenCalledTimes(1);

  view.unmount();

  expect(unsubscribe).toHaveBeenCalledTimes(1);
});

test('syncs renderer appearance preferences when the App mounts', async () => {
  render(<App />);

  await waitFor(() => expect(appearanceActions.syncAppearancePreferences).toHaveBeenCalledTimes(1));
});

test('keeps an appearance startup failure visible without blocking the other preferences', async () => {
  const failure = new Error('invalid appearance preference');
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  appearanceActions.syncAppearancePreferences.mockImplementation(() => {
    throw failure;
  });

  render(<App />);

  await waitFor(() =>
    expect(toastActions.error).toHaveBeenCalledWith('外观偏好恢复失败', {
      description: 'invalid appearance preference',
    }),
  );
  expect(consoleError).toHaveBeenCalledWith('同步外观偏好失败：', failure);
  expect(themeActions.syncWithLocalTheme).toHaveBeenCalledTimes(1);
  expect(languageActions.updateAppLanguage).toHaveBeenCalledTimes(1);
});
