import type { ReactElement } from 'react';

import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/utils/tailwind';

export type SettingsSwitchProps = {
  checked: boolean;
  onChange: (next: boolean) => void;
  ariaLabel?: string;
  disabled?: boolean;
  loading?: boolean;
  className?: string;
};

export default function SettingsSwitch({
  checked,
  onChange,
  ariaLabel,
  disabled = false,
  loading = false,
  className,
}: SettingsSwitchProps): ReactElement {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-busy={loading}
      aria-label={ariaLabel}
      disabled={disabled || loading}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative h-5 w-9 shrink-0 rounded-full border transition-colors',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
        'disabled:cursor-not-allowed disabled:opacity-50',
        checked ? 'border-primary bg-primary' : 'border-border bg-muted',
        className,
      )}
    >
      {loading ? (
        <Spinner
          aria-hidden="true"
          className={cn(
            'absolute top-1/2 left-1/2 size-3 -translate-x-1/2 -translate-y-1/2 motion-reduce:animate-none',
            checked ? 'text-primary-foreground' : 'text-muted-foreground',
          )}
        />
      ) : (
        <span
          aria-hidden
          className={cn(
            'absolute top-0.5 left-0.5 size-4 rounded-full bg-background shadow-sm transition-transform',
            checked ? 'translate-x-4 bg-primary-foreground' : 'translate-x-0',
          )}
        />
      )}
    </button>
  );
}
