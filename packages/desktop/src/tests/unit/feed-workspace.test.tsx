import type { Feed } from '@agent-collab/contracts';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const feedActions = vi.hoisted(() => ({
  createFeed: vi.fn(),
  getLocalServiceStatus: vi.fn(),
  listFeeds: vi.fn(),
  refreshFeed: vi.fn(),
}));

vi.mock('@/actions/feed', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/actions/feed')>();
  return { ...original, ...feedActions };
});

import { FeedActionError } from '@/actions/feed';
import FeedWorkspace from '@/components/feed-workspace';

const FEED: Feed = {
  id: 'feed-1',
  url: 'https://example.com/feed.xml',
  siteUrl: 'https://example.com/',
  title: 'Example Feed',
  description: 'Example description',
  format: 'rss',
  lastCheckedAtMs: 1_752_566_400_000,
  lastSuccessfulAtMs: 1_752_566_400_000,
  lastError: null,
  entryCount: 1,
  createdAtMs: 1_752_566_400_000,
};

const ERROR_FEED: Feed = {
  ...FEED,
  id: 'feed-2',
  url: 'https://broken.example/feed.xml',
  siteUrl: 'https://broken.example/',
  title: 'Broken Feed',
  description: 'A source that needs attention',
  lastError: {
    code: 'FEED_HTTP_ERROR',
    message: 'Upstream returned 503',
    atMs: FEED.lastCheckedAtMs,
  },
};

const metadata = { productName: 'Agent Collab', version: '0.1.0', platform: 'darwin' } as const;

beforeEach(() => {
  vi.clearAllMocks();
  feedActions.getLocalServiceStatus.mockResolvedValue({ status: 'ready' });
  feedActions.listFeeds.mockResolvedValue([]);
});

