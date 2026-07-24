import { CheckIcon } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';

import { cn } from '@/utils/tailwind';

export type SettingsRowProps = {
  label: string;
  description?: string;
  control: ReactNode;
  status?: string;
  className?: string;
};

export default function SettingsRow({
  label,
  description,
  control,
  status,
  className,
}: SettingsRowProps): ReactElement {
  return (
    <div
      className={cn(
        'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-8 py-3.5',
        'border-t border-border/40 first:border-t-0',
        className,
      )}
    >
      <div className="min-w-0">
        <div className="text-sm font-medium leading-snug text-foreground">{label}</div>
        {description ? (
          <p className="mt-1 max-w-[52ch] text-xs leading-relaxed text-muted-foreground">{description}</p>
        ) : null}
      </div>
      <div className="flex flex-col items-end gap-1.5">
        {control}
        {status ? (
          <span className="inline-flex items-center gap-1 font-mono text-[10.5px] tracking-wide text-muted-foreground/80">
            <CheckIcon className="size-3 text-signal" aria-hidden />
            {status}
          </span>
        ) : null}
      </div>
    </div>
  );
}
