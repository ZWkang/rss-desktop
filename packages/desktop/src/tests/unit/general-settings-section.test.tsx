import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const runtimeSettingsActions = vi.hoisted(() => ({
  getRuntimeSettings: vi.fn(),
  setRuntimeSettings: vi.fn(),
}));
const toastActions = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));

vi.mock('@/actions/runtime-settings', () => runtimeSettingsActions);
vi.mock('sonner', () => ({ toast: toastActions }));

import GeneralSettingsSection from '@/components/settings/sections/general';

beforeEach(() => {
  vi.clearAllMocks();
  runtimeSettingsActions.getRuntimeSettings.mockResolvedValue({ preventSystemSleep: false });
  runtimeSettingsActions.setRuntimeSettings.mockImplementation(async (next) => next);
});

describe('GeneralSettingsSection', () => {
  test('disables the switch until the initial confirmed value has loaded', async () => {
    const read = deferred<{ preventSystemSleep: boolean }>();
    runtimeSettingsActions.getRuntimeSettings.mockReturnValue(read.promise);
    render(<GeneralSettingsSection />);
    const control = screen.getByRole('switch', { name: '运行时防止系统休眠' });

    expect(control).toBeDisabled();
    expect(control).toHaveAttribute('aria-checked', 'false');
    expect(control).toHaveAttribute('aria-busy', 'true');
    expect(control.querySelector('[data-slot="spinner"]')).not.toBeNull();
    expect(screen.queryByText(/正在读取运行时设置/)).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    await act(async () => {
      read.resolve({ preventSystemSleep: true });
      await read.promise;
    });

    await waitFor(() => expect(control).toBeEnabled());
    expect(control).toHaveAttribute('aria-checked', 'true');
    expect(control).toHaveAttribute('aria-busy', 'false');
    expect(control.querySelector('[data-slot="spinner"]')).toBeNull();
  });

  test('keeps the confirmed state while saving and accepts keyboard toggling', async () => {
    const user = userEvent.setup();
    const save = deferred<{ preventSystemSleep: boolean }>();
    runtimeSettingsActions.setRuntimeSettings.mockReturnValue(save.promise);
    render(<GeneralSettingsSection />);
    const control = await screen.findByRole('switch', { name: '运行时防止系统休眠' });
    await waitFor(() => expect(control).toBeEnabled());

    control.focus();
    await user.keyboard(' ');

    expect(runtimeSettingsActions.setRuntimeSettings).toHaveBeenCalledWith({ preventSystemSleep: true });
    expect(control).toBeDisabled();
    expect(control).toHaveAttribute('aria-checked', 'false');
    expect(control).toHaveAttribute('aria-busy', 'true');
    expect(control.querySelector('[data-slot="spinner"]')).not.toBeNull();
    expect(screen.queryByText(/正在(?:开启|关闭)运行时防止系统休眠/)).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    await act(async () => {
      save.resolve({ preventSystemSleep: true });
      await save.promise;
    });

    await waitFor(() => expect(control).toHaveAttribute('aria-checked', 'true'));
    expect(control).toBeEnabled();
    expect(toastActions.success).toHaveBeenCalledWith('已开启运行时防止系统休眠', {
      id: 'desktop-preference-success',
    });
  });

  test('retains the last confirmed state and retries the exact failed target', async () => {
    const user = userEvent.setup();
    runtimeSettingsActions.getRuntimeSettings.mockResolvedValue({ preventSystemSleep: true });
    runtimeSettingsActions.setRuntimeSettings
      .mockRejectedValueOnce(new Error('powerSaveBlocker stop failed'))
      .mockResolvedValueOnce({ preventSystemSleep: false });
    render(<GeneralSettingsSection />);
    const control = screen.getByRole('switch', { name: '运行时防止系统休眠' });
    await waitFor(() => expect(control).toHaveAttribute('aria-checked', 'true'));

    await user.click(control);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('powerSaveBlocker stop failed');
    expect(alert).toHaveTextContent('开关仍显示上一次确认值；实际运行时状态以错误详情为准');
    expect(control).toHaveAttribute('aria-checked', 'true');
    expect(toastActions.success).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '重试关闭运行时防止系统休眠' }));

    await waitFor(() => expect(control).toHaveAttribute('aria-checked', 'false'));
    expect(runtimeSettingsActions.setRuntimeSettings).toHaveBeenNthCalledWith(1, { preventSystemSleep: false });
    expect(runtimeSettingsActions.setRuntimeSettings).toHaveBeenNthCalledWith(2, { preventSystemSleep: false });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('keeps read errors visible and provides an exact read retry', async () => {
    const user = userEvent.setup();
    runtimeSettingsActions.getRuntimeSettings
      .mockRejectedValueOnce(new Error('runtime settings document is invalid'))
      .mockResolvedValueOnce({ preventSystemSleep: false });
    render(<GeneralSettingsSection />);

    expect(await screen.findByRole('alert')).toHaveTextContent('runtime settings document is invalid');
    const control = screen.getByRole('switch', { name: '运行时防止系统休眠' });
    expect(control).toBeDisabled();
    await user.click(screen.getByRole('button', { name: '重试读取运行时设置' }));

    await waitFor(() => expect(control).toBeEnabled());
    expect(runtimeSettingsActions.getRuntimeSettings).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((fulfill) => {
    resolve = fulfill;
  });
  return { promise, resolve };
}
