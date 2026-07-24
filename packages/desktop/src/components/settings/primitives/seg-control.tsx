import type { ReactElement } from 'react';

import { cn } from '@/utils/tailwind';

export type SegOption<T extends string> = {
  value: T;
  label: string;
};

export type SegControlProps<T extends string> = {
  value: T;
  onChange: (next: T) => void;
  options: readonly SegOption<T>[];
  ariaLabel?: string;
  className?: string;
};

export default function SegControl<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
  className,
}: SegControlProps<T>): ReactElement {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className={cn('inline-flex rounded-md border border-border bg-secondary p-0.5', className)}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={active}
            onClick={() => {
              if (!active) onChange(opt.value);
            }}
            className={cn(
              'rounded-[calc(var(--radius)-4px)] px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
              active ? 'bg-background text-foreground shadow-sm ring-1 ring-border/60' : 'hover:text-foreground',
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
