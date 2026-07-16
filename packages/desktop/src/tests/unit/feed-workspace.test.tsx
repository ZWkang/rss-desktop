import type { Entry, Feed } from '@agent-collab/contracts';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const feedActions = vi.hoisted(() => ({
  createFeed: vi.fn(),
  getLocalServiceStatus: vi.fn(),
  listAllEntries: vi.fn(),
  listEntries: vi.fn(),
  listFeeds: vi.fn(),
  refreshFeed: vi.fn(),
}));
const shellActions = vi.hoisted(() => ({ openExternalLink: vi.fn() }));
const toastActions = vi.hoisted(() => ({ info: vi.fn(), success: vi.fn() }));

vi.mock('@/actions/feed', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/actions/feed')>();
  return { ...original, ...feedActions };
});
vi.mock('@/actions/shell', () => shellActions);
vi.mock('sonner', () => ({ toast: toastActions }));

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

const ENTRY: Entry = {
  id: 'entry-1',
  feedId: FEED.id,
  sourceKey: 'entry-1',
  url: 'https://example.com/posts/1',
  title: 'A real article',
  author: 'Reader Author',
  summary: 'A real summary from the feed.',
  contentHtml:
    '<p>Article body with <a href="/original">an external link</a>.</p><img src="https://cdn.example.com/photo.png" alt="Article photo">',
  contentText: null,
  publishedAtMs: 1_752_560_000_000,
  updatedAtMs: null,
  createdAtMs: 1_752_566_400_000,
};

const SECOND_ENTRY: Entry = {
  ...ENTRY,
  id: 'entry-2',
  sourceKey: 'entry-2',
  title: 'A second real article',
  publishedAtMs: 1_752_559_999_000,
};

const metadata = { productName: 'Agent Collab', version: '0.1.0', platform: 'darwin' } as const;

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  feedActions.getLocalServiceStatus.mockResolvedValue({ status: 'ready' });
  feedActions.listFeeds.mockResolvedValue([]);
  feedActions.listAllEntries.mockResolvedValue({ entries: [], nextCursor: null });
  feedActions.listEntries.mockResolvedValue({ entries: [], nextCursor: null });
  shellActions.openExternalLink.mockResolvedValue(undefined);
});

