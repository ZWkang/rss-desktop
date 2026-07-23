import type { Rule, RuleDecisionStatus, RuleEvaluationItem, RuleEvaluationRun, Tag } from '@agent-collab/contracts';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';

import { RuleActionError } from '@/actions/rule';
import { SavedSearchActionError } from '@/actions/saved-search';
import { EntryRuleDecision } from '@/components/entry-rule-decision';
import { EntryQueryEditor } from '@/components/entry-query-editor';
import { RuleEvaluationHistoryDialog } from '@/components/rule-evaluation-history-dialog';
import { RuleEvaluationPreviewDialog } from '@/components/rule-evaluation-preview-dialog';
import { RuleManager } from '@/components/rule-manager';
import { SavedSearchManager } from '@/components/saved-search-manager';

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

const query = {
  queryVersion: 1 as const,
  text: null,
  filter: { type: 'scope' as const, scope: { kind: 'inbox' as const } },
  sort: { kind: 'created-at' as const, direction: 'desc' as const },
  limit: 50,
};
const savedSearch = {
  id: 'saved-a',
  name: '收件箱',
  version: 1,
  query,
  createdAtMs: 10,
  updatedAtMs: 10,
};
const tag: Tag = {
  id: 'tag-a',
  name: '重点',
  version: 1,
  createdAtMs: 10,
  updatedAtMs: 10,
};
const rule: Rule = {
  id: 'rule-a',
  name: '保留收件箱',
  version: 1,
  priority: 1,
  enabled: true,
  decision: 'keep',
  query,
  createdAtMs: 10,
  updatedAtMs: 10,
};
const evaluatedRule = {
  ruleId: rule.id,
  ruleVersion: rule.version,
  name: rule.name,
  priority: rule.priority,
  queryVersion: 1 as const,
  matched: true,
  queryTrace: {
    text: null,
    filter: { type: 'scope' as const, matched: true, scope: { kind: 'inbox' as const } },
  },
};
const item: RuleEvaluationItem = {
  status: 'matched',
  entryId: 'entry-a',
  evaluatedRevisionId: 'revision-a',
  evaluatedIndexGeneration: 'generation-a',
  ruleSetVersion: 2,
  evaluatedRules: [evaluatedRule],
  matchedRule: {
    ruleId: rule.id,
    ruleVersion: rule.version,
    name: rule.name,
    priority: rule.priority,
  },
  decision: 'keep',
  evaluatedAtMs: 20,
};
const succeededRun: RuleEvaluationRun = {
  id: 'run-a',
  trigger: 'manual-apply',
  target: { kind: 'entry-ids', entryIds: ['entry-a'] },
  idempotencyKey: 'apply-a',
  inputHash: 'a'.repeat(64),
  retryOfRunId: null,
  ruleSetVersion: 2,
  indexGeneration: 'generation-a',
  queryVersions: [1],
  status: 'succeeded',
  candidateCount: 1,
  matchedCount: 1,
  keepCount: 1,
  excludeCount: 0,
  unmatchedCount: 0,
  error: null,
  startedAtMs: 20,
  completedAtMs: 21,
};

