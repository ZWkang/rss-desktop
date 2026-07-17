import { DEFAULT_FEED_REFRESH_INTERVAL_MS, type Entry, type Feed, type Folder } from '@agent-collab/contracts';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const feedActions = vi.hoisted(() => ({
  createFeed: vi.fn(),
  discoverFeed: vi.fn(),
  getLocalServiceStatus: vi.fn(),
  listAllEntries: vi.fn(),
  listEntries: vi.fn(),
  listFeeds: vi.fn(),
  refreshFeed: vi.fn(),
}));
const shellActions = vi.hoisted(() => ({ openExternalLink: vi.fn() }));
const opmlActions = vi.hoisted(() => ({
  cancelOpmlImport: vi.fn(),
  confirmOpmlImport: vi.fn(),
  exportOpmlToFile: vi.fn(),
  listFolders: vi.fn(),
  selectOpmlImportFile: vi.fn(),
}));
const toastActions = vi.hoisted(() => ({ info: vi.fn(), success: vi.fn() }));

vi.mock('@/actions/feed', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/actions/feed')>();
  return { ...original, ...feedActions };
});
vi.mock('@/actions/shell', () => shellActions);
vi.mock('@/actions/opml', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/actions/opml')>();
  return { ...original, ...opmlActions };
});
vi.mock('sonner', () => ({ toast: toastActions }));

import { FeedActionError } from '@/actions/feed';
import { OpmlActionError } from '@/actions/opml';
import FeedWorkspace from '@/components/feed-workspace';

const FEED: Feed = {
  id: 'feed-1',
  url: 'https://example.com/feed.xml',
  siteUrl: 'https://example.com/',
  title: 'Example Feed',
  description: 'Example description',
  format: 'rss',
  folderId: null,
  lastCheckedAtMs: 1_752_566_400_000,
  lastSuccessfulAtMs: 1_752_566_400_000,
  lastHttpStatus: 200,
  consecutiveFailureCount: 0,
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
  lastHttpStatus: 503,
  consecutiveFailureCount: 2,
  lastError: {
    code: 'FEED_HTTP_ERROR',
    message: 'Upstream returned 503',
    atMs: FEED.lastCheckedAtMs,
  },
};

const ROOT_FOLDER: Folder = { id: 'folder-tech', parentId: null, name: 'Tech', createdAtMs: 1 };
const CHILD_FOLDER: Folder = { id: 'folder-news', parentId: ROOT_FOLDER.id, name: 'News', createdAtMs: 2 };
const ROOT_FEED: Feed = { ...FEED, id: 'feed-root', title: 'Root Feed', folderId: null };
const TECH_FEED: Feed = { ...FEED, id: 'feed-tech', title: 'Tech Feed', folderId: ROOT_FOLDER.id };
const NEWS_FEED: Feed = { ...FEED, id: 'feed-news', title: 'News Feed', folderId: CHILD_FOLDER.id };

