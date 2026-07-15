import type { Feed } from '@agent-collab/contracts';
import { render, screen } from '@testing-library/react';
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

const metadata = { productName: 'Agent Collab', version: '0.1.0', platform: 'darwin' } as const;

beforeEach(() => {
  vi.clearAllMocks();
  feedActions.getLocalServiceStatus.mockResolvedValue({ status: 'ready' });
  feedActions.listFeeds.mockResolvedValue([]);
});

describe('FeedWorkspace', () => {
  test('renders the ready empty state without P2 controls', () => {
    render(<FeedWorkspace initialFeeds={[]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    expect(screen.getByRole('heading', { level: 1, name: '订阅你的第一份 Feed' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Feed URL' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '添加订阅' })).toBeEnabled();
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    expect(screen.queryByText('未读')).not.toBeInTheDocument();
  });

  test('validates the URL locally and renders a real successful subscription', async () => {
    const user = userEvent.setup();
    feedActions.createFeed.mockResolvedValue({
      feed: FEED,
      status: 'updated',
      checkedAtMs: FEED.lastCheckedAtMs,
      insertedEntryCount: 1,
    });
    render(<FeedWorkspace initialFeeds={[]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.type(screen.getByRole('textbox', { name: 'Feed URL' }), 'file:///tmp/feed.xml');
    await user.click(screen.getByRole('button', { name: '添加订阅' }));
    expect(screen.getByText('请输入 http:// 或 https:// Feed 地址')).toBeInTheDocument();
    expect(feedActions.createFeed).not.toHaveBeenCalled();

    await user.clear(screen.getByRole('textbox', { name: 'Feed URL' }));
    await user.type(screen.getByRole('textbox', { name: 'Feed URL' }), FEED.url);
    await user.keyboard('{Enter}');

    expect(await screen.findByRole('button', { name: /Example Feed/ })).toBeInTheDocument();
    expect(screen.getByText('新增 1 篇条目')).toBeInTheDocument();
  });

  test('locates an existing feed on duplicate submission', async () => {
    const user = userEvent.setup();
    feedActions.createFeed.mockRejectedValue(
      new FeedActionError('FEED_ALREADY_EXISTS', 'Feed already exists', 'request-1', FEED.id),
    );
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.type(screen.getByRole('textbox', { name: 'Feed URL' }), FEED.url);
    await user.click(screen.getByRole('button', { name: '添加订阅' }));

    expect(await screen.findByText('这个来源已经在订阅列表中')).toBeInTheDocument();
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