describe('Saved Search and Rule standalone components', () => {
  test('Entry query editor resolves real Tags and emits their stable ids without exposing a raw id field', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<EntryQueryEditor loadTags={vi.fn().mockResolvedValue([tag])} onChange={onChange} value={query} />);

    await user.click(await screen.findByRole('checkbox', { name: `选择标签 ${tag.name}` }));

    expect(onChange).toHaveBeenCalledWith({
      ...query,
      filter: {
        type: 'all',
        children: [
          { type: 'scope', scope: { kind: 'inbox' } },
          { type: 'tags-all', tagIds: [tag.id] },
        ],
      },
    });
    expect(screen.queryByLabelText('标签 ID')).not.toBeInTheDocument();
  });

  test('Saved Search manager retries loading and keeps confirmed rows after an open failure', async () => {
    const user = userEvent.setup();
    const loadSavedSearches = vi
      .fn()
      .mockRejectedValueOnce(new SavedSearchActionError('INTERNAL_SERVER_ERROR', '保存搜索暂不可用', 'saved-load'))
      .mockResolvedValueOnce([savedSearch]);
    const openSavedSearch = vi
      .fn()
      .mockRejectedValue(new SavedSearchActionError('SEARCH_INDEX_FAILED', '索引失败', 'saved-open'));

    render(<SavedSearchManager loadSavedSearches={loadSavedSearches} openSavedSearch={openSavedSearch} />);

    expect(await screen.findByText(/保存搜索暂不可用.*saved-load/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '重试' }));
    expect(await screen.findByText(savedSearch.name)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '打开结果' }));
    expect(await screen.findByText(/索引失败.*saved-open/)).toBeInTheDocument();
    expect(screen.getByText(savedSearch.name)).toBeInTheDocument();
  });

  test('Saved Search manager preserves server code-unit ordering after a local create', async () => {
    const user = userEvent.setup();
    const umlautSearch = { ...savedSearch, id: 'saved-umlaut', name: 'ä' };
    const zSearch = { ...savedSearch, id: 'saved-z', name: 'z' };
    render(
      <SavedSearchManager
        createSavedSearch={vi.fn().mockResolvedValue(zSearch)}
        loadSavedSearches={vi.fn().mockResolvedValue([umlautSearch])}
      />,
    );

    await screen.findByText(umlautSearch.name);
    await user.click(screen.getByRole('button', { name: '新建' }));
    await user.type(screen.getByLabelText('名称'), zSearch.name);
    await user.click(screen.getByRole('button', { name: '保存' }));

    expect((await screen.findAllByText(/^(z|ä)$/u)).map((element) => element.textContent)).toEqual(['z', 'ä']);
  });

  test('Rule manager locks controls while toggling and preserves confirmed state on version conflict', async () => {
    const user = userEvent.setup();
    const update = deferred<{ rule: Rule; ruleSet: { version: number; updatedAtMs: number } }>();
    const updateRule = vi.fn().mockReturnValue(update.promise);
    render(
      <RuleManager
        loadRules={vi.fn().mockResolvedValue({
          rules: [rule],
          ruleSet: { version: 2, updatedAtMs: 10 },
        })}
        updateRule={updateRule}
      />,
    );

    const checkbox = await screen.findByRole('checkbox', { name: `停用 ${rule.name}` });
    await user.click(checkbox);
    expect(checkbox).toBeDisabled();
    await act(async () => {
      update.reject(new RuleActionError('RULE_VERSION_CONFLICT', '规则版本已变化', 'rule-toggle'));
    });
    expect(await screen.findByText(/规则版本已变化.*rule-toggle/)).toBeInTheDocument();
    expect(screen.getByText(new RegExp(rule.name))).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: `停用 ${rule.name}` })).toBeChecked();
  });

  test('Rule manager blocks invalid priorities before calling the mutation action', async () => {
    const user = userEvent.setup();
    const createRule = vi.fn();
    render(
      <RuleManager
        createRule={createRule}
        loadRules={vi.fn().mockResolvedValue({
          rules: [],
          ruleSet: { version: 1, updatedAtMs: 10 },
        })}
      />,
    );

    await user.click(await screen.findByRole('button', { name: '创建第一条规则' }));
    await user.type(screen.getByLabelText('名称'), '无效优先级');
    const priority = screen.getByLabelText('优先级');
    await user.clear(priority);

    expect(priority).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled();
    expect(createRule).not.toHaveBeenCalled();
  });

  test('Rule preview keeps the dialog locked during apply and surfaces the confirmed run', async () => {
    const user = userEvent.setup();
    const apply = deferred<{ run: RuleEvaluationRun }>();
    render(
      <RuleEvaluationPreviewDialog
        apply={vi.fn().mockReturnValue(apply.promise)}
        createIdempotencyKey={() => 'apply-a'}
        preview={vi.fn().mockResolvedValue({
          target: { kind: 'entry-ids', entryIds: ['entry-a'] },
          candidateCount: 1,
          matchedCount: 1,
          keepCount: 1,
          excludeCount: 0,
          unmatchedCount: 0,
          ruleSetVersion: 2,
          queryVersions: [1],
          indexGeneration: 'generation-a',
          inputSnapshotHash: 'b'.repeat(64),
          items: [item],
          nextCursor: null,
        })}
        target={{ kind: 'entry-ids', entryIds: ['entry-a'] }}
      />,
    );

    await user.click(screen.getByRole('button', { name: '预览规则' }));
    expect(await screen.findByText('将保留')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '重新求值并应用' }));
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await act(async () => apply.resolve({ run: succeededRun }));
    expect(await screen.findByText('评估已提交')).toBeInTheDocument();
    expect(screen.getByText(/运行 run-a/)).toBeInTheDocument();
  });

  test('Rule preview retries a failed run with a new key linked to the failed audit', async () => {
    const user = userEvent.setup();
    const failedRun: RuleEvaluationRun = {
      ...succeededRun,
      id: 'run-preview-failed',
      status: 'failed',
      candidateCount: null,
      matchedCount: null,
      keepCount: null,
      excludeCount: null,
      unmatchedCount: null,
      error: { code: 'SEARCH_INDEX_FAILED', message: '索引失败' },
    };
    const apply = vi.fn().mockResolvedValueOnce({ run: failedRun }).mockResolvedValueOnce({ run: succeededRun });
    const keys = ['apply-failed', 'apply-retry'];
    render(
      <RuleEvaluationPreviewDialog
        apply={apply}
        createIdempotencyKey={() => keys.shift() ?? 'unexpected-key'}
        preview={vi.fn().mockResolvedValue({
          target: { kind: 'entry-ids', entryIds: ['entry-a'] },
          candidateCount: 1,
          matchedCount: 1,
          keepCount: 1,
          excludeCount: 0,
          unmatchedCount: 0,
          ruleSetVersion: 2,
          queryVersions: [1],
          indexGeneration: 'generation-a',
          inputSnapshotHash: 'b'.repeat(64),
          items: [item],
          nextCursor: null,
        })}
        target={{ kind: 'entry-ids', entryIds: ['entry-a'] }}
      />,
    );

    await user.click(screen.getByRole('button', { name: '预览规则' }));
    await user.click(await screen.findByRole('button', { name: '重新求值并应用' }));
    expect(await screen.findByText('评估失败并已留档')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '使用新幂等键重试' }));

    expect(apply).toHaveBeenNthCalledWith(1, {
      target: { kind: 'entry-ids', entryIds: ['entry-a'] },
      idempotencyKey: 'apply-failed',
    });
    expect(apply).toHaveBeenNthCalledWith(2, {
      target: { kind: 'entry-ids', entryIds: ['entry-a'] },
      idempotencyKey: 'apply-retry',
      retryOfRunId: failedRun.id,
    });
  });

  test('Rule history exposes failed audit detail and replays it with a new key', async () => {
    const user = userEvent.setup();
    const failedRun: RuleEvaluationRun = {
      id: 'run-failed',
      trigger: 'feed-change',
      target: { kind: 'entry-ids', entryIds: ['entry-a'] },
      idempotencyKey: 'feed-a',
      inputHash: 'c'.repeat(64),
      retryOfRunId: null,
      ruleSetVersion: 2,
      indexGeneration: 'generation-a',
      queryVersions: [1],
      status: 'failed',
      candidateCount: null,
      matchedCount: null,
      keepCount: null,
      excludeCount: null,
      unmatchedCount: null,
      error: { code: 'SEARCH_INDEX_FAILED', message: '索引失败' },
      startedAtMs: 20,
      completedAtMs: 21,
    };
    const replay = vi.fn().mockResolvedValue({ run: succeededRun });
    render(
      <RuleEvaluationHistoryDialog
        createIdempotencyKey={() => 'retry-a'}
        getRun={vi.fn().mockResolvedValue({ run: failedRun, items: [] })}
        listRuns={vi.fn().mockResolvedValue({ runs: [failedRun], nextCursor: null })}
        replay={replay}
      />,
    );

    await user.click(screen.getByRole('button', { name: '评估历史' }));
    await user.click(await screen.findByRole('button', { name: 'run-failed' }));
    expect(await screen.findByText('SEARCH_INDEX_FAILED')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '使用新幂等键重试' }));
    expect(replay).toHaveBeenCalledWith({
      target: failedRun.target,
      idempotencyKey: 'retry-a',
      retryOfRunId: failedRun.id,
    });
    expect(await screen.findByText(/候选 1/)).toBeInTheDocument();
  });

  test('Entry decision invalidates stale requests and explains stale decisions without hiding the Entry', async () => {
    const first = deferred<RuleDecisionStatus>();
    const staleDecision: RuleDecisionStatus = {
      status: 'stale',
      entryId: 'entry-b',
      decision: {
        entryId: 'entry-b',
        evaluatedRevisionId: 'revision-old',
        evaluatedIndexGeneration: 'generation-old',
        evaluatedRuleSetVersion: 1,
        ruleId: 'rule-a',
        ruleVersion: 1,
        queryVersion: 1,
        decision: 'exclude',
        runId: 'run-old',
        decidedAtMs: 20,
      },
    };
    const loadDecision = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValueOnce(staleDecision);
    const { rerender } = render(<EntryRuleDecision entryId="entry-a" loadDecision={loadDecision} />);
    rerender(<EntryRuleDecision entryId="entry-b" loadDecision={loadDecision} />);

    expect(await screen.findByText('规则结论已过期')).toBeInTheDocument();
    await act(async () => first.resolve({ status: 'unevaluated', entryId: 'entry-a' }));
    expect(screen.queryByText('未评估')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '查看规则状态：规则结论已过期' }));
    expect(await screen.findByText('旧结论已过期')).toBeInTheDocument();
    expect(screen.getByText(/旧结论不能作为当前过滤依据/)).toBeInTheDocument();
  });
});
