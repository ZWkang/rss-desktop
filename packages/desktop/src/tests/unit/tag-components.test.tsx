import type {
  EntryTagItem,
  FeedDefaultTagBackfillPreviewResponse,
  FeedDefaultTagBackfillResponse,
  Tag,
} from '@agent-collab/contracts';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';

import { TagActionError } from '@/actions/tag';
import { BatchTagDialog } from '@/components/batch-tag-dialog';
import { EntryTagBadges, EntryTagPicker } from '@/components/entry-tag-picker';
import { FeedDefaultTagBackfillDialog } from '@/components/feed-default-tag-backfill-dialog';
import { FeedDefaultTagPanel } from '@/components/feed-default-tag-panel';
import { TagManager } from '@/components/tag-manager';
import { Button } from '@/components/ui/button';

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

const TAG: Tag = {
  id: 'tag-1',
  name: 'Tech',
  version: 1,
  createdAtMs: 10,
  updatedAtMs: 10,
};

function assignment(entryId = 'entry-1'): EntryTagItem {
  return {
    tag: TAG,
    assignment: {
      entryId,
      tagId: TAG.id,
      assignedAtMs: 20,
    },
  };
}

function previewResult(
  feedId: string,
  candidateEntryCount: number,
  candidateAssignmentCount: number,
): FeedDefaultTagBackfillPreviewResponse['data'] {
  return {
    feedId,
    tagIds: [TAG.id],
    candidateEntryCount,
    candidateAssignmentCount,
  };
}

