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

import SettingsShell from '@/components/settings/settings-shell';

beforeEach(() => {
  savedSearchActions.listSavedSearches.mockReset().mockResolvedValue([]);
  tagActions.listTags.mockReset().mockResolvedValue([]);
  ruleActions.listRules.mockReset().mockResolvedValue({
    rules: [],
    ruleSet: { version: 0, updatedAtMs: 0 },
  });
});

test('uses the existing Reading navigation for continuous Saved Search, Tag, and Rule management', async () => {
  const user = userEvent.setup();
  render(<SettingsShell />);

  const settingsNavigation = screen.getByRole('navigation');
  const readingButton = within(settingsNavigation).getByRole('button', { name: '阅读' });
  expect(within(settingsNavigation).getAllByRole('button')).toHaveLength(9);

  await user.click(readingButton);

  expect(readingButton).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('heading', { name: '信息管理' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: '保存搜索' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: '标签管理' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: '内容规则' })).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: '规则' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '预览全部历史规则' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '评估历史' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '打开结果' })).not.toBeInTheDocument();
  expect(screen.queryByRole('tablist')).not.toBeInTheDocument();
});
