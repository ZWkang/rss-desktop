import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';

import { SelectionActionBar, type SelectionActionBarProps } from '@/components/selection-action-bar';

function renderBar(overrides: Partial<SelectionActionBarProps> = {}): SelectionActionBarProps {
  const props: SelectionActionBarProps = {
    count: 3,
    allRead: false,
    allStarred: false,
    allSaved: false,
    allArchived: false,
    isBatchCommandPending: false,
    onBatchCommand: vi.fn(),
    onExitSelection: vi.fn(),
    ...overrides,
  };
  render(<SelectionActionBar {...props} />);
  return props;
}

describe('SelectionActionBar', () => {
  test('returns null when nothing is selected', () => {
    const { container } = render(
      <SelectionActionBar
        allArchived={false}
        allRead={false}
        allSaved={false}
        allStarred={false}
        count={0}
        isBatchCommandPending={false}
        onBatchCommand={vi.fn()}
        onExitSelection={vi.fn()}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  test('renders the count badge and four positive-verb buttons by default', () => {
    renderBar();
    expect(screen.getByTestId('selection-action-bar-count')).toHaveTextContent('已选 3 篇');
    expect(screen.getByRole('button', { name: '标记已读' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '收藏' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '稍后读' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '归档' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '清空选择' })).toBeInTheDocument();
  });

  test('inverts labels when the whole selection already shares a state', () => {
    renderBar({ allRead: true, allStarred: true, allSaved: true, allArchived: true });
    expect(screen.getByRole('button', { name: '标记未读' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '取消收藏' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '移出稍后读' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '取消归档' })).toBeInTheDocument();
  });

  test('invokes onBatchCommand with the reactive command for the pressed verb', async () => {
    const user = userEvent.setup();
    const props = renderBar({ allStarred: true });
    await user.click(screen.getByRole('button', { name: '取消收藏' }));
    expect(props.onBatchCommand).toHaveBeenCalledTimes(1);
    expect(props.onBatchCommand).toHaveBeenCalledWith('unstar');
  });

  test.each([
    ['标记未读', 'mark-unread'],
    ['取消收藏', 'unstar'],
    ['移出稍后读', 'remove-from-later'],
    ['取消归档', 'unarchive'],
  ] as const)('dispatches the exact %s overflow command', async (label, command) => {
    const user = userEvent.setup();
    const props = renderBar();

    await user.click(screen.getByRole('button', { name: '更多批量操作' }));
    await user.click(await screen.findByRole('menuitem', { name: label }));

    expect(props.onBatchCommand).toHaveBeenCalledTimes(1);
    expect(props.onBatchCommand).toHaveBeenCalledWith(command);
  });

  test('invokes onExitSelection when the close button is pressed', async () => {
    const user = userEvent.setup();
    const props = renderBar();
    await user.click(screen.getByRole('button', { name: '清空选择' }));
    expect(props.onExitSelection).toHaveBeenCalledTimes(1);
  });

  test('keeps action bar labels on a single line', () => {
    renderBar();
    for (const label of ['标记已读', '收藏', '稍后读', '归档']) {
      const button = screen.getByRole('button', { name: label });
      expect(button.className).toContain('whitespace-nowrap');
    }
  });

  test('disables all buttons and shows a spinner while a batch command is in flight', () => {
    renderBar({ isBatchCommandPending: true });
    for (const label of ['标记已读', '收藏', '稍后读', '归档', '更多批量操作', '清空选择']) {
      expect(screen.getByRole('button', { name: label })).toBeDisabled();
    }
    expect(screen.getByTestId('selection-action-bar').querySelector('[data-slot="spinner"]')).not.toBeNull();
  });
});
