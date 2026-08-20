import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const themeActions = vi.hoisted(() => ({
  getCurrentTheme: vi.fn(),
  setTheme: vi.fn(),
}));

const appearanceActions = vi.hoisted(() => ({
  getAppearancePreferences: vi.fn(),
  setAppearancePreferences: vi.fn(),
}));

const toastActions = vi.hoisted(() => ({
  error: vi.fn(),
  success: vi.fn(),
}));

vi.mock('@/actions/theme', () => themeActions);
vi.mock('@/actions/appearance', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/actions/appearance')>()),
  ...appearanceActions,
}));
vi.mock('sonner', () => ({ toast: toastActions }));

import AppearanceSection from '@/components/settings/sections/appearance';

const DEFAULT_APPEARANCE = {
  version: 1 as const,
  accent: 'terracotta' as const,
  highContrast: false,
  bodyFontSizePx: 17,
  density: 'default' as const,
};
const PREFERENCE_SUCCESS_TOAST_OPTIONS = { id: 'desktop-preference-success' };

beforeEach(() => {
  vi.clearAllMocks();
  themeActions.getCurrentTheme.mockResolvedValue({ local: null, system: 'system' });
  themeActions.setTheme.mockResolvedValue(undefined);
  appearanceActions.getAppearancePreferences.mockReturnValue(DEFAULT_APPEARANCE);
  appearanceActions.setAppearancePreferences.mockImplementation((next) => next);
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
    expect(screen.queryByText('主题偏好已保存')).not.toBeInTheDocument();
    expect(toastActions.success).toHaveBeenCalledWith('已切换为浅色主题', PREFERENCE_SUCCESS_TOAST_OPTIONS);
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
    expect(toastActions.success).toHaveBeenCalledTimes(1);
    expect(toastActions.success).toHaveBeenCalledWith('已切换为深色主题', PREFERENCE_SUCCESS_TOAST_OPTIONS);
    expect(screen.queryByText('主题偏好已保存')).not.toBeInTheDocument();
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
    expect(screen.queryByText('主题偏好已保存')).not.toBeInTheDocument();
    expect(toastActions.success).toHaveBeenCalledWith('已切换为系统主题', PREFERENCE_SUCCESS_TOAST_OPTIONS);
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

describe('AppearanceSection renderer appearance preferences', () => {
  test('shows saved controls and a unified live preview from one confirmed preference', async () => {
    appearanceActions.getAppearancePreferences.mockReturnValue({
      version: 1,
      accent: 'cool-blue',
      highContrast: true,
      bodyFontSizePx: 20,
      density: 'compact',
    });

    render(<AppearanceSection />);

    await waitFor(() => expect(appearanceActions.getAppearancePreferences).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('radio', { name: '冷蓝' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('switch', { name: '高对比度' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('slider', { name: '正文字号' })).toHaveAttribute('aria-valuenow', '20');
    expect(screen.getByRole('radio', { name: '紧凑' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText('14px')).toBeInTheDocument();
    expect(screen.getByText('24px')).toBeInTheDocument();

    const preview = screen.getByRole('region', { name: '实时预览' });
    expect(within(preview).getByText('实时预览')).toBeInTheDocument();
    expect(within(preview).getByText(/当前为/)).toHaveTextContent('20px 正文');
    expect(within(preview).queryByRole('button')).not.toBeInTheDocument();
  });

  test('keeps the complete font-size control in the standard right-side settings column', async () => {
    appearanceActions.getAppearancePreferences.mockReturnValue({
      ...DEFAULT_APPEARANCE,
      bodyFontSizePx: 20,
    });
    render(<AppearanceSection />);
    await waitFor(() => expect(appearanceActions.getAppearancePreferences).toHaveBeenCalledTimes(1));

    const description = screen.getByText('只调整文章阅读正文的基准字号。');
    const row = description.parentElement?.parentElement;
    expect(row).not.toBeNull();
    expect(row).toHaveClass('grid-cols-[minmax(0,1fr)_auto]');
    expect(row).not.toHaveClass('grid-cols-1');

    const labelColumn = row?.firstElementChild;
    expect(labelColumn).not.toBeNull();
    expect(within(labelColumn as HTMLElement).getByText('正文字号')).toBeInTheDocument();
    expect(within(labelColumn as HTMLElement).getByText('只调整文章阅读正文的基准字号。')).toBeInTheDocument();
    expect(within(labelColumn as HTMLElement).queryByRole('slider')).not.toBeInTheDocument();

    const sliderRoot = screen.getByRole('slider', { name: '正文字号' }).closest('[data-slot="slider"]');
    const controlGroup = sliderRoot?.parentElement;
    expect(controlGroup).not.toBeNull();
    expect(controlGroup).toHaveClass('w-56');
    expect(row?.lastElementChild).toContainElement(controlGroup as HTMLElement);
    expect(within(controlGroup as HTMLElement).getByText('14px')).toBeInTheDocument();
    expect(within(controlGroup as HTMLElement).getByText('20px')).toBeInTheDocument();
    expect(within(controlGroup as HTMLElement).getByText('24px')).toBeInTheDocument();
  });

  test('saves complete confirmed objects for accent, contrast, density and keyboard font changes', async () => {
    const user = userEvent.setup();
    render(<AppearanceSection />);
    await waitFor(() => expect(appearanceActions.getAppearancePreferences).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole('radio', { name: '玫红' }));
    expect(appearanceActions.setAppearancePreferences).toHaveBeenLastCalledWith({
      ...DEFAULT_APPEARANCE,
      accent: 'rose',
    });
    expect(toastActions.success).toHaveBeenNthCalledWith(1, '强调色已保存', PREFERENCE_SUCCESS_TOAST_OPTIONS);

    await user.click(screen.getByRole('switch', { name: '高对比度' }));
    expect(appearanceActions.setAppearancePreferences).toHaveBeenLastCalledWith({
      ...DEFAULT_APPEARANCE,
      accent: 'rose',
      highContrast: true,
    });
    expect(toastActions.success).toHaveBeenNthCalledWith(2, '高对比度已保存', PREFERENCE_SUCCESS_TOAST_OPTIONS);

    await user.click(screen.getByRole('radio', { name: '宽松' }));
    expect(appearanceActions.setAppearancePreferences).toHaveBeenLastCalledWith({
      ...DEFAULT_APPEARANCE,
      accent: 'rose',
      highContrast: true,
      density: 'relaxed',
    });
    expect(toastActions.success).toHaveBeenNthCalledWith(3, '界面密度已保存', PREFERENCE_SUCCESS_TOAST_OPTIONS);

    const slider = screen.getByRole('slider', { name: '正文字号' });
    slider.focus();
    await user.keyboard('{ArrowRight}');
    expect(appearanceActions.setAppearancePreferences).toHaveBeenLastCalledWith({
      ...DEFAULT_APPEARANCE,
      accent: 'rose',
      highContrast: true,
      bodyFontSizePx: 18,
      density: 'relaxed',
    });
    expect(slider).toHaveAttribute('aria-valuenow', '18');
    expect(toastActions.success).toHaveBeenNthCalledWith(4, '正文字号已保存', PREFERENCE_SUCCESS_TOAST_OPTIONS);
    expect(screen.queryByText('外观偏好已保存')).not.toBeInTheDocument();
  });

  test('uses radio arrow-key navigation for accent and density choices', async () => {
    const user = userEvent.setup();
    render(<AppearanceSection />);
    await waitFor(() => expect(appearanceActions.getAppearancePreferences).toHaveBeenCalledTimes(1));

    const terracotta = screen.getByRole('radio', { name: '陶土' });
    terracotta.focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: '冷蓝' })).toHaveFocus();
    expect(appearanceActions.setAppearancePreferences).toHaveBeenLastCalledWith({
      ...DEFAULT_APPEARANCE,
      accent: 'cool-blue',
    });

    const defaultDensity = screen.getByRole('radio', { name: '默认' });
    defaultDensity.focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: '宽松' })).toHaveFocus();
    expect(appearanceActions.setAppearancePreferences).toHaveBeenLastCalledWith({
      ...DEFAULT_APPEARANCE,
      accent: 'cool-blue',
      density: 'relaxed',
    });
  });

  test('keeps the last confirmed appearance and retries the exact failed update', async () => {
    const user = userEvent.setup();
    appearanceActions.setAppearancePreferences
      .mockImplementationOnce(() => {
        throw new Error('localStorage write denied');
      })
      .mockImplementationOnce((next) => next);
    render(<AppearanceSection />);
    await waitFor(() => expect(appearanceActions.getAppearancePreferences).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole('radio', { name: '玫红' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('强调色保存失败');
    expect(screen.getByRole('alert')).toHaveTextContent('localStorage write denied');
    expect(screen.getByRole('radio', { name: '陶土' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: '玫红' })).toHaveAttribute('aria-checked', 'false');
    expect(toastActions.success).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: '重试保存强调色' }));

    expect(appearanceActions.setAppearancePreferences).toHaveBeenNthCalledWith(1, {
      ...DEFAULT_APPEARANCE,
      accent: 'rose',
    });
    expect(appearanceActions.setAppearancePreferences).toHaveBeenNthCalledWith(2, {
      ...DEFAULT_APPEARANCE,
      accent: 'rose',
    });
    expect(screen.getByRole('radio', { name: '玫红' })).toHaveAttribute('aria-checked', 'true');
    expect(toastActions.success).toHaveBeenCalledTimes(1);
    expect(toastActions.success).toHaveBeenCalledWith('强调色已保存', PREFERENCE_SUCCESS_TOAST_OPTIONS);
    expect(screen.queryByText('外观偏好已保存')).not.toBeInTheDocument();
  });

  test('offers an explicit default restore when the saved appearance cannot be read', async () => {
    const user = userEvent.setup();
    appearanceActions.getAppearancePreferences.mockImplementation(() => {
      throw new Error('invalid saved appearance');
    });
    render(<AppearanceSection />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('外观偏好读取失败');
    expect(alert).toHaveTextContent('invalid saved appearance');
    expect(screen.getByRole('slider', { name: '正文字号' })).toHaveAttribute('aria-disabled', 'true');
    const unavailablePreview = screen.getByRole('region', { name: '实时预览' });
    expect(unavailablePreview).toHaveTextContent('预览暂不可用');
    expect(unavailablePreview).not.toHaveTextContent('17px 正文');

    await user.click(screen.getByRole('button', { name: '恢复默认外观' }));

    expect(appearanceActions.setAppearancePreferences).toHaveBeenCalledWith(DEFAULT_APPEARANCE);
    expect(screen.getByRole('slider', { name: '正文字号' })).toHaveAttribute('aria-disabled', 'false');
    expect(screen.getByRole('radio', { name: '陶土' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('region', { name: '实时预览' })).not.toHaveTextContent('预览暂不可用');
    expect(toastActions.success).toHaveBeenCalledWith('默认外观已保存', PREFERENCE_SUCCESS_TOAST_OPTIONS);
    expect(screen.queryByText('外观偏好已保存')).not.toBeInTheDocument();
  });
});

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}
