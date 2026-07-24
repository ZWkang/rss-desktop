import type { AdvancedSearchHit, Feed } from '@agent-collab/contracts';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

import { ReadingActionError } from '@/actions/reading';
import { EntrySearchCommand } from '@/components/entry-search-command';

const feed: Feed = {
  id: 'feed-1',
  url: 'https://example.com/feed.xml',
  siteUrl: 'https://example.com',
  title: '产品周刊',
  description: null,
  format: 'rss',
  folderId: null,
  lastCheckedAtMs: 1,
  lastSuccessfulAtMs: 1,
  lastHttpStatus: 200,
  consecutiveFailureCount: 0,
  lastError: null,
  entryCount: 1,
  createdAtMs: 1,
};
const hit = createHit('entry-1', '本地优先 RSS 阅读器设计');

test('searches all articles with the fixed global hybrid contract and renders server-ranked results', async () => {
  const user = userEvent.setup();
  const searchEntries = vi.fn().mockResolvedValue(searchPage('阅读器', [hit]));
  render(
    <EntrySearchCommand
      disabled={false}
      feeds={[feed]}
      onSelectResult={vi.fn()}
      searchEntries={searchEntries}
      searchDelayMs={0}
    />,
  );

  const trigger = screen.getByRole('button', { name: '搜索全部文章' });
  expect(trigger).toHaveTextContent('搜索全部文章');
  expect(trigger).toHaveAttribute('data-variant', 'outline');
  expect(trigger).toHaveAttribute('type', 'button');
  expect(trigger).toHaveClass(
    'h-8',
    'px-2.5',
    'text-[13px]',
    'font-normal',
    'transition-colors',
    'hover:bg-background',
    'hover:text-foreground',
    'focus-visible:ring-2',
    'disabled:pointer-events-none',
    'disabled:opacity-50',
  );
  expect(trigger).not.toHaveClass('h-9', 'text-sm', 'font-medium', 'transition-all');
  expect(trigger.querySelector('svg')).toHaveAttribute('data-icon', 'inline-start');
  expect(trigger.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  expect(trigger.querySelector('kbd')).toHaveTextContent('⌘K');
  await user.click(trigger);
  expect(screen.getByRole('dialog', { name: '搜索全部文章' })).toHaveClass('sm:max-w-[520px]');
  await user.type(screen.getByRole('combobox', { name: '搜索全部文章' }), '阅读器');

  const result = await screen.findByRole('option', { name: /本地优先 RSS 阅读器设计/ });
  expect(result).toHaveClass('items-center');
  expect(result).toHaveClass('data-[selected=false]:bg-transparent');
  expect(result.querySelector('[data-slot="entry-search-result-marker"]')).toHaveClass('text-signal!');
  expect(result.querySelector('[data-slot="entry-search-result-title"]')).toHaveTextContent('本地优先 RSS 阅读器设计');
  expect(result.querySelector('[data-slot="entry-search-result-source"]')).toHaveTextContent('产品周刊');
  expect(result).not.toHaveTextContent('作者');
  expect(result.querySelector('time')).toBeNull();
  expect(searchEntries).toHaveBeenCalledWith({
    queryVersion: 1,
    text: { value: '阅读器', retrieval: 'hybrid' },
    filter: null,
    sort: { kind: 'relevance' },
    limit: 50,
  });
  expect(screen.getByRole('group', { name: '搜索结果' })).toBeInTheDocument();
  expect(screen.queryByText(/词法|语义|标签|保存搜索|规则/)).not.toBeInTheDocument();
});

test('opens by keyboard, returns focus after Escape, and stays disabled without a searchable library', async () => {
  const user = userEvent.setup();
  const searchEntries = vi.fn();
  const onSelectResult = vi.fn();
  const { rerender } = render(
    <EntrySearchCommand
      disabled={false}
      feeds={[feed]}
      onSelectResult={onSelectResult}
      searchEntries={searchEntries}
      searchDelayMs={0}
    />,
  );

  await user.keyboard('{Control>}k{/Control}');
  expect(screen.getByRole('dialog', { name: '搜索全部文章' })).toBeInTheDocument();
  expect(screen.getByRole('combobox', { name: '搜索全部文章' })).toHaveFocus();
  await user.keyboard('{Escape}');
  const trigger = screen.getByRole('button', { name: '搜索全部文章' });
  await waitFor(() => expect(trigger).toHaveFocus());
  expect(screen.queryByRole('heading', { name: '搜索全部文章' })).not.toBeInTheDocument();

  await user.keyboard('{Meta>}k{/Meta}');
  expect(screen.getByRole('dialog', { name: '搜索全部文章' })).toBeInTheDocument();
  await user.keyboard('{Escape}');
  await waitFor(() => expect(trigger).toHaveFocus());

  await user.click(trigger);
  expect(screen.getByRole('dialog', { name: '搜索全部文章' })).toBeInTheDocument();
  rerender(
    <EntrySearchCommand
      disabled
      feeds={[]}
      onSelectResult={onSelectResult}
      searchEntries={searchEntries}
      searchDelayMs={0}
    />,
  );
  expect(screen.getByRole('button', { name: '搜索全部文章' })).toBeDisabled();
  expect(screen.queryByRole('dialog', { name: '搜索全部文章' })).not.toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: '搜索全部文章' })).not.toBeInTheDocument();
  await user.keyboard('{Meta>}k{/Meta}');
  expect(screen.queryByRole('dialog', { name: '搜索全部文章' })).not.toBeInTheDocument();
});