describe('FeedWorkspace', () => {
  test('opens the shared add-feed dialog from the ready empty state and restores a clean workspace on escape', async () => {
    const user = userEvent.setup();
    render(<FeedWorkspace initialFeeds={[]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    expect(screen.getByRole('heading', { level: 1, name: '订阅你的第一份 Feed' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Feed URL' })).not.toBeInTheDocument();
    expect(screen.queryByText('来源概览')).not.toBeInTheDocument();
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    expect(screen.queryByText('未读')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('empty-add-feed'));
    const dialog = screen.getByRole('dialog', { name: '添加订阅' });
    expect(dialog).toBeInTheDocument();
    expect(within(dialog).getByRole('textbox', { name: 'Feed URL' })).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: '添加订阅' })).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Feed URL' })).not.toBeInTheDocument();
    expect(screen.getByTestId('empty-add-feed')).toHaveFocus();
  });

  test('disables the add-feed dialog while the real creation action is pending', async () => {
    const user = userEvent.setup();
    feedActions.createFeed.mockReturnValue(new Promise(() => undefined));
    render(<FeedWorkspace initialFeeds={[]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(screen.getByTestId('empty-add-feed'));
    await user.type(screen.getByRole('textbox', { name: 'Feed URL' }), FEED.url);
    await user.click(screen.getByRole('button', { name: '确认添加' }));

    expect(screen.getByRole('textbox', { name: 'Feed URL' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '取消' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '正在添加' })).toBeDisabled();
  });

  test('validates in the dialog and closes it after a real successful subscription action', async () => {
    const user = userEvent.setup();
    feedActions.createFeed.mockResolvedValue({
      feed: FEED,
      status: 'updated',
      checkedAtMs: FEED.lastCheckedAtMs,
      insertedEntryCount: 1,
    });
    render(<FeedWorkspace initialFeeds={[]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(screen.getByTestId('empty-add-feed'));
    const input = screen.getByRole('textbox', { name: 'Feed URL' });
    await user.type(input, 'file:///tmp/feed.xml');
    await user.click(screen.getByRole('button', { name: '确认添加' }));
    expect(screen.getByText('请输入 http:// 或 https:// Feed 地址')).toBeInTheDocument();
    expect(feedActions.createFeed).not.toHaveBeenCalled();

    await user.clear(input);
    await user.type(input, FEED.url);
    await user.keyboard('{Enter}');

    expect(await screen.findByRole('button', { name: /Example Feed/ })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '添加订阅' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: FEED.title })).toBeInTheDocument();
    expect(screen.getByText('新增 1 篇条目')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '全部来源 1' })).toHaveAttribute('aria-current', 'page');
  });

  test('keeps an upstream creation failure inside the dialog with its request context', async () => {
    const user = userEvent.setup();
    feedActions.createFeed.mockRejectedValue(
      new FeedActionError('FEED_HTTP_ERROR', 'Upstream returned 503', 'request-create'),
    );
    render(<FeedWorkspace initialFeeds={[]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(screen.getByTestId('empty-add-feed'));
    await user.type(screen.getByRole('textbox', { name: 'Feed URL' }), FEED.url);
    await user.click(screen.getByRole('button', { name: '确认添加' }));

    const dialog = await screen.findByRole('dialog', { name: '添加订阅' });
    expect(within(dialog).getByText('FEED_HTTP_ERROR')).toBeInTheDocument();
    expect(within(dialog).getByText('Upstream returned 503')).toBeInTheDocument();
    expect(within(dialog).getByText('request request-create')).toBeInTheDocument();
  });

  test('closes the dialog and locates an existing feed on duplicate submission', async () => {
    const user = userEvent.setup();
    feedActions.createFeed.mockRejectedValue(
      new FeedActionError('FEED_ALREADY_EXISTS', 'Feed already exists', 'request-1', FEED.id),
    );
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(screen.getByTestId('sidebar-add-feed'));
    await user.type(screen.getByRole('textbox', { name: 'Feed URL' }), FEED.url);
    await user.click(screen.getByRole('button', { name: '确认添加' }));

    expect(await screen.findByText('这个来源已经在订阅列表中')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '添加订阅' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Example Feed/ })).toHaveAttribute('aria-current', 'true');
  });

  test('filters real sources that need attention and exposes a clear empty filter state', async () => {
    const user = userEvent.setup();
    const { unmount } = render(
      <FeedWorkspace initialFeeds={[FEED, ERROR_FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />,
    );

    expect(screen.getByRole('button', { name: '全部来源 2' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: '需要处理 1' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: '需要处理 1' }));
    expect(screen.queryByRole('button', { name: /Example Feed/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Broken Feed/ })).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('heading', { level: 1, name: ERROR_FEED.title })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '全部来源 2' }));
    expect(screen.getByRole('button', { name: /Broken Feed/ })).toHaveAttribute('aria-current', 'true');

    unmount();
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);
    await user.click(screen.getByRole('button', { name: '需要处理 0' }));
    expect(screen.getByRole('heading', { level: 1, name: '当前没有需要处理的来源' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '查看全部来源' }));
    expect(screen.getByRole('button', { name: /Example Feed/ })).toHaveAttribute('aria-current', 'true');
  });

  test('refreshes the selected source and distinguishes unchanged from failure', async () => {
    const user = userEvent.setup();
    feedActions.refreshFeed
      .mockResolvedValueOnce({
        feed: FEED,
        status: 'unchanged',
        checkedAtMs: FEED.lastCheckedAtMs,
        insertedEntryCount: 0,
      })
      .mockRejectedValueOnce(new FeedActionError('FEED_HTTP_ERROR', 'Upstream returned 503', 'request-refresh'));
    feedActions.listFeeds.mockResolvedValue([
      {
        ...FEED,
        lastError: {
          code: 'FEED_HTTP_ERROR',
          message: 'Upstream returned 503',
          atMs: FEED.lastCheckedAtMs,
        },
      },
    ]);
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(screen.getByRole('button', { name: '刷新来源' }));
    expect(await screen.findByText('本次检查没有发现新条目')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '刷新来源' }));
    expect(await screen.findAllByText('FEED_HTTP_ERROR')).not.toHaveLength(0);
    expect(screen.getAllByText('Upstream returned 503')).not.toHaveLength(0);
    expect(screen.getByText('request request-refresh')).toBeInTheDocument();
  });

  test('shows local service startup failures as a separate lifecycle state', () => {
    render(
      <FeedWorkspace
        initialFeeds={[]}
        initialStatus={{
          status: 'failed',
          error: { stage: 'migration', message: 'database migration failed', exitCode: 1 },
        }}
        metadata={metadata}
      />,
    );

    expect(screen.getByRole('heading', { level: 1, name: '本地服务启动失败' })).toBeInTheDocument();
    expect(screen.getByText('migration')).toBeInTheDocument();
    expect(screen.getByText('database migration failed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '添加订阅' })).not.toBeInTheDocument();
  });

  test('shows a ready sidecar crash as a runtime interruption', () => {
    render(
      <FeedWorkspace
        initialFeeds={[FEED]}
        initialStatus={{
          status: 'interrupted',
          error: { stage: 'runtime', message: 'sidecar exited after readiness', exitCode: 1 },
        }}
        metadata={metadata}
      />,
    );

    expect(screen.getByRole('heading', { level: 1, name: '本地服务运行中断' })).toBeInTheDocument();
    expect(screen.getByText('runtime')).toBeInTheDocument();
    expect(screen.getByText('sidecar exited after readiness')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '刷新来源' })).not.toBeInTheDocument();
  });
});
