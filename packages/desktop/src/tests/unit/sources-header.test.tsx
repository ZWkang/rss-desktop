import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';

import { SourcesHeader, type SourcesHeaderProps } from '@/components/sources-header';

function renderHeader(overrides: Partial<SourcesHeaderProps> = {}): SourcesHeaderProps {
  const props: SourcesHeaderProps = {
    title: '全部来源',
    onAddFeed: vi.fn(),
    onSelectOpml: vi.fn(),
    onExportOpml: vi.fn(),
    onSelectReadingData: vi.fn(),
    onExportReadingData: vi.fn(),
    isSelectingOpml: false,
    isExportingOpml: false,
    isSelectingReadingData: false,
    isExportingReadingData: false,
    ...overrides,
  };
  render(<SourcesHeader {...props} />);
  return props;
}

describe('SourcesHeader', () => {
  test('renders the title with the add CTA and the overflow trigger, and hides individual import/export buttons', () => {
    renderHeader();
    expect(screen.getByRole('heading', { name: '全部来源' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '添加订阅' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '数据菜单' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '导入 OPML' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '导出 OPML' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '恢复阅读数据' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '导出阅读数据' })).not.toBeInTheDocument();
  });

  test('opens the data menu with two labelled groups and the four expected menu items', async () => {
    const user = userEvent.setup();
    renderHeader();

    await user.click(screen.getByRole('button', { name: '数据菜单' }));

    const opml = screen.getByRole('menuitem', { name: '导入 OPML' });
    const exportOpml = screen.getByRole('menuitem', { name: '导出 OPML' });
    const restore = screen.getByRole('menuitem', { name: '恢复阅读数据' });
    const exportReading = screen.getByRole('menuitem', { name: '导出阅读数据' });
    expect(opml).toBeInTheDocument();
    expect(exportOpml).toBeInTheDocument();
    expect(restore).toBeInTheDocument();
    expect(exportReading).toBeInTheDocument();
    expect(screen.getByText('订阅源')).toBeInTheDocument();
    expect(screen.getByText('阅读数据')).toBeInTheDocument();
  });

  test('disables the overflow trigger and shows a spinner while any import or export is pending', () => {
    renderHeader({ isSelectingOpml: true });
    const trigger = screen.getByRole('button', { name: '数据菜单' });
    expect(trigger).toBeDisabled();
    expect(trigger.querySelector('[data-slot="spinner"]')).toBeInTheDocument();
  });

  test('invokes the exact handler when a menu item is selected', async () => {
    const user = userEvent.setup();
    const props = renderHeader();

    await user.click(screen.getByRole('button', { name: '数据菜单' }));
    await user.click(screen.getByRole('menuitem', { name: '导入 OPML' }));

    expect(props.onSelectOpml).toHaveBeenCalledTimes(1);
    expect(props.onExportOpml).not.toHaveBeenCalled();
    expect(props.onSelectReadingData).not.toHaveBeenCalled();
    expect(props.onExportReadingData).not.toHaveBeenCalled();
  });

  test('omits the add CTA when no handler is provided', () => {
    renderHeader({ onAddFeed: undefined });
    expect(screen.queryByRole('button', { name: '添加订阅' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '数据菜单' })).toBeInTheDocument();
  });
});
