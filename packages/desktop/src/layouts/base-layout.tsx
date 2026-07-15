import type { ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import ToggleTheme from '@/components/toggle-theme';
import WindowControls from '@/components/window-controls';

export default function BaseLayout({ children }: { children: ReactNode }): ReactElement {
  const { t } = useTranslation();

  return (
    <main className="flex h-screen flex-col overflow-hidden bg-background text-foreground">
      <header className="drag-region flex h-10 shrink-0 items-center border-border border-b bg-background/95 pl-3">
        <div className="flex items-center gap-2 font-medium text-xs">
          <span className="grid size-5 place-items-center rounded-sm bg-primary font-mono text-[8px] text-primary-foreground">
            AC
          </span>
          {t('appName')}
        </div>
        <div className="no-drag ml-auto flex items-center">
          <ToggleTheme />
          {window.agentCollab.platform === 'darwin' ? null : <WindowControls />}
        </div>
      </header>
      {children}
    </main>
  );
}
