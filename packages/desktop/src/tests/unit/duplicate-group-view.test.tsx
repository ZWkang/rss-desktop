import type {
  DuplicateGroup,
  DuplicateGroupAvailableStatus,
  DuplicateGroupPage,
  DuplicateGroupStatus,
} from '@agent-collab/contracts';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';

import { DuplicateGroupActionError } from '@/actions/duplicate-group';
import { DuplicateGroupView } from '@/components/duplicate-group-view';

function readingEntry(id: string, feedId: string, title: string, isRead: boolean) {
  return {
    entry: {
      id,
      feedId,
      sourceKey: `source-${id}`,
      url: `https://example.com/${id}`,
      title,
      author: null,
      summary: null,
      contentHtml: null,
      contentText: `正文 ${id}`,
      publishedAtMs: 10,
      updatedAtMs: 11,
      createdAtMs: 12,
    },
    state: {
      entryId: id,
      isRead,
      readAtMs: isRead ? 20 : null,
      isStarred: id === 'entry-b',
      starredAtMs: id === 'entry-b' ? 21 : null,
      isSavedForLater: false,
      savedForLaterAtMs: null,
      isArchived: false,
      archivedAtMs: null,
    },
  };
}

function exactGroup(generationId: string, groupId = 'group-a'): DuplicateGroup {
  const entryA = readingEntry('entry-a', 'feed-a', '代表文章', false);
  const entryB = readingEntry('entry-b', 'feed-b', '另一来源文章', true);
  const sourceA = {
    feedId: 'feed-a',
    feedTitle: '来源 A',
    feedUrl: 'https://example.com/feed-a.xml',
    entryId: 'entry-a',
    sourceKey: 'source-entry-a',
    entryUrl: 'https://example.com/entry-a',
  };
  const sourceB = {
    feedId: 'feed-b',
    feedTitle: '来源 B',
    feedUrl: 'https://example.com/feed-b.xml',
    entryId: 'entry-b',
    sourceKey: 'source-entry-b',
    entryUrl: 'https://example.com/entry-b',
  };
  const representative = {
    readingEntry: entryA,
    revisionId: 'revision-a',
    source: sourceA,
    score: 1,
    reasons: [{ kind: 'exact-content' as const, digest: 'a'.repeat(64) }],
  };
  const memberB = {
    readingEntry: entryB,
    revisionId: 'revision-b',
    source: sourceB,
    score: 1,
    reasons: [{ kind: 'exact-content' as const, digest: 'a'.repeat(64) }],
  };
  return {
    groupId,
    generationId,
    algorithmVersion: 'algorithm-v1',
    kind: 'exact',
    score: 1,
    representativeTimeMs: groupId === 'group-a' ? 20 : 10,
    representative,
    members: [representative, memberB],
    sources: [sourceA, sourceB],
    freshness: 'fresh',
    recentFailure: null,
  };
}

function status(
  generationId: string,
  overrides: Partial<DuplicateGroupAvailableStatus> = {},
): DuplicateGroupAvailableStatus {
  return {
    availability: 'available',
    generationId,
    algorithmVersion: 'algorithm-v1',
    freshness: 'fresh',
    recentFailure: null,
    groupCount: 1,
    completedAtMs: 30,
    ...overrides,
  };
}