describe('Tag standalone components', () => {
  test('keeps long assigned Tag names within the article column while preserving the full name', () => {
    const longName = '这是一个非常非常非常非常非常非常非常非常长的文章标签名称';
    render(
      <EntryTagBadges
        items={[
          {
            tag: { ...TAG, name: longName },
            assignment: { entryId: 'entry-1', tagId: TAG.id, assignedAtMs: 20 },
          },
        ]}
      />,
    );

    expect(screen.getByTitle(longName)).toHaveClass('truncate');
    expect(screen.getByLabelText('文章标签').firstElementChild).toHaveClass('max-w-full');
  });

  test('Tag manager exposes loading, request-scoped failure, retry, and empty states', async () => {
    const user = userEvent.setup();
    const loadTags = vi
      .fn()
      .mockRejectedValueOnce(new TagActionError('INTERNAL_SERVER_ERROR', '标签暂不可用', 'request-tags'))
      .mockResolvedValueOnce([]);

    render(<TagManager loadTags={loadTags} />);

    expect(screen.getByText('正在读取标签')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '新标签名称' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '创建' })).toBeDisabled();
    expect(await screen.findByText(/标签暂不可用.*request-tags/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByText(/暂无标签/)).toBeInTheDocument();
    expect(loadTags).toHaveBeenCalledTimes(2);
  });

  test('Tag deletion requires confirmation, stays locked while pending, and returns focus after failure', async () => {
    const user = userEvent.setup();
    const deletion = deferred<void>();
    const deleteTag = vi.fn().mockReturnValue(deletion.promise);

    render(<TagManager deleteTag={deleteTag} loadTags={vi.fn().mockResolvedValue([TAG])} />);

    const deleteTrigger = await screen.findByRole('button', { name: `删除 ${TAG.name}` });
    await user.click(deleteTrigger);
    expect(deleteTag).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '确认删除' }));
    expect(deleteTag).toHaveBeenCalledWith(TAG.id, { expectedVersion: TAG.version });

    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    await act(async () => {
      deletion.reject(
        new TagActionError('TAG_IN_USE', '标签仍被引用', 'request-delete', {
          entryAssignmentCount: 2,
          feedDefaultCount: 1,
        }),
      );
    });
    expect(await screen.findByText(/标签仍被引用.*request-delete/)).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(deleteTrigger).toHaveFocus();
  });

  test('batch Tag loading failures expose an explicit retry', async () => {
    const user = userEvent.setup();
    const loadTags = vi
      .fn()
      .mockRejectedValueOnce(new TagActionError('INTERNAL_SERVER_ERROR', '标签读取失败', 'request-load'))
      .mockResolvedValueOnce([TAG]);

    render(<BatchTagDialog entryIds={['entry-1']} loadTags={loadTags} />);

    await user.click(screen.getByRole('button', { name: '批量标签' }));
    expect(await screen.findByText(/标签读取失败.*request-load/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '重新读取' }));
    expect(await screen.findByRole('checkbox', { name: `选择标签 ${TAG.name}` })).toBeInTheDocument();
    expect(loadTags).toHaveBeenCalledTimes(2);
  });

  test('batch commands require explicit selection, lock controls, retain failure state, and return focus on Escape', async () => {
    const user = userEvent.setup();
    const command = deferred<{
      entryIds: string[];
      tagIds: string[];
      command: 'add';
      affectedCount: number;
    }>();
    const commandBatch = vi.fn().mockReturnValue(command.promise);

    render(
      <BatchTagDialog
        commandBatch={commandBatch}
        entryIds={['entry-1', 'entry-2']}
        loadTags={vi.fn().mockResolvedValue([TAG])}
        trigger={<Button>打开批量标签</Button>}
      />,
    );

    const trigger = screen.getByRole('button', { name: '打开批量标签' });
    await user.click(trigger);
    const addButton = await screen.findByRole('button', { name: '批量添加' });
    expect(addButton).toBeDisabled();

    const checkbox = screen.getByRole('checkbox', { name: '选择标签 Tech' });
    await user.click(checkbox);
    await user.click(addButton);
    expect(commandBatch).toHaveBeenCalledWith({
      entryIds: ['entry-1', 'entry-2'],
      tagIds: [TAG.id],
      command: 'add',
    });
    expect(addButton).toBeDisabled();
    expect(screen.getByRole('button', { name: '批量移除' })).toBeDisabled();

    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    await act(async () => {
      command.reject(new TagActionError('INTERNAL_SERVER_ERROR', '批量写入失败', 'request-batch'));
    });
    expect(await screen.findByText(/批量写入失败.*request-batch/)).toBeInTheDocument();
    expect(checkbox).toBeChecked();
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });

  test('entry picker applies only server-confirmed assignments for an explicit selection', async () => {
    const user = userEvent.setup();
    const loadEntryTags = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([assignment()]);
    const commandEntryTags = vi.fn().mockResolvedValue({
      entryIds: ['entry-1'],
      tagIds: [TAG.id],
      command: 'add',
      affectedCount: 1,
    });

    render(
      <EntryTagPicker
        commandEntryTags={commandEntryTags}
        entryId="entry-1"
        loadEntryTags={loadEntryTags}
        loadTags={vi.fn().mockResolvedValue([TAG])}
      />,
    );

    expect(await screen.findByText('暂无标签')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '管理文章标签' }));
    await user.click(await screen.findByRole('checkbox', { name: '选择标签 Tech' }));
    await user.click(screen.getByRole('button', { name: '添加所选' }));

    expect(commandEntryTags).toHaveBeenCalledWith('entry-1', { tagIds: [TAG.id], command: 'add' });
    expect(await screen.findByText(TAG.name)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(loadEntryTags).toHaveBeenCalledTimes(3);
  });

  test('entry picker reports a committed command even when its follow-up read fails', async () => {
    const user = userEvent.setup();
    const result = {
      entryIds: ['entry-1'],
      tagIds: [TAG.id],
      command: 'add' as const,
      affectedCount: 1,
    };
    const onConfirmed = vi.fn();
    const loadEntryTags = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new TagActionError('INTERNAL_SERVER_ERROR', '重新读取失败', 'request-refresh'));

    render(
      <EntryTagPicker
        commandEntryTags={vi.fn().mockResolvedValue(result)}
        entryId="entry-1"
        loadEntryTags={loadEntryTags}
        loadTags={vi.fn().mockResolvedValue([TAG])}
        onConfirmed={onConfirmed}
      />,
    );

    await screen.findByText('暂无标签');
    await user.click(screen.getByRole('button', { name: '管理文章标签' }));
    await user.click(await screen.findByRole('checkbox', { name: '选择标签 Tech' }));
    await user.click(screen.getByRole('button', { name: '添加所选' }));

    await waitFor(() => expect(onConfirmed).toHaveBeenCalledOnce());
    expect(onConfirmed).toHaveBeenCalledWith(result);
    expect(await screen.findByText(/标签命令已提交，但重新读取失败.*request-refresh/)).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: '选择标签 Tech' })).toBeChecked();
  });

  test('Feed default loading retries explicitly and identity changes clear stale pending state', async () => {
    const user = userEvent.setup();
    const command = deferred<{
      feedId: string;
      tagIds: string[];
      command: 'add';
      affectedCount: number;
    }>();
    const loadDefaults = vi
      .fn()
      .mockRejectedValueOnce(new TagActionError('INTERNAL_SERVER_ERROR', '默认标签读取失败', 'request-defaults'))
      .mockResolvedValue([]);
    const commandDefaults = vi.fn().mockReturnValue(command.promise);
    const { rerender } = render(
      <FeedDefaultTagPanel
        commandDefaults={commandDefaults}
        feedId="feed-1"
        loadDefaults={loadDefaults}
        loadTags={vi.fn().mockResolvedValue([TAG])}
      />,
    );

    expect(await screen.findByText(/默认标签读取失败.*request-defaults/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '重新读取' }));
    const checkbox = await screen.findByRole('checkbox', { name: `选择标签 ${TAG.name}` });
    await user.click(checkbox);
    await user.click(screen.getByRole('button', { name: /添加默认/ }));
    expect(screen.getByRole('button', { name: /添加默认/ })).toBeDisabled();

    rerender(
      <FeedDefaultTagPanel
        commandDefaults={commandDefaults}
        feedId="feed-2"
        loadDefaults={loadDefaults}
        loadTags={vi.fn().mockResolvedValue([TAG])}
      />,
    );
    const nextCheckbox = await screen.findByRole('checkbox', { name: `选择标签 ${TAG.name}` });
    await waitFor(() => expect(nextCheckbox).toBeEnabled());
    expect(nextCheckbox).not.toBeChecked();
    await user.click(nextCheckbox);
    expect(screen.getByRole('button', { name: /添加默认/ })).toBeEnabled();

    await act(async () => {
      command.resolve({
        feedId: 'feed-1',
        tagIds: [TAG.id],
        command: 'add',
        affectedCount: 1,
      });
    });
    expect(screen.getByRole('checkbox', { name: `选择标签 ${TAG.name}` })).toBeChecked();
  });

  test('backfill confirmation stays locked and retains preview and selection after a request-scoped failure', async () => {
    const user = userEvent.setup();
    const confirmation = deferred<FeedDefaultTagBackfillResponse['data']>();
    const confirm = vi.fn().mockReturnValue(confirmation.promise);

    render(
      <FeedDefaultTagBackfillDialog
        confirm={confirm}
        feedId="feed-1"
        preview={vi.fn().mockResolvedValue(previewResult('feed-1', 3, 4))}
        tagIds={[TAG.id]}
      />,
    );

    await user.click(screen.getByRole('button', { name: '回填历史文章' }));
    expect(await screen.findByText('3')).toBeInTheDocument();
    const confirmButton = screen.getByRole('button', { name: '确认回填' });
    await user.click(confirmButton);
    expect(confirm).toHaveBeenCalledWith('feed-1', { tagIds: [TAG.id] });
    expect(confirmButton).toBeDisabled();

    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    await act(async () => {
      confirmation.reject(new TagActionError('INTERNAL_SERVER_ERROR', '回填写入失败', 'request-backfill'));
    });
    expect(await screen.findByText(/回填写入失败.*request-backfill/)).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('4')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认回填' })).toBeEnabled();
  });

  test('backfill invalidates a stale preview when the Feed identity changes', async () => {
    const user = userEvent.setup();
    const first = deferred<FeedDefaultTagBackfillPreviewResponse['data']>();
    const second = deferred<FeedDefaultTagBackfillPreviewResponse['data']>();
    const preview = vi.fn((feedId: string) => (feedId === 'feed-1' ? first.promise : second.promise));
    const { rerender } = render(<FeedDefaultTagBackfillDialog feedId="feed-1" preview={preview} tagIds={[TAG.id]} />);

    await user.click(screen.getByRole('button', { name: '回填历史文章' }));
    await waitFor(() => expect(preview).toHaveBeenCalledWith('feed-1', { tagIds: [TAG.id] }));
    rerender(<FeedDefaultTagBackfillDialog feedId="feed-2" preview={preview} tagIds={[TAG.id]} />);

    await act(async () => {
      second.resolve(previewResult('feed-2', 7, 8));
    });
    expect(await screen.findByText('7')).toBeInTheDocument();
    expect(screen.getByText('8')).toBeInTheDocument();

    await act(async () => {
      first.resolve(previewResult('feed-1', 99, 100));
    });
    expect(screen.queryByText('99')).not.toBeInTheDocument();
    expect(screen.queryByText('100')).not.toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
  });

  test('backfill identity changes release the old confirm lock and ignore its stale result', async () => {
    const user = userEvent.setup();
    const confirmation = deferred<FeedDefaultTagBackfillResponse['data']>();
    const confirm = vi.fn().mockReturnValue(confirmation.promise);
    const preview = vi.fn((feedId: string) =>
      Promise.resolve(previewResult(feedId, feedId === 'feed-1' ? 1 : 2, feedId === 'feed-1' ? 1 : 2)),
    );
    const { rerender } = render(
      <FeedDefaultTagBackfillDialog confirm={confirm} feedId="feed-1" preview={preview} tagIds={[TAG.id]} />,
    );

    await user.click(screen.getByRole('button', { name: '回填历史文章' }));
    const firstConfirm = await screen.findByRole('button', { name: '确认回填' });
    await waitFor(() => expect(firstConfirm).toBeEnabled());
    await user.click(firstConfirm);
    rerender(<FeedDefaultTagBackfillDialog confirm={confirm} feedId="feed-2" preview={preview} tagIds={[TAG.id]} />);

    await waitFor(() => expect(screen.getAllByText('2')).toHaveLength(2));
    expect(screen.getByRole('button', { name: '确认回填' })).toBeEnabled();

    await act(async () => {
      confirmation.resolve({
        feedId: 'feed-1',
        tagIds: [TAG.id],
        affectedEntryCount: 1,
        affectedAssignmentCount: 1,
      });
    });
    expect(screen.queryByText('历史回填完成')).not.toBeInTheDocument();
    expect(screen.getAllByText('2')).toHaveLength(2);
  });
});
