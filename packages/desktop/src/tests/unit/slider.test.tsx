import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

import { Slider } from '@/components/ui/slider';

test('exposes a keyboard-operable controlled single-value slider', async () => {
  const user = userEvent.setup();
  const onValueChange = vi.fn();
  render(<Slider aria-label="正文字号" max={24} min={14} onValueChange={onValueChange} step={1} value={[17]} />);

  const slider = screen.getByRole('slider', { name: '正文字号' });
  expect(slider).toHaveAttribute('aria-valuemin', '14');
  expect(slider).toHaveAttribute('aria-valuemax', '24');
  expect(slider).toHaveAttribute('aria-valuenow', '17');

  slider.focus();
  await user.keyboard('{ArrowRight}');

  expect(onValueChange).toHaveBeenCalledWith([18]);
});
