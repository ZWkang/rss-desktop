import { AlertCircleIcon, FlaskConicalIcon } from 'lucide-react';
import type { ReactElement } from 'react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { getCurrentTheme, setTheme } from '@/actions/theme';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import type { ThemeMode } from '@/types/theme-mode';

import SettingsCard from '../settings-card';
import SettingsRow from '../settings-row';
import ColorSwatch from '../primitives/color-swatch';
import SegControl from '../primitives/seg-control';
import SettingsSwitch from '../primitives/settings-switch';

type TextSize = 's' | 'm' | 'l' | 'xl';
type Density = 'compact' | 'default' | 'relaxed';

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

const TEXT_SIZE_OPTIONS = [
  { value: 's' as const, label: 'S' },
  { value: 'm' as const, label: 'M' },
  { value: 'l' as const, label: 'L' },
  { value: 'xl' as const, label: 'XL' },
];

const DENSITY_OPTIONS = [
  { value: 'compact' as const, label: '紧凑' },
  { value: 'default' as const, label: '默认' },
  { value: 'relaxed' as const, label: '宽松' },
];

const ACCENT_OPTIONS = [
  { value: 'primary', label: '陶土', color: 'var(--primary)' },
  { value: 'cold', label: '冷蓝', color: '#3a5a80' },
  { value: 'teal', label: '青绿', color: '#5db8a6' },
  { value: 'amber', label: '琥珀', color: '#e8a55a' },
  { value: 'rose', label: '玫红', color: 'var(--destructive)' },
];

export default function AppearanceSection(): ReactElement {
  const [theme, setSelectedTheme] = useState<ThemeMode>('system');
  const [themeOperation, setThemeOperation] = useState<'reading' | 'saving' | null>('reading');
  const [themeSaved, setThemeSaved] = useState(false);
  const [themeFailure, setThemeFailure] = useState<{
    title: string;
    message: string;
    recovery: string;
    retryTheme: ThemeMode;
  } | null>(null);
  const themeRequestIdRef = useRef(0);
  const [accent, setAccent] = useState('primary');
  const [highContrast, setHighContrast] = useState(true);
  const [textSize, setTextSize] = useState<TextSize>('m');
  const [density, setDensity] = useState<Density>('default');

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

  const changeTheme = async (nextTheme: ThemeMode): Promise<void> => {
    const requestId = ++themeRequestIdRef.current;
    setThemeOperation('saving');
    setThemeSaved(false);
    setThemeFailure(null);

    try {
      await setTheme(nextTheme);
      if (themeRequestIdRef.current !== requestId) return;
      setSelectedTheme(nextTheme);
      setThemeSaved(true);
      toast.success(`已切换为${THEME_LABELS[nextTheme]}主题`);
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

  return (
    <>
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
          status={themeSaved ? '主题偏好已保存' : undefined}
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
          control={<ColorSwatch value={accent} onChange={setAccent} options={ACCENT_OPTIONS} ariaLabel="强调色" />}
        />
        <SettingsRow
          label="高对比度"
          description="提升文本与边界对比，适合弱光或视力偏好。"
          control={<SettingsSwitch checked={highContrast} onChange={setHighContrast} ariaLabel="高对比度" />}
        />
      </SettingsCard>

      <SettingsCard title="排版" hint="影响所有阅读视图">
        <SettingsRow
          label="正文字号"
          description="阅读页与信息卡内文的基准字号。"
          control={
            <SegControl value={textSize} onChange={setTextSize} options={TEXT_SIZE_OPTIONS} ariaLabel="正文字号" />
          }
        />
        <SettingsRow
          label="界面密度"
          description="列表行高与卡片留白。紧凑模式适合大信息量。"
          control={<SegControl value={density} onChange={setDensity} options={DENSITY_OPTIONS} ariaLabel="界面密度" />}
        />
      </SettingsCard>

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
    </>
  );
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