function page(generationId: string, overrides: Partial<DuplicateGroupPage> = {}): DuplicateGroupPage {
  return {
    generationId,
    algorithmVersion: 'algorithm-v1',
    freshness: 'fresh',
    recentFailure: null,
    groups: [exactGroup(generationId)],
    nextCursor: null,
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

describe('DuplicateGroupView', () => {
  test('renders a collapsed representative and expands all independent members, sources, reasons, and actions', async () => {
    const user = userEvent.setup();
    const onOpenEntry = vi.fn();
    const openExternal = vi.fn().mockResolvedValue(undefined);
    render(
      <DuplicateGroupView
        getStatus={vi.fn().mockResolvedValue(status('generation-a'))}
        listGroups={vi.fn().mockResolvedValue(page('generation-a'))}
        onOpenEntry={onOpenEntry}
        openExternal={openExternal}
      />,
    );

    expect(await screen.findByText('代表文章')).toBeInTheDocument();
    expect(screen.getByText('最新世代')).toBeInTheDocument();
    expect(screen.getByText('2 个来源')).toBeInTheDocument();
    expect(screen.queryByText('另一来源文章')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '展开或收起重复组：代表文章' }));
    expect(screen.getByText('另一来源文章')).toBeInTheDocument();
    expect(screen.getAllByText('正文摘要 aaaaaaaa')).toHaveLength(2);
    expect(screen.getByText('未读')).toBeInTheDocument();
    expect(screen.getByText('已读')).toBeInTheDocument();
    expect(screen.getByText('已收藏')).toBeInTheDocument();
    const members = screen.getByRole('list', { name: '代表文章 的全部成员' });
    expect(within(members).getByText(/来源 A · https:\/\/example.com\/feed-a.xml/)).toBeInTheDocument();
    expect(within(members).getByText(/来源 B · https:\/\/example.com\/feed-b.xml/)).toBeInTheDocument();

    await user.click(screen.getAllByRole('button', { name: '打开文章' })[1]!);
    expect(onOpenEntry).toHaveBeenCalledWith(
      expect.objectContaining({ entry: expect.objectContaining({ id: 'entry-b' }) }),
    );
    await user.click(screen.getAllByRole('button', { name: '打开原文' })[1]!);
    expect(openExternal).toHaveBeenCalledWith('https://example.com/entry-b');
  });

  test('shows explicit stale diagnostics and replaces them only after a successful rebuild', async () => {
    const user = userEvent.setup();
    const failure = { code: 'BUILD_FAILED', message: '上一轮完整性校验失败', failedAtMs: 40 };
    const staleStatus = status('generation-a', { freshness: 'stale', recentFailure: failure });
    const freshStatus = status('generation-b');
    const listGroups = vi
      .fn()
      .mockResolvedValueOnce(page('generation-a', { freshness: 'stale', recentFailure: failure }))
      .mockResolvedValueOnce(page('generation-b'));
    render(
      <DuplicateGroupView
        getStatus={vi.fn().mockResolvedValue(staleStatus)}
        listGroups={listGroups}
        rebuildGroups={vi.fn().mockResolvedValue(freshStatus)}
      />,
    );

    expect(await screen.findByText('当前显示的是上一成功世代')).toBeInTheDocument();
    expect(screen.getByText('上一轮完整性校验失败')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '重建聚合' }));
    await waitFor(() => expect(listGroups).toHaveBeenLastCalledWith({ limit: 20 }, 'generation-b'));
    expect(screen.queryByText('当前显示的是上一成功世代')).not.toBeInTheDocument();
  });

  test('refreshes the retained generation and exposes stale diagnostics after a rebuild failure', async () => {
    const user = userEvent.setup();
    const failure = { code: 'BUILD_FAILED', message: '新世代完整性校验失败', failedAtMs: 41 };
    const getStatus = vi
      .fn()
      .mockResolvedValueOnce(status('generation-a'))
      .mockResolvedValueOnce(status('generation-a', { freshness: 'stale', recentFailure: failure }));
    const listGroups = vi.fn().mockResolvedValue(page('generation-a'));
    render(
      <DuplicateGroupView
        getStatus={getStatus}
        listGroups={listGroups}
        rebuildGroups={vi.fn().mockRejectedValue(new Error('重建事务失败'))}
      />,
    );

    expect(await screen.findByText('代表文章')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '重建聚合' }));

    expect(await screen.findByText('当前显示的是上一成功世代')).toBeInTheDocument();
    expect(screen.getByText('新世代完整性校验失败')).toBeInTheDocument();
    expect(screen.getByText('重建事务失败')).toBeInTheDocument();
    expect(screen.getByText('代表文章')).toBeInTheDocument();
    expect(getStatus).toHaveBeenCalledTimes(2);
    expect(listGroups).toHaveBeenCalledTimes(1);
  });

  test('clears the old generation when the page read after rebuild reports a generation conflict', async () => {
    const user = userEvent.setup();
    const listGroups = vi
      .fn()
      .mockResolvedValueOnce(page('generation-a'))
      .mockRejectedValueOnce(
        new DuplicateGroupActionError('DUPLICATE_GROUP_GENERATION_CHANGED', '聚合世代已再次变化', 'request-rebuild'),
      );
    render(
      <DuplicateGroupView
        getStatus={vi.fn().mockResolvedValue(status('generation-a'))}
        listGroups={listGroups}
        rebuildGroups={vi.fn().mockResolvedValue(status('generation-b'))}
      />,
    );

    expect(await screen.findByText('代表文章')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '重建聚合' }));

    expect(await screen.findByText('聚合世代已经变化')).toBeInTheDocument();
    expect(screen.getByText(/旧页已清空/)).toBeInTheDocument();
    expect(screen.queryByText('代表文章')).not.toBeInTheDocument();
    expect(listGroups).toHaveBeenLastCalledWith({ limit: 20 }, 'generation-b');
  });

  test('renders unavailable state without listing and can rebuild the first generation', async () => {
    const user = userEvent.setup();
    const unavailable: DuplicateGroupStatus = {
      availability: 'unavailable',
      dirty: true,
      recentFailure: null,
    };
    const listGroups = vi.fn().mockResolvedValue(page('generation-a'));
    render(
      <DuplicateGroupView
        getStatus={vi.fn().mockResolvedValue(unavailable)}
        listGroups={listGroups}
        rebuildGroups={vi.fn().mockResolvedValue(status('generation-a'))}
      />,
    );

    expect(await screen.findByText('聚合结果尚不可用')).toBeInTheDocument();
    expect(listGroups).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '开始重建' }));
    expect(await screen.findByText('代表文章')).toBeInTheDocument();
  });

  test('preserves confirmed groups after a load-more failure and retries the same cursor', async () => {
    const user = userEvent.setup();
    const listGroups = vi
      .fn()
      .mockResolvedValueOnce(page('generation-a', { nextCursor: 'cursor-a' }))
      .mockRejectedValueOnce(new Error('下一页读取失败'))
      .mockResolvedValueOnce(page('generation-a', { groups: [], nextCursor: null }));
    render(
      <DuplicateGroupView getStatus={vi.fn().mockResolvedValue(status('generation-a'))} listGroups={listGroups} />,
    );

    expect(await screen.findByText('代表文章')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '加载更多' }));
    expect(await screen.findByText('下一页读取失败')).toBeInTheDocument();
    expect(screen.getByText('代表文章')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '重试加载' }));
    await waitFor(() => expect(listGroups).toHaveBeenCalledTimes(3));
    expect(listGroups).toHaveBeenLastCalledWith({ limit: 20, cursor: 'cursor-a' }, 'generation-a');
    expect(screen.queryByText('下一页读取失败')).not.toBeInTheDocument();
  });

  test('rebinds retained groups when the same generation becomes stale during pagination', async () => {
    const user = userEvent.setup();
    const failure = { code: 'BUILD_FAILED', message: '分页期间内容发生变化', failedAtMs: 41 };
    const listGroups = vi
      .fn()
      .mockResolvedValueOnce(page('generation-a', { nextCursor: 'cursor-a' }))
      .mockResolvedValueOnce(
        page('generation-a', {
          freshness: 'stale',
          recentFailure: failure,
          groups: [],
          nextCursor: null,
        }),
      );
    render(
      <DuplicateGroupView getStatus={vi.fn().mockResolvedValue(status('generation-a'))} listGroups={listGroups} />,
    );

    expect(await screen.findByText('代表文章')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '加载更多' }));
    expect(await screen.findByText('当前显示的是上一成功世代')).toBeInTheDocument();
    expect(screen.getByText('分页期间内容发生变化')).toBeInTheDocument();
    expect(screen.getByText('代表文章')).toBeInTheDocument();
  });

  test('rejects an overlapping load-more page and preserves the last confirmed groups', async () => {
    const user = userEvent.setup();
    const listGroups = vi
      .fn()
      .mockResolvedValueOnce(page('generation-a', { nextCursor: 'cursor-a' }))
      .mockResolvedValueOnce(page('generation-a'));
    render(
      <DuplicateGroupView getStatus={vi.fn().mockResolvedValue(status('generation-a'))} listGroups={listGroups} />,
    );

    expect(await screen.findByText('代表文章')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '加载更多' }));
    expect(await screen.findByText('更多聚合加载失败')).toBeInTheDocument();
    expect(screen.getByText('代表文章')).toBeInTheDocument();
  });

  test('clears an old page on generation conflict and explicitly reloads the new generation', async () => {
    const user = userEvent.setup();
    const getStatus = vi
      .fn()
      .mockResolvedValueOnce(status('generation-a'))
      .mockResolvedValueOnce(status('generation-b'));
    const listGroups = vi
      .fn()
      .mockResolvedValueOnce(page('generation-a', { nextCursor: 'cursor-a' }))
      .mockRejectedValueOnce(
        new DuplicateGroupActionError('DUPLICATE_GROUP_GENERATION_CHANGED', '聚合世代已变化', 'request-generation'),
      )
      .mockResolvedValueOnce(page('generation-b'));
    render(<DuplicateGroupView getStatus={getStatus} listGroups={listGroups} />);

    expect(await screen.findByText('代表文章')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '加载更多' }));
    expect(await screen.findByText('聚合世代已经变化')).toBeInTheDocument();
    expect(screen.queryByText('代表文章')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '重新读取' }));
    expect(await screen.findByText('代表文章')).toBeInTheDocument();
    expect(listGroups).toHaveBeenLastCalledWith({ limit: 20 }, 'generation-b');
  });

  test('invalidates an in-flight old-generation page when rebuild starts', async () => {
    const user = userEvent.setup();
    const oldLoadMore = deferred<DuplicateGroupPage>();
    const replacement = page('generation-b', {
      groups: [{ ...exactGroup('generation-b'), groupId: 'group-b', representativeTimeMs: 10 }],
    });
    replacement.groups[0]!.representative.readingEntry.entry.title = '新世代文章';
    replacement.groups[0]!.members[0]!.readingEntry.entry.title = '新世代文章';
    const listGroups = vi
      .fn()
      .mockResolvedValueOnce(page('generation-a', { nextCursor: 'cursor-a' }))
      .mockReturnValueOnce(oldLoadMore.promise)
      .mockResolvedValueOnce(replacement);
    render(
      <DuplicateGroupView
        getStatus={vi.fn().mockResolvedValue(status('generation-a'))}
        listGroups={listGroups}
        rebuildGroups={vi.fn().mockResolvedValue(status('generation-b'))}
      />,
    );

    expect(await screen.findByText('代表文章')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '加载更多' }));
    await user.click(screen.getByRole('button', { name: '重建聚合' }));
    expect(await screen.findByText('新世代文章')).toBeInTheDocument();

    await act(async () => {
      oldLoadMore.resolve(
        page('generation-a', {
          groups: [{ ...exactGroup('generation-a'), groupId: 'group-old', representativeTimeMs: 10 }],
          nextCursor: null,
        }),
      );
    });
    expect(screen.getByText('新世代文章')).toBeInTheDocument();
    expect(screen.queryByText('代表文章')).not.toBeInTheDocument();
  });
});
