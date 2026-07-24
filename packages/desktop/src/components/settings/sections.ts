import type { LucideIcon } from 'lucide-react';
import {
  BellIcon,
  BookOpenIcon,
  CloudIcon,
  FlaskConicalIcon,
  InfoIcon,
  KeyboardIcon,
  PaletteIcon,
  SettingsIcon,
  ShieldCheckIcon,
} from 'lucide-react';

export type SectionId =
  'general' | 'appearance' | 'reading' | 'sync' | 'notifications' | 'privacy' | 'shortcuts' | 'advanced' | 'about';

export type SectionMeta = {
  id: SectionId;
  label: string;
  icon: LucideIcon;
  title: string;
  description: string;
  breadcrumb: string;
};

export type SectionGroup = {
  id: string;
  label: string;
  items: SectionId[];
};

export const SECTION_META: Record<SectionId, SectionMeta> = {
  general: {
    id: 'general',
    label: '通用',
    icon: SettingsIcon,
    title: '通用',
    description: '基础偏好、语言、启动行为。',
    breadcrumb: '工作区 / 通用',
  },
  appearance: {
    id: 'appearance',
    label: '外观',
    icon: PaletteIcon,
    title: '外观',
    description: '主题、强调色、界面字号与密度。所有修改会自动保存，切换分区不会丢失改动。',
    breadcrumb: '工作区 / 外观',
  },
  reading: {
    id: 'reading',
    label: '阅读',
    icon: BookOpenIcon,
    title: '阅读',
    description: '阅读器排版、翻页与已读规则。',
    breadcrumb: '工作区 / 阅读',
  },
  sync: {
    id: 'sync',
    label: '同步与账户',
    icon: CloudIcon,
    title: '同步与账户',
    description: '账号、云同步与备份。',
    breadcrumb: '数据 / 同步与账户',
  },
  notifications: {
    id: 'notifications',
    label: '通知',
    icon: BellIcon,
    title: '通知',
    description: '来源更新、下载完成、错误提醒。',
    breadcrumb: '数据 / 通知',
  },
  privacy: {
    id: 'privacy',
    label: '隐私与安全',
    icon: ShieldCheckIcon,
    title: '隐私与安全',
    description: '数据存储、崩溃日志、清理。',
    breadcrumb: '数据 / 隐私与安全',
  },
  shortcuts: {
    id: 'shortcuts',
    label: '快捷键',
    icon: KeyboardIcon,
    title: '快捷键',
    description: '键盘映射与自定义。',
    breadcrumb: '系统 / 快捷键',
  },
  advanced: {
    id: 'advanced',
    label: '高级',
    icon: FlaskConicalIcon,
    title: '高级',
    description: '实验特性与开发者选项。',
    breadcrumb: '系统 / 高级',
  },
  about: {
    id: 'about',
    label: '关于',
    icon: InfoIcon,
    title: '关于',
    description: '版本、许可、致谢。',
    breadcrumb: '系统 / 关于',
  },
};

export const SECTION_GROUPS: readonly SectionGroup[] = [
  { id: 'workspace', label: '工作区', items: ['general', 'appearance', 'reading'] },
  { id: 'data', label: '数据', items: ['sync', 'notifications', 'privacy'] },
  { id: 'system', label: '系统', items: ['shortcuts', 'advanced', 'about'] },
];
