import { AlertCircleIcon, FlaskConicalIcon } from 'lucide-react';
import type { ReactElement } from 'react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import {
  DEFAULT_APPEARANCE_PREFERENCES,
  getAppearancePreferences,
  setAppearancePreferences,
  type AccentPreference,
  type AppearancePreferences,
} from '@/actions/appearance';
import { getCurrentTheme, setTheme } from '@/actions/theme';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Slider } from '@/components/ui/slider';
import type { ThemeMode } from '@/types/theme-mode';

import ColorSwatch from '../primitives/color-swatch';
import SegControl from '../primitives/seg-control';
import SettingsSwitch from '../primitives/settings-switch';
import SettingsCard from '../settings-card';
import SettingsRow from '../settings-row';

const THEME_OPTIONS = [
  { value: 'system' as const, label: '系统' },
  { value: 'light' as const, label: '浅色' },
  { value: 'dark' as const, label: '深色' },
];

const THEME_LABELS: Record<ThemeMode, string> = {
  system: '系统',
  light: '浅色',
  dark: '深色',
};

const PREFERENCE_SUCCESS_TOAST_ID = 'desktop-preference-success';

const DENSITY_OPTIONS = [
  { value: 'compact' as const, label: '紧凑' },
  { value: 'default' as const, label: '默认' },
  { value: 'relaxed' as const, label: '宽松' },
];

const ACCENT_OPTIONS = [
  { value: 'terracotta' as const, label: '陶土', color: 'var(--accent-option-terracotta)' },
  { value: 'cool-blue' as const, label: '冷蓝', color: 'var(--accent-option-cool-blue)' },
  { value: 'teal' as const, label: '青绿', color: 'var(--accent-option-teal)' },
  { value: 'amber' as const, label: '琥珀', color: 'var(--accent-option-amber)' },
  { value: 'rose' as const, label: '玫红', color: 'var(--accent-option-rose)' },
];

type AppearanceFailure = {
  title: string;
  message: string;
  recovery: string;
  retry: { next: AppearancePreferences; label: string } | null;
};

