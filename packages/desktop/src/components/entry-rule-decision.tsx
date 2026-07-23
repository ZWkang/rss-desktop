import type { RuleDecisionStatus } from '@agent-collab/contracts';
import { InfoIcon, RotateCcwIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';

import { getEntryRuleDecision as getEntryRuleDecisionAction } from '@/actions/rule';
import { definitionErrorMessage } from '@/components/rule-component-utils';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';

export type EntryRuleDecisionProps = {
  entryId: string;
  loadDecision?: typeof getEntryRuleDecisionAction;
};

export function EntryRuleDecision({
  entryId,
  loadDecision = getEntryRuleDecisionAction,
}: EntryRuleDecisionProps): ReactElement {
  const [status, setStatus] = useState<RuleDecisionStatus | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const requestVersionRef = useRef(0);

  const load = useCallback(async (): Promise<void> => {
    const version = ++requestVersionRef.current;
    setLoading(true);
    setFailure(null);
    try {
      const nextStatus = await loadDecision(entryId);
      if (version === requestVersionRef.current) setStatus(nextStatus);
    } catch (error) {
      if (version === requestVersionRef.current) setFailure(definitionErrorMessage(error));
    } finally {
      if (version === requestVersionRef.current) setLoading(false);
    }
  }, [entryId, loadDecision]);

  useEffect(() => {
    setStatus(null);
    void load();
    return () => {
      requestVersionRef.current += 1;
    };
  }, [load]);

  if (loading && status === null) {
    return <Skeleton aria-label="正在读取规则结论" aria-live="polite" className="h-6 w-20" role="status" />;
  }
  if (failure !== null) {
    return (
      <Alert variant="destructive">
        <AlertTitle>规则状态读取失败</AlertTitle>
        <AlertDescription>{failure}</AlertDescription>
        <Button className="mt-2" onClick={() => void load()} size="sm" variant="outline">
          <RotateCcwIcon aria-hidden="true" data-icon="inline-start" />
          重试
        </Button>
      </Alert>
    );
  }
  if (status === null || status.status === 'unevaluated') {
    return <Badge variant="outline">未评估</Badge>;
  }

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button aria-label={`查看规则状态：${statusLabel(status)}`} size="sm" variant="ghost">
          <Badge variant={statusVariant(status)}>{statusLabel(status)}</Badge>
          <InfoIcon aria-hidden="true" data-icon="inline-end" />
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>文章规则状态</DialogTitle>
          <DialogDescription>规则结论是独立派生事实，不会自动修改阅读状态或隐藏文章。</DialogDescription>
        </DialogHeader>
        <DecisionDetail status={status} />
      </DialogContent>
    </Dialog>
  );
}

function DecisionDetail({ status }: { status: Exclude<RuleDecisionStatus, { status: 'unevaluated' }> }): ReactElement {
  if (status.status === 'pending') {
    return (
      <Alert>
        <AlertTitle>等待当前索引</AlertTitle>
        <AlertDescription>修订 {status.revisionId} 已入队，索引发布后会自动评估。</AlertDescription>
      </Alert>
    );
  }
  if (status.status === 'failed') {
    return (
      <Alert variant="destructive">
        <AlertTitle>{status.code}</AlertTitle>
        <AlertDescription>
          {status.message}（运行 {status.runId}）
        </AlertDescription>
      </Alert>
    );
  }
  if (status.status === 'unmatched') {
    return (
      <Alert>
        <AlertTitle>没有规则匹配</AlertTitle>
        <AlertDescription>最近成功运行 {status.runId} 没有形成保留或排除结论。</AlertDescription>
      </Alert>
    );
  }
  const decision = status.decision;
  return (
    <div className="flex flex-col gap-3">
      {status.status === 'stale' ? (
        <Alert variant="destructive">
          <AlertTitle>旧结论已过期</AlertTitle>
          <AlertDescription>修订、索引或规则集已经变化，旧结论不能作为当前过滤依据。</AlertDescription>
        </Alert>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Badge variant={decision.decision === 'keep' ? 'secondary' : 'destructive'}>
          {decision.decision === 'keep' ? '保留' : '排除'}
        </Badge>
        <Badge variant="outline">规则 {decision.ruleId}</Badge>
        <Badge variant="outline">规则 v{decision.ruleVersion}</Badge>
        <Badge variant="outline">规则集 v{decision.evaluatedRuleSetVersion}</Badge>
      </div>
      <p className="text-muted-foreground">
        运行 {decision.runId} · 修订 {decision.evaluatedRevisionId} · 索引 {decision.evaluatedIndexGeneration}
      </p>
    </div>
  );
}

function statusLabel(status: RuleDecisionStatus): string {
  if (status.status === 'pending') return '规则待评估';
  if (status.status === 'failed') return '规则失败';
  if (status.status === 'unmatched') return '无规则命中';
  if (status.status === 'stale') return '规则结论已过期';
  if (status.status === 'current') return status.decision.decision === 'keep' ? '规则保留' : '规则排除';
  return '未评估';
}

function statusVariant(
  status: Exclude<RuleDecisionStatus, { status: 'unevaluated' }>,
): 'destructive' | 'outline' | 'secondary' {
  if (status.status === 'failed' || status.status === 'stale') return 'destructive';
  if (status.status === 'current') {
    return status.decision.decision === 'exclude' ? 'destructive' : 'secondary';
  }
  return 'outline';
}