describe('FeedWorkspace', () => {
  test('renders the real titlebar and three-pane empty reader, then opens the shared add dialog', async () => {
    const user = userEvent.setup();
    render(<FeedWorkspace initialFeeds={[]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    expect(screen.getByTestId('app-titlebar')).toBeInTheDocument();
    expect(screen.getByTestId('titlebar-content')).toHaveClass('translate-y-px');
    expect(screen.getByTestId('app-sidebar')).toBeInTheDocument();
    expect(screen.getByTestId('entries-pane')).toBeInTheDocument();
    expect(screen.getByTestId('article-pane')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: '还没有可阅读的条目' })).toBeInTheDocument();
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    expect(screen.queryByText('未读')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('empty-add-feed'));
    expect(screen.getByRole('dialog', { name: '添加订阅' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Feed URL' })).toHaveFocus();
  });

  test('loads all entries through one action and displays the selected real article', async () => {
    feedActions.listAllEntries.mockResolvedValue({ entries: [ENTRY], nextCursor: null });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    const selectedEntry = await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` });
    expect(selectedEntry).toHaveAttribute('aria-current', 'true');
    expect(selectedEntry).toHaveClass('bg-accent');
    expect(screen.getByRole('heading', { level: 1, name: ENTRY.title })).toBeInTheDocument();
    expect(screen.getByTestId('article-pane')).toHaveTextContent('Article body with an external link.');
    expect(screen.getByRole('img', { name: 'Article photo' })).toHaveAttribute(
      'src',
      expect.stringContaining('agent-collab-media://image/'),
    );
    expect(screen.queryByText('远程图片')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '清空图片缓存' })).not.toBeInTheDocument();
    expect(feedActions.listAllEntries).toHaveBeenCalledWith({ limit: 50 });
    expect(feedActions.listEntries).not.toHaveBeenCalled();
  });

  test('switches a sidebar source to per-feed entries and opens article links externally', async () => {
    const user = userEvent.setup();
    feedActions.listEntries.mockResolvedValue({ entries: [ENTRY], nextCursor: null });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    const sourceButton = screen.getByRole('button', { name: `阅读来源 ${FEED.title}` });
    await user.click(sourceButton);
    expect(sourceButton).toHaveClass('bg-accent', 'font-medium');
    expect(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` })).toBeInTheDocument();
    expect(feedActions.listEntries).toHaveBeenCalledWith(FEED.id, { limit: 50 });

    await user.click(screen.getByRole('link', { name: 'an external link' }));
    expect(shellActions.openExternalLink).toHaveBeenCalledWith('https://example.com/original');
  });

  test('paginates global entries without replacing the current page', async () => {
    const user = userEvent.setup();
    feedActions.listAllEntries
      .mockResolvedValueOnce({ entries: [ENTRY], nextCursor: 'cursor-next' })
      .mockResolvedValueOnce({ entries: [SECOND_ENTRY], nextCursor: null });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` });
    await user.click(screen.getByRole('button', { name: '加载更多' }));

    expect(await screen.findByRole('button', { name: `阅读条目 ${SECOND_ENTRY.title}` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `阅读条目 ${ENTRY.title}` })).toBeInTheDocument();
    expect(feedActions.listAllEntries).toHaveBeenLastCalledWith({ cursor: 'cursor-next', limit: 50 });
  });

  test('exposes entry request context and retries the real action', async () => {
    const user = userEvent.setup();
    feedActions.listAllEntries
      .mockRejectedValueOnce(new FeedActionError('ENTRIES_FAILED', 'database is busy', 'request-entries'))
      .mockResolvedValueOnce({ entries: [ENTRY], nextCursor: null });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    expect(await screen.findByText('ENTRIES_FAILED')).toBeInTheDocument();
    expect(screen.getByText('request request-entries')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '重试读取' }));

    expect(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` })).toBeInTheDocument();
    expect(feedActions.listAllEntries).toHaveBeenCalledTimes(2);
  });

  test('keeps all sources and needs-attention as source-management modes', async () => {
    const user = userEvent.setup();
    render(<FeedWorkspace initialFeeds={[FEED, ERROR_FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(screen.getByRole('button', { name: '全部来源 2' }));
    expect(screen.getByTestId('sources-pane')).toBeInTheDocument();
    expect(screen.getByTestId('source-detail-pane')).toHaveTextContent(FEED.url);
    expect(screen.getByRole('button', { name: `管理来源 ${FEED.title}` })).toHaveClass('bg-accent');

    await user.click(screen.getByRole('button', { name: '需要处理 1' }));
    const sourcesPane = screen.getByTestId('sources-pane');
    expect(within(sourcesPane).queryByRole('button', { name: `管理来源 ${FEED.title}` })).not.toBeInTheDocument();
    expect(within(sourcesPane).getByRole('button', { name: `管理来源 ${ERROR_FEED.title}` })).toBeInTheDocument();
    expect(screen.getByTestId('source-detail-pane')).toHaveTextContent('FEED_HTTP_ERROR');
  });

  test('creates a subscription in the dialog and immediately loads its first real entry', async () => {
    const user = userEvent.setup();
    feedActions.createFeed.mockResolvedValue({
      feed: FEED,
      status: 'updated',
      checkedAtMs: FEED.lastCheckedAtMs,
      insertedEntryCount: 1,
    });
    feedActions.listEntries.mockResolvedValue({ entries: [ENTRY], nextCursor: null });
    render(<FeedWorkspace initialFeeds={[]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByTestId('empty-add-feed'));
    await user.type(screen.getByRole('textbox', { name: 'Feed URL' }), FEED.url);
    await user.click(screen.getByRole('button', { name: '确认添加' }));

    expect(await screen.findByRole('heading', { level: 1, name: ENTRY.title })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '添加订阅' })).not.toBeInTheDocument();
    expect(toastActions.success).toHaveBeenCalledWith('已订阅 Example Feed', {
      description: '新增 1 篇条目',
    });
    expect(screen.queryByText('新增 1 篇条目')).not.toBeInTheDocument();
  });

  test('keeps creation errors visible in the dialog with request context', async () => {
    const user = userEvent.setup();
    feedActions.createFeed.mockRejectedValue(
      new FeedActionError('FEED_HTTP_ERROR', 'Upstream returned 503', 'request-create'),
    );
    render(<FeedWorkspace initialFeeds={[]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByTestId('empty-add-feed'));
    await user.type(screen.getByRole('textbox', { name: 'Feed URL' }), FEED.url);
    await user.click(screen.getByRole('button', { name: '确认添加' }));

    const dialog = await screen.findByRole('dialog', { name: '添加订阅' });
    expect(within(dialog).getByText('FEED_HTTP_ERROR')).toBeInTheDocument();
    expect(within(dialog).getByText('request request-create')).toBeInTheDocument();
  });

  test('refreshes the active feed and reloads its entries', async () => {
    const user = userEvent.setup();
    feedActions.listEntries.mockResolvedValue({ entries: [ENTRY], nextCursor: null });
    feedActions.refreshFeed.mockResolvedValue({
      feed: FEED,
      status: 'unchanged',
      checkedAtMs: FEED.lastCheckedAtMs,
      insertedEntryCount: 0,
    });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);
    await user.click(screen.getByRole('button', { name: `阅读来源 ${FEED.title}` }));
    await screen.findByRole('heading', { level: 1, name: ENTRY.title });

    await user.click(screen.getByRole('button', { name: '刷新来源' }));
    expect(toastActions.info).toHaveBeenCalledWith('本次检查没有发现新条目', {
      description: `检查完成于 ${new Intl.DateTimeFormat('zh-CN', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(FEED.lastCheckedAtMs)}`,
    });
    expect(screen.queryByText('本次检查没有发现新条目')).not.toBeInTheDocument();
    expect(feedActions.listEntries).toHaveBeenCalledTimes(2);
  });

  test('keeps sidecar lifecycle failures separate from reading content', () => {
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
    expect(screen.getByText('database migration failed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '添加订阅' })).not.toBeInTheDocument();
  });
});
