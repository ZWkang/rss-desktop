import type { RuleEvaluationItem, RuleEvaluationRun, RuleEvaluationRunDetailResponse } from '@agent-collab/contracts';
import { HistoryIcon, RotateCcwIcon } from 'lucide-react';
import { useRef, useState, type ReactElement } from 'react';

import {
  applyRuleEvaluation as applyRuleEvaluationAction,
  getRuleEvaluationRun as getRuleEvaluationRunAction,
  listRuleEvaluationRuns as listRuleEvaluationRunsAction,
} from '@/actions/rule';
import { ruleEvaluationItemLabel } from '@/components/rule-evaluation-preview-dialog';
import { definitionErrorMessage } from '@/components/rule-component-utils';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';

type Detail = RuleEvaluationRunDetailResponse['data'];
const historyTimeFormatter = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'short',
  timeStyle: 'short',
});

export type RuleEvaluationHistoryDialogProps = {
  listRuns?: typeof listRuleEvaluationRunsAction;
  getRun?: typeof getRuleEvaluationRunAction;
  replay?: typeof applyRuleEvaluationAction;
  createIdempotencyKey?: () => string;
};

export function RuleEvaluationHistoryDialog({
  listRuns = listRuleEvaluationRunsAction,
  getRun = getRuleEvaluationRunAction,
  replay = applyRuleEvaluationAction,
  createIdempotencyKey = () => crypto.randomUUID(),
}: RuleEvaluationHistoryDialogProps): ReactElement {
  const [open, setOpen] = useState(false);
  const [runs, setRuns] = useState<RuleEvaluationRun[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [selected, setSelected] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadingDetailId, setLoadingDetailId] = useState<string | null>(null);
  const [replaying, setReplaying] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const requestVersionRef = useRef(0);

  const load = async (cursor?: string): Promise<void> => {
    const version = ++requestVersionRef.current;
    if (cursor === undefined) setLoading(true);
    else setLoadingMore(true);
    setFailure(null);
    try {
      const page = await listRuns({ limit: 20, ...(cursor === undefined ? {} : { cursor }) });
      if (version !== requestVersionRef.current) return;
      setRuns((current) => {
        if (cursor === undefined || current === null) return page.runs;
        const known = new Set(current.map((run) => run.id));
        return [...current, ...page.runs.filter((run) => !known.has(run.id))];
      });
      setNextCursor(page.nextCursor);
    } catch (error) {
      if (version === requestVersionRef.current) setFailure(definitionErrorMessage(error));
    } finally {
      if (version === requestVersionRef.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  };

  const loadDetail = async (run: RuleEvaluationRun): Promise<void> => {
    const version = ++requestVersionRef.current;
    setLoadingDetailId(run.id);
    setFailure(null);
    try {
      const detail = await getRun(run.id);
      if (version === requestVersionRef.current) setSelected(detail);
    } catch (error) {
      if (version === requestVersionRef.current) setFailure(definitionErrorMessage(error));
    } finally {
      if (version === requestVersionRef.current) setLoadingDetailId(null);
    }
  };

  const retry = async (): Promise<void> => {
    if (selected?.run.status !== 'failed' || replaying) return;
    setReplaying(true);
    setFailure(null);
    try {
      const result = await replay({
        target: selected.run.target,
        idempotencyKey: createIdempotencyKey(),
        retryOfRunId: selected.run.id,
      });
      setRuns((current) => [result.run, ...(current ?? []).filter((run) => run.id !== result.run.id)]);
      setSelected({ run: result.run, items: [] });
    } catch (error) {
      setFailure(definitionErrorMessage(error));
    } finally {
      setReplaying(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && replaying) return;
        setOpen(nextOpen);
        if (nextOpen) {
          setRuns(null);
          setSelected(null);
          void load();
        } else {
          requestVersionRef.current += 1;
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline">
          <HistoryIcon aria-hidden="true" data-icon="inline-start" />
          评估历史
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-4xl" showCloseButton={!replaying}>
        <DialogHeader>
          <DialogTitle>规则评估历史</DialogTitle>
          <DialogDescription>运行与逐文章解释是追加式审计；失败运行可使用新幂等键显式重试。</DialogDescription>
        </DialogHeader>
        {failure === null ? null : (
          <Alert variant="destructive">
            <AlertTitle>无法读取规则历史</AlertTitle>
            <AlertDescription>{failure}</AlertDescription>
            <Button className="mt-2" disabled={replaying} onClick={() => void load()} size="sm" variant="outline">
              <RotateCcwIcon aria-hidden="true" data-icon="inline-start" />
              重试
            </Button>
          </Alert>
        )}

        {loading && runs === null ? (
          <div aria-label="正在读取规则历史" aria-live="polite" className="flex flex-col gap-3" role="status">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : runs?.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <HistoryIcon aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>还没有评估历史</EmptyTitle>
              <EmptyDescription>预览不会创建运行；应用或自动评估后才会出现审计。</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            <ScrollArea className="h-96 rounded-lg border">
              <div className="flex flex-col p-3">
                {runs?.map((run, index) => (
                  <div className="flex flex-col gap-2 py-3" key={run.id}>
                    {index === 0 ? null : <Separator />}
                    <div className="flex items-center justify-between gap-2">
                      <Button
                        disabled={loadingDetailId !== null || replaying}
                        onClick={() => void loadDetail(run)}
                        variant="ghost"
                      >
                        {loadingDetailId === run.id ? <Spinner data-icon="inline-start" /> : null}
                        {run.id}
                      </Button>
                      <Badge variant={run.status === 'failed' ? 'destructive' : 'secondary'}>
                        {run.status === 'failed' ? '失败' : '成功'}
                      </Badge>
                    </div>
                    <p className="text-muted-foreground">
                      {triggerLabel(run.trigger)} · {formatTime(run.completedAtMs)}
                    </p>
                  </div>
                ))}
                {nextCursor === null ? null : (
                  <Button disabled={loadingMore || replaying} onClick={() => void load(nextCursor)} variant="outline">
                    {loadingMore ? <Spinner data-icon="inline-start" /> : null}
                    加载更早运行
                  </Button>
                )}
              </div>
            </ScrollArea>
            <ScrollArea className="h-96 rounded-lg border">
              {selected === null ? (
                <div className="p-4 text-muted-foreground">选择一次运行查看完整结果。</div>
              ) : (
                <div className="flex flex-col gap-3 p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={selected.run.status === 'failed' ? 'destructive' : 'secondary'}>
                      {selected.run.status === 'failed' ? '失败' : '成功'}
                    </Badge>
                    <Badge variant="outline">规则集 v{selected.run.ruleSetVersion}</Badge>
                  </div>
                  {selected.run.status === 'failed' ? (
                    <>
                      <Alert variant="destructive">
                        <AlertTitle>{selected.run.error.code}</AlertTitle>
                        <AlertDescription>{selected.run.error.message}</AlertDescription>
                      </Alert>
                      <Button disabled={replaying} onClick={() => void retry()}>
                        {replaying ? (
                          <Spinner data-icon="inline-start" />
                        ) : (
                          <RotateCcwIcon aria-hidden="true" data-icon="inline-start" />
                        )}
                        使用新幂等键重试
                      </Button>
                    </>
                  ) : (
                    <>
                      <p>
                        候选 {selected.run.candidateCount} · 命中 {selected.run.matchedCount} · 未命中{' '}
                        {selected.run.unmatchedCount}
                      </p>
                      <div className="flex flex-col gap-2">
                        {selected.items.map((item) => (
                          <HistoryItem item={item} key={item.entryId} />
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}
            </ScrollArea>
          </div>
        )}
        <DialogFooter>
          <Button disabled={replaying} onClick={() => setOpen(false)} variant="outline">
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function HistoryItem({ item }: { item: RuleEvaluationItem }): ReactElement {
  return (
    <div className="flex items-center justify-between gap-2 rounded-lg border p-2">
      <span className="truncate">{item.entryId}</span>
      <Badge variant={item.status === 'matched' ? 'secondary' : 'outline'}>{ruleEvaluationItemLabel(item)}</Badge>
    </div>
  );
}

function triggerLabel(trigger: RuleEvaluationRun['trigger']): string {
  if (trigger === 'feed-change') return 'Feed 变化';
  if (trigger === 'manual-apply') return '手动应用';
  return '历史重放';
}

function formatTime(value: number): string {
  return historyTimeFormatter.format(value);
}
