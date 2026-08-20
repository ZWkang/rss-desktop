import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

import SettingsSwitch from '@/components/settings/primitives/settings-switch';

test('uses the native disabled contract for pointer and keyboard interaction', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  const { rerender } = render(
    <SettingsSwitch ariaLabel="运行时防止系统休眠" checked={false} disabled onChange={onChange} />,
  );
  const control = screen.getByRole('switch', { name: '运行时防止系统休眠' });

  expect(control).toBeDisabled();
  await user.click(control);
  control.focus();
  await user.keyboard(' ');
  expect(onChange).not.toHaveBeenCalled();

  rerender(<SettingsSwitch ariaLabel="运行时防止系统休眠" checked={false} onChange={onChange} />);
  await user.click(control);
  expect(onChange).toHaveBeenCalledWith(true);
});

test('renders loading inside the confirmed track and hides the thumb', async () => {
  const user = userEvent.setup();
  const onChange = vi.fn();
  render(<SettingsSwitch ariaLabel="运行时防止系统休眠" checked loading onChange={onChange} />);
  const control = screen.getByRole('switch', { name: '运行时防止系统休眠' });

  expect(control).toBeDisabled();
  expect(control).toHaveAttribute('aria-busy', 'true');
  expect(control).toHaveAttribute('aria-checked', 'true');
  const spinner = control.querySelector('[data-slot="spinner"]');
  expect(spinner).not.toBeNull();
  expect(spinner).toHaveAttribute('aria-hidden', 'true');
  expect(spinner).toHaveClass('animate-spin', 'motion-reduce:animate-none');
  expect(control.querySelector('span')).toBeNull();

  await user.click(control);
  expect(onChange).not.toHaveBeenCalled();
});
