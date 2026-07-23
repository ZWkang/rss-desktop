import type { EntryRevisionDetail, EntryRevisionPage, EntryRevisionSummary } from '@agent-collab/contracts';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';

import { RevisionHistoryDialog, type RevisionHistoryDialogProps } from '@/components/revision-history-dialog';

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function revision(id: string, entryId: string, sequenceNo: number, isCurrent = false): EntryRevisionSummary {
  return {
    id,
    entryId,
    sequenceNo,
    sourceKind: 'feed',
    sourceUpdatedAtMs: sequenceNo * 1_000,
    discoveredAtMs: sequenceNo * 2_000,
    isCurrent,
  };
}

function revisionDetail(
  summary: EntryRevisionSummary,
  bodyText: string,
  overrides: Partial<EntryRevisionDetail> = {},
): EntryRevisionDetail {
  return {
    revision: {
      ...summary,
      url: `https://example.com/${summary.id}`,
      title: `标题 ${summary.sequenceNo}`,
      author: '作者',
      summary: `摘要 ${summary.sequenceNo}`,
      bodyText,
      publishedAtMs: null,
      updatedAtMs: summary.sourceUpdatedAtMs,
    },
    previousRevisionId: summary.sequenceNo === 1 ? null : `revision-${summary.sequenceNo - 1}`,
    diff: [],
    ...overrides,
  };
}

