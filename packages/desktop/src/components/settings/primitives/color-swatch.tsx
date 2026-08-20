import { useRef, type ReactElement } from 'react';

import { cn } from '@/utils/tailwind';

import { getRadioTargetIndex } from './radio-keyboard';

export type SwatchOption<T extends string> = {
  value: T;
  label: string;
  color: string;
};

export type ColorSwatchProps<T extends string> = {
  value: T;
  onChange: (next: T) => void;
  options: readonly SwatchOption<T>[];
  ariaLabel?: string;
  className?: string;
};

export default function ColorSwatch<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
  className,
}: ColorSwatchProps<T>): ReactElement {
  const buttonsRef = useRef<Array<HTMLButtonElement | null>>([]);

  return (
    <div role="radiogroup" aria-label={ariaLabel} className={cn('inline-flex items-center gap-2.5', className)}>
      {options.map((opt, index) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            aria-label={opt.label}
            ref={(button) => {
              buttonsRef.current[index] = button;
            }}
            tabIndex={active ? 0 : -1}
            onClick={() => {
              if (!active) onChange(opt.value);
            }}
            onKeyDown={(event) => {
              const targetIndex = getRadioTargetIndex(event.key, index, options.length);
              if (targetIndex === null) return;
              event.preventDefault();
              const target = options[targetIndex];
              if (target !== undefined && target.value !== value) onChange(target.value);
              buttonsRef.current[targetIndex]?.focus();
            }}
            className={cn(
              'relative size-7 rounded-full hover:ring-2 hover:ring-ring/30',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-offset-2 focus-visible:ring-offset-background',
              active &&
                "after:absolute after:inset-0 after:rounded-full after:border-[1.5px] after:border-foreground after:content-['']",
            )}
          >
            <span aria-hidden="true" className="absolute inset-1 rounded-full" style={{ backgroundColor: opt.color }} />
          </button>
        );
      })}
    </div>
  );
}
