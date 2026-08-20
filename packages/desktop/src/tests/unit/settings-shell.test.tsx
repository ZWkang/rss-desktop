import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';

const savedSearchActions = vi.hoisted(() => ({
  listSavedSearches: vi.fn(),
}));
const tagActions = vi.hoisted(() => ({
  listTags: vi.fn(),
}));
const ruleActions = vi.hoisted(() => ({
  listRules: vi.fn(),
}));
const themeActions = vi.hoisted(() => ({
  getCurrentTheme: vi.fn(),
  setTheme: vi.fn(),
}));
const appearanceActions = vi.hoisted(() => ({
  getAppearancePreferences: vi.fn(),
  setAppearancePreferences: vi.fn(),
}));
const runtimeSettingsActions = vi.hoisted(() => ({
  getRuntimeSettings: vi.fn(),
  setRuntimeSettings: vi.fn(),
}));

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props}>{children}</a>,
}));
vi.mock('@/actions/saved-search', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/actions/saved-search')>()),
  ...savedSearchActions,
}));
vi.mock('@/actions/tag', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/actions/tag')>()),
  ...tagActions,
}));
vi.mock('@/actions/rule', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/actions/rule')>()),
  ...ruleActions,
}));
vi.mock('@/actions/theme', () => themeActions);
vi.mock('@/actions/appearance', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/actions/appearance')>()),
  ...appearanceActions,
}));
vi.mock('@/actions/runtime-settings', () => runtimeSettingsActions);

import SettingsShell from '@/components/settings/settings-shell';

beforeEach(() => {
  savedSearchActions.listSavedSearches.mockReset().mockResolvedValue([]);
  tagActions.listTags.mockReset().mockResolvedValue([]);
  ruleActions.listRules.mockReset().mockResolvedValue({
    rules: [],
    ruleSet: { version: 0, updatedAtMs: 0 },
  });
  themeActions.getCurrentTheme.mockReset().mockResolvedValue({ local: 'system', system: 'system' });
  themeActions.setTheme.mockReset().mockResolvedValue(undefined);
  const appearance = {
    version: 1,
    accent: 'terracotta',
    highContrast: false,
    bodyFontSizePx: 17,
    density: 'default',
  } as const;
  appearanceActions.getAppearancePreferences.mockReset().mockReturnValue(appearance);
  appearanceActions.setAppearancePreferences.mockReset().mockImplementation((next) => next);
  runtimeSettingsActions.getRuntimeSettings.mockReset().mockResolvedValue({ preventSystemSleep: false });
  runtimeSettingsActions.setRuntimeSettings.mockReset().mockImplementation(async (next) => next);
});

test('does not present a fixed timestamp as the settings save result', async () => {
  render(<SettingsShell />);

  expect(await screen.findByRole('button', { name: '系统' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.queryByText('12:04')).not.toBeInTheDocument();
});

test('keeps Reading navigation visible without mounting information management', async () => {
  const user = userEvent.setup();
  render(<SettingsShell />);

  const settingsNavigation = screen.getByRole('navigation');
  const appearanceButton = within(settingsNavigation).getByRole('button', { name: '外观' });
  const readingButton = within(settingsNavigation).getByRole('button', { name: '阅读' });
  expect(within(settingsNavigation).getAllByRole('button')).toHaveLength(9);
  expect(screen.queryByRole('heading', { level: 2, name: '阅读' })).not.toBeInTheDocument();
  expect(savedSearchActions.listSavedSearches).not.toHaveBeenCalled();
  expect(tagActions.listTags).not.toHaveBeenCalled();
  expect(ruleActions.listRules).not.toHaveBeenCalled();

  await user.click(readingButton);

  expect(readingButton).toHaveAttribute('aria-current', 'page');
  const readingCard = screen.getByRole('heading', { level: 2, name: '阅读' }).closest('article');
  expect(readingCard).not.toBeNull();
  expect(within(readingCard as HTMLElement).getByText('正在设计中')).toBeInTheDocument();
  expect(within(readingCard as HTMLElement).getByText('即将上线')).toBeInTheDocument();
  expect(screen.queryByRole('heading', { hidden: true, name: '信息管理' })).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { hidden: true, name: '保存搜索' })).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { hidden: true, name: '标签管理' })).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { hidden: true, name: '内容规则' })).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { hidden: true, name: '规则' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { hidden: true, name: '预览全部历史规则' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { hidden: true, name: '评估历史' })).not.toBeInTheDocument();

  await user.click(appearanceButton);
  expect(screen.queryByRole('heading', { level: 2, name: '阅读' })).not.toBeInTheDocument();
  await user.click(readingButton);
  expect(screen.getByRole('heading', { level: 2, name: '阅读' })).toBeInTheDocument();
  expect(savedSearchActions.listSavedSearches).not.toHaveBeenCalled();
  expect(tagActions.listTags).not.toHaveBeenCalled();
  expect(ruleActions.listRules).not.toHaveBeenCalled();
});

test('widens only the Appearance content for the responsive preview column', async () => {
  const user = userEvent.setup();
  render(<SettingsShell />);

  await screen.findByRole('slider', { name: '正文字号' });
  const content = screen.getByTestId('settings-content-body');
  expect(content).toHaveClass('max-w-5xl');

  await user.click(within(screen.getByRole('navigation')).getByRole('button', { name: '阅读' }));

  expect(content).toHaveClass('max-w-3xl');
  expect(content).not.toHaveClass('max-w-5xl');
});

test('mounts the real General runtime section only when selected', async () => {
  const user = userEvent.setup();
  render(<SettingsShell />);

  expect(runtimeSettingsActions.getRuntimeSettings).not.toHaveBeenCalled();
  await user.click(within(screen.getByRole('navigation')).getByRole('button', { name: '通用' }));

  expect(await screen.findByRole('heading', { level: 1, name: '通用' })).toBeVisible();
  expect(screen.getByRole('heading', { level: 2, name: '运行时' })).toBeVisible();
  expect(screen.getByRole('switch', { name: '运行时防止系统休眠' })).toBeEnabled();
  expect(runtimeSettingsActions.getRuntimeSettings).toHaveBeenCalledOnce();
});
