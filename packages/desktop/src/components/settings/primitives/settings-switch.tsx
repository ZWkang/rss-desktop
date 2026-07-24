import type { ReactElement } from 'react';

import { cn } from '@/utils/tailwind';

export type SettingsSwitchProps = {
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel?: string;
  className?: string;
};

export default function SettingsSwitch({ checked, onChange, ariaLabel, className }: SettingsSwitchProps): ReactElement {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative h-5 w-9 shrink-0 rounded-full border transition-colors',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
        checked ? 'border-primary bg-primary' : 'border-border bg-muted',
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          'absolute top-0.5 left-0.5 size-4 rounded-full bg-background shadow-sm transition-transform',
          checked ? 'translate-x-4 bg-primary-foreground' : 'translate-x-0',
        )}
      />
    </button>
  );
}
