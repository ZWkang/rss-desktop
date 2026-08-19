import { render, waitFor } from '@testing-library/react';
import type { ComponentType } from 'react';
import { beforeAll, beforeEach, expect, test, vi } from 'vitest';

const themeActions = vi.hoisted(() => ({
  subscribeToSystemTheme: vi.fn(),
  syncWithLocalTheme: vi.fn(),
}));
const languageActions = vi.hoisted(() => ({ updateAppLanguage: vi.fn() }));
const unsubscribe = vi.hoisted(() => vi.fn());
const i18n = vi.hoisted(() => ({ language: 'zh-CN' }));

vi.mock('@/actions/theme', () => themeActions);
vi.mock('@/actions/language', () => languageActions);
vi.mock('@/components/ui/sonner', () => ({ Toaster: () => null }));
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
  languageActions.updateAppLanguage.mockResolvedValue(undefined);
});

test('subscribes to live system theme changes for the App lifetime', async () => {
  const view = render(<App />);

  await waitFor(() => expect(themeActions.syncWithLocalTheme).toHaveBeenCalledTimes(1));
  expect(themeActions.subscribeToSystemTheme).toHaveBeenCalledTimes(1);

  view.unmount();

  expect(unsubscribe).toHaveBeenCalledTimes(1);
});