function renderDialog(overrides: Partial<RevisionHistoryDialogProps> = {}) {
  const props: RevisionHistoryDialogProps = {
    entryId: 'entry-1',
    open: true,
    onOpenChange: vi.fn(),
    listRevisions: vi.fn().mockResolvedValue({
      revisions: [revision('revision-1', 'entry-1', 1, true)],
      nextCursor: null,
    }),
    getRevision: vi.fn().mockResolvedValue(revisionDetail(revision('revision-1', 'entry-1', 1, true), '初始正文')),
    openExternal: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
  const rendered = render(<RevisionHistoryDialog {...props} />);
  return { ...rendered, props };
}

describe('RevisionHistoryDialog', () => {
  test('loads lazily on open and shows latest-first revision metadata', async () => {
    const listRevisions = vi.fn().mockResolvedValue({
      revisions: [revision('revision-2', 'entry-1', 2, true), revision('revision-1', 'entry-1', 1)],
      nextCursor: null,
    });
    const getRevision = vi
      .fn()
      .mockResolvedValue(revisionDetail(revision('revision-2', 'entry-1', 2, true), '当前正文'));
    const { rerender } = render(
      <RevisionHistoryDialog
        entryId="entry-1"
        getRevision={getRevision}
        listRevisions={listRevisions}
        onOpenChange={vi.fn()}
        open={false}
      />,
    );
    expect(listRevisions).not.toHaveBeenCalled();

    rerender(
      <RevisionHistoryDialog
        entryId="entry-1"
        getRevision={getRevision}
        listRevisions={listRevisions}
        onOpenChange={vi.fn()}
        open
      />,
    );

    expect(screen.getByLabelText('正在加载版本列表')).toBeInTheDocument();
    await waitFor(() => expect(getRevision).toHaveBeenCalledWith('entry-1', 'revision-2'));
    const items = screen.getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('版本 2');
    expect(items[0]).toHaveTextContent('当前');
    expect(items[0]).toHaveTextContent('Feed');
    expect(items[0]).toHaveTextContent('来源更新');
    expect(items[1]).toHaveTextContent('版本 1');
    expect(await screen.findByText('当前正文')).toBeInTheDocument();
  });

  test('separates list and detail failure states and retries without losing the confirmed list', async () => {
    const user = userEvent.setup();
    const current = revision('revision-2', 'entry-1', 2, true);
    const listRevisions = vi
      .fn()
      .mockRejectedValueOnce(new Error('列表暂不可用'))
      .mockResolvedValue({ revisions: [current], nextCursor: null });
    const getRevision = vi
      .fn()
      .mockRejectedValueOnce(new Error('详情暂不可用'))
      .mockResolvedValue(revisionDetail(current, '重试后的正文'));
    renderDialog({ listRevisions, getRevision });

    expect(await screen.findByText('列表暂不可用')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByRole('button', { name: '查看版本 2' })).toBeInTheDocument();
    expect(await screen.findByText('详情暂不可用')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '查看版本 2' })).toHaveAttribute('aria-pressed', 'true');

    await user.click(screen.getByRole('button', { name: '重试详情' }));
    expect(await screen.findByText('重试后的正文')).toBeInTheDocument();
    expect(listRevisions).toHaveBeenCalledTimes(2);
    expect(getRevision).toHaveBeenCalledTimes(2);
  });

  test('invalidates stale list and detail responses during rapid entry and version switches', async () => {
    const user = userEvent.setup();
    const entryOnePage = deferred<EntryRevisionPage>();
    const entryTwoPage = deferred<EntryRevisionPage>();
    const detailTwo = deferred<EntryRevisionDetail>();
    const detailOne = deferred<EntryRevisionDetail>();
    const entryTwoRevision2 = revision('entry-2-revision-2', 'entry-2', 2, true);
    const entryTwoRevision1 = revision('entry-2-revision-1', 'entry-2', 1);
    const listRevisions = vi.fn((entryId: string) =>
      entryId === 'entry-1' ? entryOnePage.promise : entryTwoPage.promise,
    );
    const getRevision = vi.fn((_entryId: string, revisionId: string) =>
      revisionId === 'entry-2-revision-2' ? detailTwo.promise : detailOne.promise,
    );
    const { rerender } = renderDialog({ listRevisions, getRevision });

    rerender(
      <RevisionHistoryDialog
        entryId="entry-2"
        getRevision={getRevision}
        listRevisions={listRevisions}
        onOpenChange={vi.fn()}
        open
      />,
    );
    await act(async () => {
      entryTwoPage.resolve({
        revisions: [entryTwoRevision2, entryTwoRevision1],
        nextCursor: null,
      });
    });
    await waitFor(() => expect(getRevision).toHaveBeenCalledWith('entry-2', 'entry-2-revision-2'));

    await user.click(screen.getByRole('button', { name: '查看版本 1' }));
    await waitFor(() => expect(getRevision).toHaveBeenCalledWith('entry-2', 'entry-2-revision-1'));
    await act(async () => {
      detailOne.resolve(revisionDetail(entryTwoRevision1, '版本一正文'));
    });
    expect(await screen.findByText('版本一正文')).toBeInTheDocument();

    await act(async () => {
      detailTwo.resolve(revisionDetail(entryTwoRevision2, '过期版本二正文'));
      entryOnePage.resolve({
        revisions: [revision('entry-1-revision', 'entry-1', 9, true)],
        nextCursor: null,
      });
    });
    expect(screen.queryByText('过期版本二正文')).not.toBeInTheDocument();
    expect(screen.queryByText('版本 9')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '查看版本 1' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('invalidates an in-flight detail response when the dialog closes', async () => {
    const staleDetail = deferred<EntryRevisionDetail>();
    const current = revision('revision-1', 'entry-1', 1, true);
    const listRevisions = vi.fn().mockResolvedValue({ revisions: [current], nextCursor: null });
    const getRevision = vi
      .fn()
      .mockReturnValueOnce(staleDetail.promise)
      .mockResolvedValueOnce(revisionDetail(current, '重新打开后的正文'));
    const onOpenChange = vi.fn();
    const { rerender } = render(
      <RevisionHistoryDialog
        entryId="entry-1"
        getRevision={getRevision}
        listRevisions={listRevisions}
        onOpenChange={onOpenChange}
        open
      />,
    );
    await waitFor(() => expect(getRevision).toHaveBeenCalledTimes(1));

    rerender(
      <RevisionHistoryDialog
        entryId="entry-1"
        getRevision={getRevision}
        listRevisions={listRevisions}
        onOpenChange={onOpenChange}
        open={false}
      />,
    );
    await act(async () => {
      staleDetail.resolve(revisionDetail(current, '关闭后到达的旧正文'));
    });
    rerender(
      <RevisionHistoryDialog
        entryId="entry-1"
        getRevision={getRevision}
        listRevisions={listRevisions}
        onOpenChange={onOpenChange}
        open
      />,
    );

    expect(await screen.findByText('重新打开后的正文')).toBeInTheDocument();
    expect(screen.queryByText('关闭后到达的旧正文')).not.toBeInTheDocument();
  });

  test('renders diff as inert text and opens only the selected snapshot URL through the shell action', async () => {
    const user = userEvent.setup();
    const current = revision('revision-2', 'entry-1', 2, true);
    const openExternal = vi.fn().mockResolvedValue(undefined);
    const detail = revisionDetail(current, '安全正文 <script>不会执行</script>', {
      diff: [
        {
          field: 'body',
          segments: [
            { kind: 'equal', text: '前缀 ' },
            { kind: 'delete', text: '<img onerror=alert(1)>' },
            { kind: 'insert', text: '<script>alert(1)</script>' },
          ],
        },
      ],
    });
    renderDialog({
      getRevision: vi.fn().mockResolvedValue(detail),
      listRevisions: vi.fn().mockResolvedValue({ revisions: [current], nextCursor: null }),
      openExternal,
    });

    expect(await screen.findByText('<script>alert(1)</script>')).toBeInTheDocument();
    expect(document.querySelector('script')).toBeNull();
    expect(document.querySelector('img')).toBeNull();
    expect(document.querySelector('ins')).toHaveTextContent('<script>alert(1)</script>');
    expect(document.querySelector('del')).toHaveTextContent('<img onerror=alert(1)>');

    await user.click(screen.getByRole('button', { name: '打开此版本原文' }));
    expect(openExternal).toHaveBeenCalledWith('https://example.com/revision-2');
  });
});