export default function AppearanceSection(): ReactElement {
  const [theme, setSelectedTheme] = useState<ThemeMode>('system');
  const [themeOperation, setThemeOperation] = useState<'reading' | 'saving' | null>('reading');
  const [themeFailure, setThemeFailure] = useState<{
    title: string;
    message: string;
    recovery: string;
    retryTheme: ThemeMode;
  } | null>(null);
  const themeRequestIdRef = useRef(0);
  const [preferences, setPreferences] = useState<AppearancePreferences>(DEFAULT_APPEARANCE_PREFERENCES);
  const [appearanceReadState, setAppearanceReadState] = useState<'reading' | 'ready' | 'failed'>('reading');
  const [appearanceFailure, setAppearanceFailure] = useState<AppearanceFailure | null>(null);

  useEffect(() => {
    const requestId = ++themeRequestIdRef.current;

    void getCurrentTheme()
      .then(({ local }) => {
        if (themeRequestIdRef.current !== requestId) return;
        setSelectedTheme(local ?? 'system');
        setThemeOperation(null);
      })
      .catch((error: unknown) => {
        if (themeRequestIdRef.current !== requestId) return;
        const message = formatError(error);
        setThemeFailure({
          title: '主题偏好读取失败',
          message,
          recovery: '请检查存储权限后重试；若偏好值无效，可使用系统模式覆盖。',
          retryTheme: 'system',
        });
        setThemeOperation(null);
        toast.error('主题偏好读取失败', { description: message });
      });

    return () => {
      themeRequestIdRef.current += 1;
    };
  }, []);

  useEffect(() => {
    try {
      setPreferences(getAppearancePreferences());
      setAppearanceReadState('ready');
    } catch (error: unknown) {
      const message = formatError(error);
      setAppearanceFailure({
        title: '外观偏好读取失败',
        message,
        recovery: '已保存值未被应用。确认后可用默认外观覆盖该值。',
        retry: null,
      });
      setAppearanceReadState('failed');
      toast.error('外观偏好读取失败', { description: message });
    }
  }, []);

  const changeTheme = async (nextTheme: ThemeMode): Promise<void> => {
    const requestId = ++themeRequestIdRef.current;
    setThemeOperation('saving');
    setThemeFailure(null);

    try {
      await setTheme(nextTheme);
      if (themeRequestIdRef.current !== requestId) return;
      setSelectedTheme(nextTheme);
      toast.success(`已切换为${THEME_LABELS[nextTheme]}主题`, { id: PREFERENCE_SUCCESS_TOAST_ID });
    } catch (error: unknown) {
      if (themeRequestIdRef.current !== requestId) return;
      const message = formatError(error);
      setThemeFailure({
        title: '主题切换失败',
        message,
        recovery: `请重试切换为${THEME_LABELS[nextTheme]}主题。`,
        retryTheme: nextTheme,
      });
      toast.error('主题切换失败', { description: message });
    } finally {
      if (themeRequestIdRef.current === requestId) setThemeOperation(null);
    }
  };

  const changeAppearance = (next: AppearancePreferences, label: string): void => {
    setAppearanceFailure(null);
    try {
      const confirmed = setAppearancePreferences(next);
      setPreferences(confirmed);
      setAppearanceReadState('ready');
      toast.success(`${label}已保存`, { id: PREFERENCE_SUCCESS_TOAST_ID });
    } catch (error: unknown) {
      const message = formatError(error);
      setAppearanceFailure({
        title: `${label}保存失败`,
        message,
        recovery: `已保留上一个外观，可重试保存${label}。`,
        retry: { next, label },
      });
      toast.error(`${label}保存失败`, { description: message });
    }
  };

  const appearanceControlsDisabled = appearanceReadState !== 'ready';

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(280px,0.72fr)]">
      <div className="flex min-w-0 flex-col gap-6">
        <SettingsCard title="主题" hint="跟随系统或手动切换">
          <SettingsRow
            label="外观模式"
            description="决定窗口整体明暗。跟随系统时会随系统深浅变化。"
            control={
              <div className="flex flex-col items-end gap-1.5">
                <fieldset
                  aria-busy={themeOperation !== null}
                  className="m-0 min-w-0 border-0 p-0 disabled:opacity-60"
                  disabled={themeOperation !== null}
                >
                  <legend className="sr-only">外观模式</legend>
                  <SegControl
                    value={theme}
                    onChange={(nextTheme) => {
                      void changeTheme(nextTheme);
                    }}
                    options={THEME_OPTIONS}
                    ariaLabel="外观模式"
                  />
                </fieldset>
                <span
                  aria-atomic="true"
                  aria-live="polite"
                  className={themeOperation === null ? 'sr-only' : 'text-[10.5px] text-muted-foreground'}
                  role="status"
                >
                  {themeOperation === 'reading'
                    ? '正在读取主题偏好…'
                    : themeOperation === 'saving'
                      ? '正在保存主题偏好…'
                      : ''}
                </span>
              </div>
            }
          />
          {themeFailure === null ? null : (
            <Alert className="mt-2" variant="destructive">
              <AlertCircleIcon aria-hidden="true" />
              <AlertTitle>{themeFailure.title}</AlertTitle>
              <AlertDescription className="break-words">
                <p>{themeFailure.message}</p>
                <p className="mt-1">{themeFailure.recovery}</p>
                <Button
                  className="mt-2"
                  onClick={() => {
                    void changeTheme(themeFailure.retryTheme);
                  }}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  {themeFailure.retryTheme === 'system'
                    ? '使用系统模式重试'
                    : `重试切换为${THEME_LABELS[themeFailure.retryTheme]}主题`}
                </Button>
              </AlertDescription>
            </Alert>
          )}
          <SettingsRow
            label="强调色"
            description="用于主按钮、链接与选中态。"
            control={
              <fieldset className="m-0 border-0 p-0 disabled:opacity-60" disabled={appearanceControlsDisabled}>
                <legend className="sr-only">强调色</legend>
                <ColorSwatch
                  value={preferences.accent}
                  onChange={(accent: AccentPreference) => {
                    changeAppearance({ ...preferences, accent }, '强调色');
                  }}
                  options={ACCENT_OPTIONS}
                  ariaLabel="强调色"
                />
              </fieldset>
            }
          />
          <SettingsRow
            label="高对比度"
            description="提升文本与边界对比，适合弱光或视力偏好。"
            control={
              <fieldset className="m-0 border-0 p-0 disabled:opacity-60" disabled={appearanceControlsDisabled}>
                <legend className="sr-only">高对比度</legend>
                <SettingsSwitch
                  checked={preferences.highContrast}
                  onChange={(highContrast) => {
                    changeAppearance({ ...preferences, highContrast }, '高对比度');
                  }}
                  ariaLabel="高对比度"
                />
              </fieldset>
            }
          />
        </SettingsCard>

        <SettingsCard title="排版" hint="影响所有阅读视图">
          <SettingsRow
            label="正文字号"
            description="只调整文章阅读正文的基准字号。"
            control={
              <div className="w-56 min-w-0">
                <div className="mb-2 flex items-baseline justify-between gap-3">
                  <span className="font-mono text-[11px] text-muted-foreground">14px</span>
                  <span className="font-mono text-sm font-semibold tabular-nums text-foreground">
                    {preferences.bodyFontSizePx}px
                  </span>
                  <span className="font-mono text-[11px] text-muted-foreground">24px</span>
                </div>
                <Slider
                  aria-label="正文字号"
                  disabled={appearanceControlsDisabled}
                  max={24}
                  min={14}
                  onValueChange={([bodyFontSizePx]) => {
                    if (bodyFontSizePx === undefined || bodyFontSizePx === preferences.bodyFontSizePx) return;
                    changeAppearance({ ...preferences, bodyFontSizePx }, '正文字号');
                  }}
                  step={1}
                  value={[preferences.bodyFontSizePx]}
                />
              </div>
            }
          />
          <SettingsRow
            label="界面密度"
            description="只调整阅读工作台的列表行高与内容卡片留白。"
            control={
              <fieldset className="m-0 border-0 p-0 disabled:opacity-60" disabled={appearanceControlsDisabled}>
                <legend className="sr-only">界面密度</legend>
                <SegControl
                  value={preferences.density}
                  onChange={(density) => {
                    changeAppearance({ ...preferences, density }, '界面密度');
                  }}
                  options={DENSITY_OPTIONS}
                  ariaLabel="界面密度"
                  selectionRole="radio"
                />
              </fieldset>
            }
          />
        </SettingsCard>

        {appearanceFailure === null ? null : (
          <Alert variant="destructive">
            <AlertCircleIcon aria-hidden="true" />
            <AlertTitle>{appearanceFailure.title}</AlertTitle>
            <AlertDescription className="break-words">
              <p>{appearanceFailure.message}</p>
              <p className="mt-1">{appearanceFailure.recovery}</p>
              <Button
                className="mt-2"
                onClick={() => {
                  if (appearanceFailure.retry === null) {
                    changeAppearance(DEFAULT_APPEARANCE_PREFERENCES, '默认外观');
                  } else {
                    changeAppearance(appearanceFailure.retry.next, appearanceFailure.retry.label);
                  }
                }}
                size="sm"
                type="button"
                variant="outline"
              >
                {appearanceFailure.retry === null ? '恢复默认外观' : `重试保存${appearanceFailure.retry.label}`}
              </Button>
            </AlertDescription>
          </Alert>
        )}

        <span aria-atomic="true" aria-live="polite" className="sr-only">
          {appearanceReadState === 'reading' ? '正在读取外观偏好…' : ''}
        </span>

        <SettingsCard title="实验性外观" hint="功能可能在后续版本中调整或移除">
          <Empty className="mt-2 border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <FlaskConicalIcon aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>暂无可用实验项</EmptyTitle>
              <EmptyDescription>新特性会在此处出现，你可以随时启用或关闭；关闭后不会保留残留状态。</EmptyDescription>
            </EmptyHeader>
          </Empty>
        </SettingsCard>
      </div>

      <AppearancePreview preferences={preferences} readState={appearanceReadState} />
    </div>
  );
}

