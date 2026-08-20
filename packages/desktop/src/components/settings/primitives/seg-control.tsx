import { useRef, type ReactElement } from 'react';

import { cn } from '@/utils/tailwind';

import { getRadioTargetIndex } from './radio-keyboard';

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
  selectionRole?: 'pressed' | 'radio';
};

export default function SegControl<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
  className,
  selectionRole = 'pressed',
}: SegControlProps<T>): ReactElement {
  const buttonsRef = useRef<Array<HTMLButtonElement | null>>([]);

  return (
    <div
      role={selectionRole === 'radio' ? 'radiogroup' : 'group'}
      aria-label={ariaLabel}
      className={cn('inline-flex rounded-md border border-border bg-secondary p-0.5', className)}
    >
      {options.map((opt, index) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            aria-checked={selectionRole === 'radio' ? active : undefined}
            aria-pressed={selectionRole === 'pressed' ? active : undefined}
            ref={(button) => {
              buttonsRef.current[index] = button;
            }}
            role={selectionRole === 'radio' ? 'radio' : undefined}
            tabIndex={selectionRole === 'radio' ? (active ? 0 : -1) : undefined}
            onClick={() => {
              if (!active) onChange(opt.value);
            }}
            onKeyDown={(event) => {
              if (selectionRole !== 'radio') return;
              const targetIndex = getRadioTargetIndex(event.key, index, options.length);
              if (targetIndex === null) return;
              event.preventDefault();
              const target = options[targetIndex];
              if (target !== undefined && target.value !== value) onChange(target.value);
              buttonsRef.current[targetIndex]?.focus();
            }}
            className={cn(
              'rounded-[calc(var(--radius)-4px)] px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
              active
                ? 'bg-background text-foreground shadow-sm ring-1 ring-border/60'
                : 'hover:bg-background/70 hover:text-foreground',
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
