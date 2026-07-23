import type {
  EvaluatedRule,
  RuleEvaluationItem,
  RuleEvaluationPreviewResponse,
  RuleEvaluationRun,
  RuleEvaluationTarget,
} from '@agent-collab/contracts';
import { EyeIcon, PlayIcon, RotateCcwIcon } from 'lucide-react';
import { useRef, useState, type ReactElement } from 'react';

import {
  applyRuleEvaluation as applyRuleEvaluationAction,
  previewRuleEvaluation as previewRuleEvaluationAction,
} from '@/actions/rule';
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
import { ScrollArea } from '@/components/ui/scroll-area';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';

type PreviewData = RuleEvaluationPreviewResponse['data'];

export type RuleEvaluationPreviewDialogProps = {
  target: RuleEvaluationTarget;
  preview?: typeof previewRuleEvaluationAction;
  apply?: typeof applyRuleEvaluationAction;
  createIdempotencyKey?: () => string;
  onApplied?: (run: RuleEvaluationRun) => void;
  triggerLabel?: string;
};

export function RuleEvaluationPreviewDialog({
  target,
  preview = previewRuleEvaluationAction,
  apply = applyRuleEvaluationAction,
  createIdempotencyKey = () => crypto.randomUUID(),
  onApplied,
  triggerLabel = '预览规则',
}: RuleEvaluationPreviewDialogProps): ReactElement {
  const [open, setOpen] = useState(false);
  const [previewData, setPreviewData] = useState<PreviewData | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [run, setRun] = useState<RuleEvaluationRun | null>(null);
  const requestVersionRef = useRef(0);

  const load = async (cursor?: string): Promise<void> => {
    const version = ++requestVersionRef.current;
    if (cursor === undefined) setLoading(true);
    else setLoadingMore(true);
    setFailure(null);
    try {
      const page = await preview({
        target,
        limit: 20,
        ...(cursor === undefined ? {} : { cursor }),
      });
      if (version !== requestVersionRef.current) return;
      if (cursor === undefined || previewData === null) {
        setPreviewData(page);
      } else {
        if (
          previewData.inputSnapshotHash !== page.inputSnapshotHash ||
          previewData.ruleSetVersion !== page.ruleSetVersion ||
          previewData.indexGeneration !== page.indexGeneration
        ) {
          throw new Error('Rule preview pages do not share one input snapshot');
        }
        const known = new Set(previewData.items.map((item) => item.entryId));
        setPreviewData({
          ...page,
          items: [...previewData.items, ...page.items.filter((item) => !known.has(item.entryId))],
        });
      }
    } catch (error) {
      if (version === requestVersionRef.current) setFailure(definitionErrorMessage(error));
    } finally {
      if (version === requestVersionRef.current) {
        setLoading(false);
        setLoadingMore(false);
      }
    }
  };

  const confirmApply = async (): Promise<void> => {
    if (applying || previewData === null) return;
    setApplying(true);
    setFailure(null);
    try {
      const result = await apply({
        target,
        idempotencyKey: createIdempotencyKey(),
        ...(run?.status === 'failed' ? { retryOfRunId: run.id } : {}),
      });
      setRun(result.run);
      onApplied?.(result.run);
    } catch (error) {
      setFailure(definitionErrorMessage(error));
    } finally {
      setApplying(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && applying) return;
        setOpen(nextOpen);
        if (nextOpen) {
          setPreviewData(null);
          setRun(null);
          void load();
        } else {
          requestVersionRef.current += 1;
        }
      }}
    >
      <DialogTrigger asChild>
        <Button aria-label={triggerLabel} variant="outline">
          <EyeIcon aria-hidden="true" data-icon="inline-start" />
          {triggerLabel}
        </Button>
      </DialogTrigger>
      <DialogContent
        className="sm:max-w-3xl"
        onEscapeKeyDown={(event) => {
          if (applying) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (applying) event.preventDefault();
        }}
        showCloseButton={!applying}
      >
        <DialogHeader>
          <DialogTitle>规则评估预览</DialogTitle>
          <DialogDescription>预览不写入任何决策；确认时会重新读取当前规则、修订、状态、标签和索引。</DialogDescription>
        </DialogHeader>

        {failure === null ? null : (
          <Alert variant="destructive">
            <AlertTitle>规则评估失败</AlertTitle>
            <AlertDescription>{failure}</AlertDescription>
            <Button className="mt-2" disabled={applying} onClick={() => void load()} size="sm" variant="outline">
              <RotateCcwIcon aria-hidden="true" data-icon="inline-start" />
              重新预览
            </Button>
          </Alert>
        )}
        {run === null ? null : (
          <Alert variant={run.status === 'failed' ? 'destructive' : 'default'}>
            <AlertTitle>{run.status === 'succeeded' ? '评估已提交' : '评估失败并已留档'}</AlertTitle>
            <AlertDescription>
              运行 {run.id}
              {run.status === 'failed' ? `：${run.error.message}` : `，命中 ${run.matchedCount} 篇。`}
            </AlertDescription>
          </Alert>
        )}

        {loading && previewData === null ? (
          <div aria-label="正在计算规则预览" aria-live="polite" className="flex flex-col gap-3" role="status">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-44 w-full" />
          </div>
        ) : previewData === null ? null : (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-2">
              <Badge variant="outline">候选 {previewData.candidateCount}</Badge>
              <Badge variant="secondary">保留 {previewData.keepCount}</Badge>
              <Badge variant="destructive">排除 {previewData.excludeCount}</Badge>
              <Badge variant="outline">未命中 {previewData.unmatchedCount}</Badge>
              <Badge variant="outline">规则集 v{previewData.ruleSetVersion}</Badge>
            </div>
            <ScrollArea className="h-80 rounded-lg border">
              <div className="flex flex-col p-3">
                {previewData.items.map((item, index) => (
                  <div className="flex flex-col gap-2 py-3" key={item.entryId}>
                    {index === 0 ? null : <Separator />}
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium">{item.entryId}</span>
                      <Badge variant={item.status === 'matched' ? 'secondary' : 'outline'}>
                        {item.status === 'matched' ? (item.decision === 'keep' ? '将保留' : '将排除') : '未命中'}
                      </Badge>
                    </div>
                    <div className="flex flex-col gap-1">
                      {item.evaluatedRules.map((evaluated) => (
                        <EvaluatedRuleRow evaluated={evaluated} key={evaluated.ruleId} />
                      ))}
                    </div>
                    <p className="text-muted-foreground">
                      修订 {shortIdentity(item.evaluatedRevisionId)} · 索引{' '}
                      {shortIdentity(item.evaluatedIndexGeneration)}
                    </p>
                  </div>
                ))}
              </div>
            </ScrollArea>
            {previewData.nextCursor === null ? null : (
              <Button
                disabled={loadingMore || applying}
                onClick={() => void load(previewData.nextCursor ?? undefined)}
                variant="outline"
              >
                {loadingMore ? <Spinner data-icon="inline-start" /> : null}
                加载更多解释
              </Button>
            )}
          </div>
        )}

        <DialogFooter>
          <Button disabled={applying} onClick={() => setOpen(false)} variant="outline">
            关闭
          </Button>
          <Button
            disabled={applying || previewData === null || run?.status === 'succeeded'}
            onClick={() => void confirmApply()}
          >
            {applying ? <Spinner data-icon="inline-start" /> : <PlayIcon aria-hidden="true" data-icon="inline-start" />}
            {run?.status === 'failed' ? '使用新幂等键重试' : '重新求值并应用'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EvaluatedRuleRow({ evaluated }: { evaluated: EvaluatedRule }): ReactElement {
  const textTrace = evaluated.queryTrace.text;
  const filterTrace = evaluated.queryTrace.filter;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Badge variant={evaluated.matched ? 'secondary' : 'outline'}>
        {evaluated.priority}. {evaluated.name}
      </Badge>
      <span className="text-muted-foreground">
        {evaluated.matched ? '匹配' : '不匹配'}
        {textTrace === null ? '' : ` · 文本${textTrace.matched ? '命中' : '未命中'}`}
        {filterTrace === null ? '' : ` · 过滤${filterTrace.matched ? '通过' : '未通过'}`}
      </span>
    </div>
  );
}

export function ruleEvaluationItemLabel(item: RuleEvaluationItem): string {
  if (item.status === 'unmatched') return '未命中';
  return item.decision === 'keep' ? '保留' : '排除';
}

function shortIdentity(value: string): string {
  return value.length <= 12 ? value : `${value.slice(0, 12)}…`;
}
