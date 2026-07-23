import type { Entry, Feed, ReadingEntry } from '@agent-collab/contracts';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';

import { ArticleTopbar, type ArticleTopbarProps } from '@/components/article-topbar';

const FEED: Feed = {
  id: 'feed-1',
  url: 'https://example.com/feed.xml',
  siteUrl: 'https://example.com/',
  title: 'Example Feed',
  description: null,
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

const ENTRY: Entry = {
  id: 'entry-1',
  feedId: FEED.id,
  sourceKey: 'entry-1',
  url: 'https://example.com/posts/1',
  title: 'A real article',
  author: 'Reader Author',
  summary: null,
  contentHtml: '<p>body</p>',
  contentText: null,
  publishedAtMs: 1_752_560_000_000,
  updatedAtMs: null,
  createdAtMs: 1_752_566_400_000,
};

function readingState(overrides: Partial<ReadingEntry['state']> = {}): ReadingEntry['state'] {
  return {
    entryId: ENTRY.id,
    isRead: false,
    readAtMs: null,
    isStarred: false,
    starredAtMs: null,
    isSavedForLater: false,
    savedForLaterAtMs: null,
    isArchived: false,
    archivedAtMs: null,
    ...overrides,
  };
}

function renderTopbar(overrides: Partial<ArticleTopbarProps> = {}): {
  props: ArticleTopbarProps;
  unmount: () => void;
} {
  const props: ArticleTopbarProps = {
    entry: { entry: ENTRY, state: readingState() },
    feed: FEED,
    hasNextEntry: true,
    isCommandPending: false,
    onCommand: vi.fn(),
    onOpenNext: vi.fn(),
    onOpenExternalLink: vi.fn(),
    revisionHistory: {
      onOpenRevisionHistory: vi.fn(),
    },
    ...overrides,
  };
  const utils = render(<ArticleTopbar {...props} />);
  return { props, unmount: utils.unmount };
}

describe('ArticleTopbar', () => {
  test('A.slice1 · long source name truncates but origin and next remain visible with a full-text title', () => {
    const longName = '这是一个非常非常非常非常非常非常非常非常非常长的订阅源名称,用来验证溢出'.repeat(2);
    const longFeed: Feed = { ...FEED, title: longName };
    renderTopbar({ feed: longFeed });

    const sourceEl = screen.getByTestId('article-topbar-source');
    expect(sourceEl).toHaveAttribute('title', longName);
    expect(sourceEl.className).toMatch(/truncate/);

    expect(screen.getByTestId('article-topbar-origin')).toBeVisible();
    expect(screen.getByRole('button', { name: '下一篇' })).toBeVisible();
  });

  test('A.slice2 · isStarred=true tooltips 已收藏 with fill-current icon; else 收藏', () => {
    const { unmount } = renderTopbar({ entry: { entry: ENTRY, state: readingState({ isStarred: false }) } });
    const starButton = screen.getByRole('button', { name: '收藏' });
    expect(starButton).toHaveAttribute('title', expect.stringContaining('收藏'));
    expect(starButton.getAttribute('title')).not.toContain('已收藏');
    expect(starButton.querySelector('svg')?.className.baseVal ?? '').not.toContain('fill-current');
    unmount();

    renderTopbar({ entry: { entry: ENTRY, state: readingState({ isStarred: true }) } });
    const starredButton = screen.getByRole('button', { name: '取消收藏' });
    expect(starredButton).toHaveAttribute('title', expect.stringContaining('已收藏'));
    const svgClass = starredButton.querySelector('svg')?.className.baseVal ?? '';
    expect(svgClass).toContain('fill-current');
  });

  test('A.slice3 · [下一篇] disabled only when no next entry and current is read; still clickable when unread', () => {
    const { unmount: u1 } = renderTopbar({
      hasNextEntry: false,
      entry: { entry: ENTRY, state: readingState({ isRead: true }) },
    });
    expect(screen.getByRole('button', { name: '下一篇' })).toBeDisabled();
    u1();

    const { unmount: u2 } = renderTopbar({
      hasNextEntry: false,
      entry: { entry: ENTRY, state: readingState({ isRead: false }) },
    });
    expect(screen.getByRole('button', { name: '下一篇' })).toBeEnabled();
    u2();

    renderTopbar({ hasNextEntry: true, entry: { entry: ENTRY, state: readingState({ isRead: true }) } });
    expect(screen.getByRole('button', { name: '下一篇' })).toBeEnabled();
  });

  test('A.slice4 · clicking [收藏] calls onCommand exactly once with the star command', async () => {
    const user = userEvent.setup();
    const { props } = renderTopbar();
    await user.click(screen.getByRole('button', { name: '收藏' }));
    expect(props.onCommand).toHaveBeenCalledTimes(1);
    expect(props.onCommand).toHaveBeenCalledWith('star');
  });

  test('A.slice5 · clicking [下一篇] calls onOpenNext exactly once', async () => {
    const user = userEvent.setup();
    const { props } = renderTopbar();
    await user.click(screen.getByRole('button', { name: '下一篇' }));
    expect(props.onOpenNext).toHaveBeenCalledTimes(1);
  });

  test('keeps mark-unread and save-for-later actions visible for an archived entry', () => {
    renderTopbar({
      entry: {
        entry: ENTRY,
        state: readingState({ isArchived: true, archivedAtMs: 10, isRead: true, readAtMs: 9 }),
      },
    });

    expect(screen.getByRole('button', { name: '标记未读' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '稍后读' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '取消归档' })).toBeInTheDocument();
  });

  test('opens the mounted revision history from the article hot area', async () => {
    const user = userEvent.setup();
    const { props } = renderTopbar();

    await user.click(screen.getByRole('button', { name: '查看修订历史' }));

    expect(props.revisionHistory.onOpenRevisionHistory).toHaveBeenCalledTimes(1);
  });
});