const OPML_PREVIEW = {
  summary: {
    folderCount: 2,
    subscriptionCount: 3,
    candidateCount: 1,
    duplicateCount: 1,
    invalidCount: 1,
  },
  items: [
    {
      index: 0,
      title: 'New Feed',
      xmlUrl: 'https://example.com/new.xml',
      siteUrl: null,
      folderPath: ['Tech'],
      status: 'candidate' as const,
      existingFeedId: null,
      error: null,
    },
    {
      index: 1,
      title: 'Existing Feed',
      xmlUrl: FEED.url,
      siteUrl: FEED.siteUrl,
      folderPath: [],
      status: 'duplicate' as const,
      existingFeedId: FEED.id,
      error: null,
    },
    {
      index: 2,
      title: 'Invalid Feed',
      xmlUrl: 'file:///private/feed.xml',
      siteUrl: null,
      folderPath: ['Tech', 'News'],
      status: 'invalid' as const,
      existingFeedId: null,
      error: { code: 'INVALID_FEED_URL', message: 'Only HTTP(S) URLs are supported' },
    },
  ],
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
  feedActions.discoverFeed.mockResolvedValue({
    candidates: [{ url: FEED.url, title: FEED.title, format: FEED.format }],
  });
  feedActions.listFeeds.mockResolvedValue([]);
  feedActions.listAllEntries.mockResolvedValue({ entries: [], nextCursor: null });
  feedActions.listEntries.mockResolvedValue({ entries: [], nextCursor: null });
  opmlActions.listFolders.mockResolvedValue([]);
  opmlActions.exportOpmlToFile.mockResolvedValue({ status: 'canceled' });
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
    expect(screen.getByRole('textbox', { name: '网站或 Feed URL' })).toHaveFocus();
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
    expect(screen.getByTestId('source-detail-pane')).toHaveTextContent(
      `下次检查${new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(
        FEED.lastCheckedAtMs + DEFAULT_FEED_REFRESH_INTERVAL_MS,
      )}`,
    );
    expect(screen.getByRole('button', { name: `管理来源 ${FEED.title}` })).toHaveClass('bg-accent');

    await user.click(screen.getByRole('button', { name: '需要处理 1' }));
    const sourcesPane = screen.getByTestId('sources-pane');
    expect(within(sourcesPane).queryByRole('button', { name: `管理来源 ${FEED.title}` })).not.toBeInTheDocument();
    expect(within(sourcesPane).getByRole('button', { name: `管理来源 ${ERROR_FEED.title}` })).toBeInTheDocument();
    const detailPane = screen.getByTestId('source-detail-pane');
    expect(detailPane).toHaveTextContent('FEED_HTTP_ERROR');
    expect(detailPane).toHaveTextContent('最近 HTTP503');
    expect(detailPane).toHaveTextContent('连续失败2');
  });

  test('renders a missing HTTP response explicitly instead of displaying zero', async () => {
    const user = userEvent.setup();
    const noResponseFeed: Feed = { ...ERROR_FEED, lastHttpStatus: null };
    render(<FeedWorkspace initialFeeds={[noResponseFeed]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(screen.getByRole('button', { name: '全部来源 1' }));
    const detailPane = screen.getByTestId('source-detail-pane');
    expect(detailPane).toHaveTextContent('最近 HTTP无响应');
    expect(detailPane).not.toHaveTextContent('最近 HTTP0');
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
    await user.type(screen.getByRole('textbox', { name: '网站或 Feed URL' }), FEED.url);
    await user.click(screen.getByRole('button', { name: '查找订阅' }));

    expect(await screen.findByRole('heading', { level: 1, name: ENTRY.title })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '添加订阅' })).not.toBeInTheDocument();
    expect(toastActions.success).toHaveBeenCalledWith('已订阅 Example Feed', {
      description: '新增 1 篇条目',
    });
    expect(screen.queryByText('新增 1 篇条目')).not.toBeInTheDocument();
    expect(feedActions.discoverFeed).toHaveBeenCalledWith({ url: FEED.url });
    expect(feedActions.createFeed).toHaveBeenCalledWith({ url: FEED.url });
  });

  test('requires an explicit choice when discovery returns multiple candidates and subscribes only the selected one', async () => {
    const user = userEvent.setup();
    const candidates = [
      { url: 'https://example.com/rss.xml', title: 'Main RSS', format: 'rss' as const },
      { url: 'https://example.com/atom.xml', title: 'Full Atom', format: 'atom' as const },
      { url: 'https://example.com/feed.json', title: null, format: 'json-feed' as const },
    ];
    feedActions.discoverFeed.mockResolvedValue({ candidates });
    feedActions.createFeed.mockResolvedValue({
      feed: { ...FEED, url: candidates[1].url },
      status: 'unchanged',
      checkedAtMs: FEED.lastCheckedAtMs,
      insertedEntryCount: 0,
    });
    render(<FeedWorkspace initialFeeds={[]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByTestId('empty-add-feed'));
    await user.type(screen.getByRole('textbox', { name: '网站或 Feed URL' }), 'https://example.com/');
    await user.click(screen.getByRole('button', { name: '查找订阅' }));

    const dialog = await screen.findByRole('dialog', { name: '添加订阅' });
    expect(within(dialog).getByText('Main RSS')).toBeInTheDocument();
    expect(within(dialog).getByText('Full Atom')).toBeInTheDocument();
    expect(within(dialog).getByText(candidates[2].url)).toBeInTheDocument();
    expect(feedActions.createFeed).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('radio', { name: /Full Atom/ }));
    await user.click(within(dialog).getByRole('button', { name: '订阅所选' }));
    expect(feedActions.createFeed).toHaveBeenCalledTimes(1);
    expect(feedActions.createFeed).toHaveBeenCalledWith({ url: candidates[1].url });
  });

  test('cancels a multiple-candidate choice without creating a subscription', async () => {
    const user = userEvent.setup();
    feedActions.discoverFeed.mockResolvedValue({
      candidates: [
        { url: 'https://example.com/rss.xml', title: 'Main RSS', format: 'rss' },
        { url: 'https://example.com/atom.xml', title: 'Full Atom', format: 'atom' },
      ],
    });
    render(<FeedWorkspace initialFeeds={[]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByTestId('empty-add-feed'));
    await user.type(screen.getByRole('textbox', { name: '网站或 Feed URL' }), 'https://example.com/');
    await user.click(screen.getByRole('button', { name: '查找订阅' }));
    const dialog = await screen.findByRole('dialog', { name: '添加订阅' });
    await user.click(within(dialog).getByRole('button', { name: '取消' }));

    expect(screen.queryByRole('dialog', { name: '添加订阅' })).not.toBeInTheDocument();
    expect(feedActions.createFeed).not.toHaveBeenCalled();
    expect(toastActions.success).not.toHaveBeenCalled();
  });

  test('keeps discovery errors visible in the dialog with request context', async () => {
    const user = userEvent.setup();
    feedActions.discoverFeed.mockRejectedValue(
      new FeedActionError(
        'FEED_DISCOVERY_NO_CANDIDATES',
        'This website does not declare a supported Feed',
        'request-discovery',
      ),
    );
    render(<FeedWorkspace initialFeeds={[]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByTestId('empty-add-feed'));
    await user.type(screen.getByRole('textbox', { name: '网站或 Feed URL' }), 'https://example.com/');
    await user.click(screen.getByRole('button', { name: '查找订阅' }));

    const dialog = await screen.findByRole('dialog', { name: '添加订阅' });
    expect(within(dialog).getByText('FEED_DISCOVERY_NO_CANDIDATES')).toBeInTheDocument();
    expect(within(dialog).getByText('request request-discovery')).toBeInTheDocument();
    expect(feedActions.createFeed).not.toHaveBeenCalled();
  });

  test('keeps creation errors visible in the dialog with request context', async () => {
    const user = userEvent.setup();
    feedActions.createFeed.mockRejectedValue(
      new FeedActionError('FEED_HTTP_ERROR', 'Upstream returned 503', 'request-create'),
    );
    render(<FeedWorkspace initialFeeds={[]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByTestId('empty-add-feed'));
    await user.type(screen.getByRole('textbox', { name: '网站或 Feed URL' }), FEED.url);
    await user.click(screen.getByRole('button', { name: '查找订阅' }));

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
    expect(toastActions.info).toHaveBeenCalledWith('完成检查但没有新条目', {
      description: `检查完成于 ${new Intl.DateTimeFormat('zh-CN', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(FEED.lastCheckedAtMs)}`,
    });
    expect(screen.queryByText('完成检查但没有新条目')).not.toBeInTheDocument();
    expect(feedActions.listEntries).toHaveBeenCalledTimes(2);
  });

  test.each([
    ['updated', 2, '新增 2 篇条目', 'success'],
    ['not-modified', 0, '服务器确认没有更新', 'info'],
  ] as const)('shows the real %s refresh result in a transient toast', async (status, count, title, toastKind) => {
    const user = userEvent.setup();
    feedActions.refreshFeed.mockResolvedValue({
      feed: { ...FEED, lastHttpStatus: status === 'not-modified' ? 304 : 200 },
      status,
      checkedAtMs: FEED.lastCheckedAtMs,
      insertedEntryCount: count,
    });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);
    await user.click(screen.getByRole('button', { name: '全部来源 1' }));
    await user.click(within(screen.getByTestId('source-detail-pane')).getByRole('button', { name: '刷新来源' }));

    expect(toastActions[toastKind]).toHaveBeenCalledWith(title, {
      description: `检查完成于 ${new Intl.DateTimeFormat('zh-CN', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(FEED.lastCheckedAtMs)}`,
    });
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

  test('shows an initial source-list error without collapsing the workspace', async () => {
    vi.useFakeTimers();
    const { unmount } = render(
      <FeedWorkspace
        initialFeeds={[]}
        initialMonitorError={{
          kind: 'feed-list',
          title: '无法读取来源列表',
          message: 'list feeds request failed',
        }}
        initialStatus={{ status: 'ready' }}
        metadata={metadata}
      />,
    );

    try {
      expect(screen.getByText('无法读取来源列表')).toBeInTheDocument();
      expect(screen.getByText('list feeds request failed')).toBeInTheDocument();
      expect(screen.getByTestId('app-titlebar')).toBeInTheDocument();
      expect(screen.getByTestId('entries-pane')).toBeInTheDocument();
      expect(screen.getByTestId('article-pane')).toBeInTheDocument();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });

      expect(feedActions.getLocalServiceStatus).toHaveBeenCalledTimes(1);
      expect(screen.getByText('无法读取来源列表')).toBeInTheDocument();
      expect(screen.getByText('list feeds request failed')).toBeInTheDocument();
    } finally {
      unmount();
      vi.useRealTimers();
    }
  });

  test('renders read-only nested folders and filters the middle pane to directly owned sources', async () => {
    const user = userEvent.setup();
    render(
      <FeedWorkspace
        initialFeeds={[ROOT_FEED, TECH_FEED, NEWS_FEED]}
        initialFolders={[ROOT_FOLDER, CHILD_FOLDER]}
        initialStatus={{ status: 'ready' }}
        metadata={metadata}
      />,
    );

    expect(screen.getByRole('button', { name: '查看文件夹 Tech 1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '查看文件夹 News 1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `阅读来源 ${ROOT_FEED.title}` })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /新建文件夹|重命名文件夹|移动来源|删除文件夹/ }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '查看文件夹 Tech 1' }));
    const sourcesPane = screen.getByTestId('sources-pane');
    expect(within(sourcesPane).getByRole('button', { name: `管理来源 ${TECH_FEED.title}` })).toBeInTheDocument();
    expect(within(sourcesPane).queryByRole('button', { name: `管理来源 ${NEWS_FEED.title}` })).not.toBeInTheDocument();
    expect(within(sourcesPane).queryByRole('button', { name: `管理来源 ${ROOT_FEED.title}` })).not.toBeInTheDocument();
    expect(within(sourcesPane).getByRole('heading', { name: 'Tech' })).toBeInTheDocument();
  });

  test('previews local OPML counts and item issues, then cancels the exact pending session', async () => {
    const user = userEvent.setup();
    opmlActions.selectOpmlImportFile.mockResolvedValue({
      status: 'selected',
      session: { sessionId: 'session-preview', fileName: 'subscriptions.opml', preview: OPML_PREVIEW },
    });
    opmlActions.cancelOpmlImport.mockResolvedValue({ status: 'canceled' });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(screen.getByRole('button', { name: '全部来源 1' }));
    await user.click(screen.getByRole('button', { name: '导入 OPML' }));

    const dialog = await screen.findByRole('dialog', { name: '导入 OPML 预览' });
    expect(within(dialog).getByText('subscriptions.opml')).toBeInTheDocument();
    expect(within(dialog).getByText('2 个文件夹')).toBeInTheDocument();
    expect(within(dialog).getByText('3 个订阅')).toBeInTheDocument();
    expect(within(dialog).getByText('预计新增 1')).toBeInTheDocument();
    expect(within(dialog).getByText('已存在 1')).toBeInTheDocument();
    expect(within(dialog).getByText('无效 1')).toBeInTheDocument();
    expect(within(dialog).getByText('INVALID_FEED_URL')).toBeInTheDocument();
    expect(opmlActions.confirmOpmlImport).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: '取消导入' }));
    expect(opmlActions.cancelOpmlImport).toHaveBeenCalledWith('session-preview');
    expect(screen.queryByRole('dialog', { name: '导入 OPML 预览' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '导出 OPML' }));
    expect(opmlActions.exportOpmlToFile).toHaveBeenCalledTimes(1);
    expect(toastActions.success).not.toHaveBeenCalledWith(expect.stringContaining('已导出'), expect.anything());

    opmlActions.exportOpmlToFile.mockResolvedValueOnce({ status: 'saved', fileName: 'subscriptions.opml' });
    await user.click(screen.getByRole('button', { name: '导出 OPML' }));
    expect(toastActions.success).toHaveBeenCalledWith('已导出 subscriptions.opml', {
      description: 'OPML 文件已完整保存。',
    });

    opmlActions.exportOpmlToFile.mockRejectedValueOnce(new Error('disk full'));
    await user.click(screen.getByRole('button', { name: '导出 OPML' }));
    expect(await screen.findByText('disk full')).toBeInTheDocument();
  });

  test('locks the import dialog while confirming, shows the real mixed result, and reloads feeds and folders', async () => {
    const user = userEvent.setup();
    let resolveImport!: (value: unknown) => void;
    opmlActions.selectOpmlImportFile.mockResolvedValue({
      status: 'selected',
      session: { sessionId: 'session-import', fileName: 'subscriptions.opml', preview: OPML_PREVIEW },
    });
    opmlActions.confirmOpmlImport.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveImport = resolve;
        }),
    );
    feedActions.listFeeds.mockResolvedValue([TECH_FEED]);
    opmlActions.listFolders.mockResolvedValue([ROOT_FOLDER]);
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(screen.getByRole('button', { name: '全部来源 1' }));
    await user.click(screen.getByRole('button', { name: '导入 OPML' }));
    await user.click(await screen.findByRole('button', { name: '确认导入' }));
    expect(screen.getByRole('dialog', { name: '正在导入 OPML' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: '正在导入 OPML' })).toBeInTheDocument();

    resolveImport({
      summary: { createdCount: 1, duplicateCount: 1, failedCount: 1 },
      items: [
        {
          index: 0,
          normalizedUrl: 'https://example.com/new.xml',
          folderPath: ['Tech'],
          status: 'created',
          feedId: TECH_FEED.id,
          error: null,
        },
        {
          index: 1,
          normalizedUrl: FEED.url,
          folderPath: [],
          status: 'duplicate',
          feedId: FEED.id,
          error: null,
        },
        {
          index: 2,
          normalizedUrl: null,
          folderPath: ['Tech', 'News'],
          status: 'failed',
          feedId: null,
          error: { code: 'INVALID_FEED_URL', message: 'Only HTTP(S) URLs are supported' },
        },
      ],
    });

    const resultDialog = await screen.findByRole('dialog', { name: 'OPML 导入结果' });
    expect(within(resultDialog).getByText('新增 1')).toBeInTheDocument();
    expect(within(resultDialog).getByText('重复 1')).toBeInTheDocument();
    expect(within(resultDialog).getByText('失败 1')).toBeInTheDocument();
    expect(within(resultDialog).getByText('INVALID_FEED_URL')).toBeInTheDocument();
    expect(feedActions.listFeeds).toHaveBeenCalled();
    expect(opmlActions.listFolders).toHaveBeenCalled();
    await user.click(within(resultDialog).getByRole('button', { name: '完成' }));
    expect(screen.getByRole('button', { name: '查看文件夹 Tech 1' })).toBeInTheDocument();
  });

  test('keeps OPML selection and confirmation failures visible with request context', async () => {
    const user = userEvent.setup();
    opmlActions.selectOpmlImportFile.mockRejectedValueOnce(new Error('permission denied'));
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(screen.getByRole('button', { name: '全部来源 1' }));
    await user.click(screen.getByRole('button', { name: '导入 OPML' }));
    expect(await screen.findByText('permission denied')).toBeInTheDocument();

    opmlActions.selectOpmlImportFile.mockResolvedValueOnce({
      status: 'selected',
      session: { sessionId: 'session-error', fileName: 'subscriptions.opml', preview: OPML_PREVIEW },
    });
    opmlActions.confirmOpmlImport.mockRejectedValueOnce(
      new OpmlActionError('OPML_NO_SUBSCRIPTIONS', 'No subscriptions', 'request-import'),
    );
    await user.click(screen.getByRole('button', { name: '导入 OPML' }));
    await user.click(await screen.findByRole('button', { name: '确认导入' }));

    const dialog = await screen.findByRole('dialog', { name: '导入 OPML 预览' });
    expect(within(dialog).getByText('OPML_NO_SUBSCRIPTIONS')).toBeInTheDocument();
    expect(within(dialog).getByText('request request-import')).toBeInTheDocument();
  });
});