function AppearancePreview({
  preferences,
  readState,
}: {
  preferences: AppearancePreferences;
  readState: 'reading' | 'ready' | 'failed';
}): ReactElement {
  return (
    <aside aria-label="实时预览" className="min-w-0 lg:sticky lg:top-8" role="region">
      <SettingsCard title="实时预览" hint="与阅读工作台同步">
        {readState === 'ready' ? (
          <div className="mt-4 overflow-hidden rounded-md border border-border bg-card text-card-foreground">
            <div className="border-b border-border p-4">
              <div className="font-mono text-[10px] tracking-[0.12em] text-primary uppercase">阅读样张</div>
              <h3 className="mt-2 text-balance font-serif text-xl font-semibold leading-tight">让每次阅读都刚刚好</h3>
              <p className="appearance-preview-body mt-3 font-serif leading-[1.82] text-foreground">
                正文保持舒适节奏，<span className="text-primary underline underline-offset-2">强调链接</span>
                清晰可辨。当前为 {preferences.bodyFontSizePx}px 正文。
              </p>
              <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
                次级信息、卡片边界与背景层次会随对比度偏好同步变化。
              </p>
            </div>
            <ul aria-label="列表密度示例" className="m-0 list-none p-0">
              <li className="appearance-preview-list-row border-b border-border">
                <span className="block text-sm font-medium text-foreground">今日更新</span>
                <span className="mt-1 block text-xs text-muted-foreground">来源与摘要保持相同留白变量</span>
              </li>
              <li className="appearance-preview-list-row">
                <span className="block text-sm font-medium text-foreground">稍后阅读</span>
                <span className="mt-1 block text-xs text-muted-foreground">紧凑、默认或宽松</span>
              </li>
            </ul>
          </div>
        ) : (
          <div className="mt-4 rounded-md border border-dashed border-border p-5 text-sm text-muted-foreground">
            <p className="font-medium text-foreground">{readState === 'failed' ? '预览暂不可用' : '正在准备预览…'}</p>
            <p className="mt-2 leading-relaxed">
              {readState === 'failed' ? '恢复并确认外观偏好后才会显示真实效果。' : '正在读取已确认的外观偏好。'}
            </p>
          </div>
        )}
      </SettingsCard>
    </aside>
  );
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
