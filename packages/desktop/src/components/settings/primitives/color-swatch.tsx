import type { ReactElement } from 'react';

import { cn } from '@/utils/tailwind';

export type SwatchOption = {
  value: string;
  label: string;
  color: string;
};

export type ColorSwatchProps = {
  value: string;
  onChange: (next: string) => void;
  options: readonly SwatchOption[];
  ariaLabel?: string;
  className?: string;
};

export default function ColorSwatch({
  value,
  onChange,
  options,
  ariaLabel,
  className,
}: ColorSwatchProps): ReactElement {
  return (
    <div role="radiogroup" aria-label={ariaLabel} className={cn('inline-flex items-center gap-2.5', className)}>
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={opt.label}
            onClick={() => {
              if (!active) onChange(opt.value);
            }}
            className={cn(
              'relative size-5 rounded-full transition-transform',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-offset-2 focus-visible:ring-offset-background',
              active &&
                "after:absolute after:-inset-1 after:rounded-full after:border-[1.5px] after:border-foreground after:content-['']",
            )}
            style={{ backgroundColor: opt.color }}
          />
        );
      })}
    </div>
  );
}
