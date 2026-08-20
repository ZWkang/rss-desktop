import type { ReactElement, ReactNode } from 'react';

import { cn } from '@/utils/tailwind';

export type SettingsCardProps = {
  title: string;
  hint?: string;
  children: ReactNode;
  className?: string;
};

export default function SettingsCard({ title, hint, children, className }: SettingsCardProps): ReactElement {
  return (
    <article className={cn('rounded-lg border border-border bg-background px-6 pt-5 pb-4 shadow-xs', className)}>
      <header className="flex items-baseline justify-between gap-4">
        <h2 className="text-balance text-base font-semibold tracking-tight text-foreground">{title}</h2>
        {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
      </header>
      <div className="mt-1 flex flex-col">{children}</div>
    </article>
  );
}
