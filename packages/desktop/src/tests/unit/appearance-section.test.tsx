import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const themeActions = vi.hoisted(() => ({
  getCurrentTheme: vi.fn(),
  setTheme: vi.fn(),
}));

const toastActions = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
}));

vi.mock('@/actions/theme', () => themeActions);
vi.mock('sonner', () => ({ toast: toastActions }));

import AppearanceSection from '@/components/settings/sections/appearance';

beforeEach(() => {
  vi.clearAllMocks();
  themeActions.getCurrentTheme.mockResolvedValue({ local: null, system: 'system' });
  themeActions.setTheme.mockResolvedValue(undefined);
});

describe('AppearanceSection theme mode', () => {
  test.each([
    ['system', '系统'],
    ['light', '浅色'],
    ['dark', '深色'],
  ] as const)('shows the confirmed %s preference when the section opens', async (local, label) => {
    themeActions.getCurrentTheme.mockResolvedValue({ local, system: 'system' });

    render(<AppearanceSection />);

    await waitFor(() => expect(screen.getByRole('button', { name: label })).toHaveAttribute('aria-pressed', 'true'));
    expect(themeActions.getCurrentTheme).toHaveBeenCalledTimes(1);
  });

  test('uses system when there is no saved preference', async () => {
    render(<AppearanceSection />);

    await waitFor(() => expect(screen.getByRole('button', { name: '系统' })).toHaveAttribute('aria-pressed', 'true'));
    expect(themeActions.getCurrentTheme).toHaveBeenCalledTimes(1);
  });

  test('keeps the confirmed mode until the selected theme is actually saved', async () => {
    const user = userEvent.setup();
    const save = deferred<void>();
    themeActions.getCurrentTheme.mockResolvedValue({ local: 'dark', system: 'system' });
    themeActions.setTheme.mockReturnValue(save.promise);
    render(<AppearanceSection />);
    const darkButton = screen.getByRole('button', { name: '深色' });
    const lightButton = screen.getByRole('button', { name: '浅色' });
    await waitFor(() => expect(darkButton).toHaveAttribute('aria-pressed', 'true'));

    await user.click(lightButton);

    expect(themeActions.setTheme).toHaveBeenCalledWith('light');
    expect(screen.getByRole('status')).toHaveTextContent('正在保存主题偏好…');
    expect(darkButton).toHaveAttribute('aria-pressed', 'true');
    expect(lightButton).toHaveAttribute('aria-pressed', 'false');
    expect(darkButton).toBeDisabled();
    expect(lightButton).toBeDisabled();

    await act(async () => {
      save.resolve();
      await save.promise;
    });

    await waitFor(() => expect(lightButton).toHaveAttribute('aria-pressed', 'true'));
    expect(screen.getByText('主题偏好已保存')).toBeInTheDocument();
    expect(toastActions.success).toHaveBeenCalledWith('已切换为浅色主题');
    expect(toastActions.error).not.toHaveBeenCalled();
  });

  test('blocks concurrent selections while a theme change is pending', async () => {
    const user = userEvent.setup();
    const save = deferred<void>();
    themeActions.getCurrentTheme.mockResolvedValue({ local: 'dark', system: 'system' });
    themeActions.setTheme.mockReturnValue(save.promise);
    render(<AppearanceSection />);
    const darkButton = screen.getByRole('button', { name: '深色' });
    const lightButton = screen.getByRole('button', { name: '浅色' });
    const systemButton = screen.getByRole('button', { name: '系统' });
    await waitFor(() => expect(darkButton).toHaveAttribute('aria-pressed', 'true'));

    await user.click(lightButton);
    await user.click(systemButton);

    expect(themeActions.setTheme).toHaveBeenCalledTimes(1);
    expect(themeActions.setTheme).toHaveBeenCalledWith('light');

    await act(async () => {
      save.resolve();
      await save.promise;
    });
  });

  test('keeps the last confirmed mode and exposes the real action error', async () => {
    const user = userEvent.setup();
    themeActions.getCurrentTheme.mockResolvedValue({ local: 'light', system: 'system' });
    themeActions.setTheme.mockRejectedValue(new Error('nativeTheme unavailable'));
    render(<AppearanceSection />);
    const lightButton = screen.getByRole('button', { name: '浅色' });
    await waitFor(() => expect(lightButton).toHaveAttribute('aria-pressed', 'true'));

    await user.click(screen.getByRole('button', { name: '深色' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('nativeTheme unavailable');
    expect(alert).toHaveTextContent('请重试切换为深色主题');
    expect(lightButton).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '深色' })).toHaveAttribute('aria-pressed', 'false');
    expect(toastActions.error).toHaveBeenCalledWith('主题切换失败', {
      description: 'nativeTheme unavailable',
    });
    expect(toastActions.success).not.toHaveBeenCalled();
  });

  test('offers an explicit retry for the failed target mode', async () => {
    const user = userEvent.setup();
    themeActions.getCurrentTheme.mockResolvedValue({ local: 'light', system: 'system' });
    themeActions.setTheme.mockRejectedValueOnce(new Error('nativeTheme unavailable')).mockResolvedValueOnce(undefined);
    render(<AppearanceSection />);
    await waitFor(() => expect(screen.getByRole('button', { name: '浅色' })).toHaveAttribute('aria-pressed', 'true'));

    await user.click(screen.getByRole('button', { name: '深色' }));
    await user.click(await screen.findByRole('button', { name: '重试切换为深色主题' }));

    await waitFor(() => expect(screen.getByRole('button', { name: '深色' })).toHaveAttribute('aria-pressed', 'true'));
    expect(themeActions.setTheme).toHaveBeenNthCalledWith(1, 'dark');
    expect(themeActions.setTheme).toHaveBeenNthCalledWith(2, 'dark');
  });

  test('exposes a preference read failure instead of reporting a saved state', async () => {
    themeActions.getCurrentTheme.mockRejectedValue(new Error('localStorage denied'));

    render(<AppearanceSection />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('localStorage denied');
    expect(alert).toHaveTextContent('请检查存储权限后重试');
    expect(screen.queryByText('主题偏好已保存')).not.toBeInTheDocument();
    expect(toastActions.error).toHaveBeenCalledWith('主题偏好读取失败', {
      description: 'localStorage denied',
    });
  });

  test('can overwrite an invalid or unreadable preference with system mode', async () => {
    const user = userEvent.setup();
    themeActions.getCurrentTheme.mockRejectedValue(new Error('invalid saved theme'));
    render(<AppearanceSection />);

    await user.click(await screen.findByRole('button', { name: '使用系统模式重试' }));

    await waitFor(() => expect(themeActions.setTheme).toHaveBeenCalledWith('system'));
    expect(screen.getByRole('button', { name: '系统' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('主题偏好已保存')).toBeInTheDocument();
  });

  test('does not publish a late theme result after unmount', async () => {
    const user = userEvent.setup();
    const save = deferred<void>();
    themeActions.getCurrentTheme.mockResolvedValue({ local: 'light', system: 'system' });
    themeActions.setTheme.mockReturnValue(save.promise);
    const view = render(<AppearanceSection />);
    await waitFor(() => expect(screen.getByRole('button', { name: '浅色' })).toHaveAttribute('aria-pressed', 'true'));
    await user.click(screen.getByRole('button', { name: '深色' }));

    view.unmount();
    await act(async () => {
      save.resolve();
      await save.promise;
    });

    expect(toastActions.success).not.toHaveBeenCalled();
    expect(toastActions.error).not.toHaveBeenCalled();
  });

  test('does not claim that unrelated in-memory controls were saved at a fixed time', async () => {
    render(<AppearanceSection />);

    await waitFor(() => expect(themeActions.getCurrentTheme).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('已保存 12:04')).not.toBeInTheDocument();
  });
});

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}