test('discards an older response after a faster query and preserves server result order', async () => {
  const user = userEvent.setup();
  const first = deferred<ReturnType<typeof searchPage>>();
  const second = deferred<ReturnType<typeof searchPage>>();
  const firstHit = createHit('entry-old', '旧结果');
  const secondHit = createHit('entry-new', '新结果');
  const searchEntries = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  render(
    <EntrySearchCommand
      disabled={false}
      feeds={[feed]}
      onSelectResult={vi.fn()}
      searchEntries={searchEntries}
      searchDelayMs={0}
    />,
  );

  await user.click(screen.getByRole('button', { name: '搜索全部文章' }));
  const input = screen.getByRole('combobox', { name: '搜索全部文章' });
  await user.type(input, '旧');
  await waitFor(() => expect(searchEntries).toHaveBeenCalledTimes(1));
  await user.clear(input);
  await user.type(input, '新');
  await waitFor(() => expect(searchEntries).toHaveBeenCalledTimes(2));

  await act(async () => second.resolve(searchPage('新', [secondHit])));
  expect(await screen.findByRole('option', { name: /新结果/ })).toBeInTheDocument();
  await act(async () => first.resolve(searchPage('旧', [firstHit])));
  expect(screen.queryByRole('option', { name: /旧结果/ })).not.toBeInTheDocument();
});

test('selects a result with Enter, closes the dialog, and returns the exact query and hit', async () => {
  const user = userEvent.setup();
  const onSelectResult = vi.fn();
  render(
    <EntrySearchCommand
      disabled={false}
      feeds={[feed]}
      onSelectResult={onSelectResult}
      searchEntries={vi.fn().mockResolvedValue(searchPage('阅读器', [hit]))}
      searchDelayMs={0}
    />,
  );

  const trigger = screen.getByRole('button', { name: '搜索全部文章' });
  await user.click(trigger);
  await user.type(screen.getByRole('combobox', { name: '搜索全部文章' }), '阅读器');
  await screen.findByRole('option', { name: /本地优先 RSS 阅读器设计/ });
  await user.keyboard('{Enter}');

  expect(onSelectResult).toHaveBeenCalledWith({ hit, query: '阅读器' });
  expect(screen.queryByRole('dialog', { name: '搜索全部文章' })).not.toBeInTheDocument();
  await waitFor(() => expect(trigger).toHaveFocus());
});

test('shows idle, loading, empty, unavailable, and retry states without issuing an empty query', async () => {
  const user = userEvent.setup();
  const pending = deferred<ReturnType<typeof searchPage>>();
  const searchEntries = vi
    .fn()
    .mockReturnValueOnce(pending.promise)
    .mockRejectedValueOnce(new ReadingActionError('SEARCH_HYBRID_UNAVAILABLE', '模型资源缺失', 'search-a'))
    .mockResolvedValueOnce(searchPage('恢复', [hit]));
  render(
    <EntrySearchCommand
      disabled={false}
      feeds={[feed]}
      onSelectResult={vi.fn()}
      searchEntries={searchEntries}
      searchDelayMs={0}
    />,
  );

  await user.click(screen.getByRole('button', { name: '搜索全部文章' }));
  expect(screen.getByText('输入关键词搜索全部文章。')).toBeInTheDocument();
  expect(searchEntries).not.toHaveBeenCalled();
  const input = screen.getByRole('combobox', { name: '搜索全部文章' });
  await user.type(input, '无');
  expect(await screen.findByText('正在搜索全部文章…')).toBeInTheDocument();
  await act(async () => pending.resolve(searchPage('无', [])));
  expect(await screen.findByText('没有匹配的文章。')).toBeInTheDocument();

  await user.clear(input);
  await user.type(input, '错');
  expect(await screen.findByText('混合搜索不可用')).toBeInTheDocument();
  expect(screen.getByText(/模型资源缺失。重试/)).toBeInTheDocument();
  await user.click(screen.getByRole('option', { name: /混合搜索不可用/ }));
  expect(await screen.findByRole('option', { name: /本地优先 RSS 阅读器设计/ })).toBeInTheDocument();
});

function createHit(id: string, title: string): AdvancedSearchHit {
  return {
    entry: {
      entry: {
        id,
        feedId: feed.id,
        sourceKey: id,
        url: `https://example.com/${id}`,
        title,
        author: '作者',
        summary: null,
        contentHtml: null,
        contentText: null,
        publishedAtMs: 1_752_560_000_000,
        updatedAtMs: null,
        createdAtMs: 1_752_560_000_000,
      },
      state: {
        entryId: id,
        isRead: false,
        readAtMs: null,
        isStarred: false,
        starredAtMs: null,
        isSavedForLater: false,
        savedForLaterAtMs: null,
        isArchived: false,
        archivedAtMs: null,
      },
    },
    ranking: {
      overallRank: 1,
      score: 1,
      lexical: {
        rank: 1,
        bm25: -1,
        matchedFields: ['title'],
        excerpt: title,
      },
      semantic: {
        rank: 1,
        cosineSimilarity: 0.8,
        bestChunk: { chunkId: `${id}:chunk`, ordinal: 0, excerpt: title },
      },
    },
    indexedSource: {
      baseRevisionId: `${id}:revision`,
      contentSnapshotId: null,
      contentKind: 'metadata-only',
      tagIds: [],
      indexGeneration: 'generation-1',
    },
    filterTrace: null,
  };
}

function searchPage(query: string, hits: AdvancedSearchHit[]) {
  return {
    query: {
      queryVersion: 1 as const,
      text: { value: query, retrieval: 'hybrid' as const },
      filter: null,
      sort: { kind: 'relevance' as const },
      limit: 50,
    },
    queryHash: 'a'.repeat(64),
    filterHash: 'b'.repeat(64),
    indexGeneration: 'generation-1',
    hits,
    nextCursor: null,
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
