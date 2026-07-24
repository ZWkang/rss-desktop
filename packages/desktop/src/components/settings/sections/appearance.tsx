import { FlaskConicalIcon } from 'lucide-react';
import type { ReactElement } from 'react';
import { useState } from 'react';

import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';

import SettingsCard from '../settings-card';
import SettingsRow from '../settings-row';
import ColorSwatch from '../primitives/color-swatch';
import SegControl from '../primitives/seg-control';
import SettingsSwitch from '../primitives/settings-switch';

type ThemeMode = 'system' | 'light' | 'dark';
type TextSize = 's' | 'm' | 'l' | 'xl';
type Density = 'compact' | 'default' | 'relaxed';

const THEME_OPTIONS = [
  { value: 'system' as const, label: '系统' },
  { value: 'light' as const, label: '浅色' },
  { value: 'dark' as const, label: '深色' },
];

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
  const [theme, setTheme] = useState<ThemeMode>('system');
  const [accent, setAccent] = useState('primary');
  const [highContrast, setHighContrast] = useState(true);
  const [textSize, setTextSize] = useState<TextSize>('m');
  const [density, setDensity] = useState<Density>('default');

  return (
    <>
      <SettingsCard title="主题" hint="跟随系统或手动切换">
        <SettingsRow
          label="外观模式"
          description="决定窗口整体明暗。跟随系统时会随系统深浅变化。"
          control={<SegControl value={theme} onChange={setTheme} options={THEME_OPTIONS} ariaLabel="外观模式" />}
        />
        <SettingsRow
          label="强调色"
          description="用于主按钮、链接与选中态。"
          control={<ColorSwatch value={accent} onChange={setAccent} options={ACCENT_OPTIONS} ariaLabel="强调色" />}
        />
        <SettingsRow
          label="高对比度"
          description="提升文本与边界对比，适合弱光或视力偏好。"
          control={<SettingsSwitch checked={highContrast} onChange={setHighContrast} ariaLabel="高对比度" />}
          status="已保存 12:04"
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
              <FlaskConicalIcon />
            </EmptyMedia>
            <EmptyTitle>暂无可用实验项</EmptyTitle>
            <EmptyDescription>新特性会在此处出现，你可以随时启用或关闭；关闭后不会保留残留状态。</EmptyDescription>
          </EmptyHeader>
        </Empty>
      </SettingsCard>
    </>
  );
}
