import type { ReactElement } from 'react';
import { useState } from 'react';

import { cn } from '@/utils/tailwind';

import AppearanceSection from './sections/appearance';
import ComingSoonSection from './sections/coming-soon';
import ReadingSettingsSection from './sections/reading';
import { SECTION_META, type SectionId } from './sections';
import SettingsContent from './settings-content';
import SettingsSidebar from './settings-sidebar';

const ALL_IDS: SectionId[] = [
  'general',
  'appearance',
  'reading',
  'sync',
  'notifications',
  'privacy',
  'shortcuts',
  'advanced',
  'about',
];

export default function SettingsShell(): ReactElement {
  const [activeId, setActiveId] = useState<SectionId>('appearance');
  const meta = SECTION_META[activeId];

  return (
    <div className="flex h-full w-full flex-col bg-background text-foreground">
      <div
        aria-hidden
        className="drag-region h-9 shrink-0 border-b border-border/40 bg-background"
        data-testid="settings-titlebar"
      />
      <div className="flex min-h-0 flex-1">
        <SettingsSidebar activeId={activeId} onSelect={setActiveId} />
        <SettingsContent meta={meta} savedAt={activeId === 'appearance' ? '12:04' : undefined}>
          {ALL_IDS.map((id) => (
            <div
              key={id}
              className={cn('flex flex-col gap-6', id === activeId ? undefined : 'hidden')}
              aria-hidden={id === activeId ? undefined : true}
            >
              {id === 'appearance' ? (
                <AppearanceSection />
              ) : id === 'reading' ? (
                <ReadingSettingsSection />
              ) : (
                <ComingSoonSection label={SECTION_META[id].label} />
              )}
            </div>
          ))}
        </SettingsContent>
      </div>
    </div>
  );
}
