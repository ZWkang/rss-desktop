import type { FeedDefaultTagBackfillPreviewResponse, FeedDefaultTagBackfillResponse } from '@agent-collab/contracts';
import { HistoryIcon, RotateCcwIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';

import {
  confirmFeedDefaultTagBackfill as confirmAction,
  previewFeedDefaultTagBackfill as previewAction,
} from '@/actions/tag';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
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
import { Spinner } from '@/components/ui/spinner';
import { tagErrorMessage } from '@/components/tag-component-utils';

export type FeedDefaultTagBackfillDialogProps = {
  feedId: string;
  tagIds: readonly string[];
  trigger?: ReactElement;
  preview?: typeof previewAction;
  confirm?: typeof confirmAction;
  onConfirmed?: (result: FeedDefaultTagBackfillResponse['data']) => void;
};

export function FeedDefaultTagBackfillDialog({
  feedId,
  tagIds,
  trigger,
  preview = previewAction,
  confirm = confirmAction,
  onConfirmed,
}: FeedDefaultTagBackfillDialogProps): ReactElement {
  const [open, setOpen] = useState(false);
  const [plan, setPlan] = useState<FeedDefaultTagBackfillPreviewResponse['data'] | null>(null);
  const [result, setResult] = useState<FeedDefaultTagBackfillResponse['data'] | null>(null);
  const [loading, setLoading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [failureStage, setFailureStage] = useState<'preview' | 'confirm' | null>(null);
  const requestVersionRef = useRef(0);
  const activeIdentityRef = useRef('');
  const tagIdsKey = JSON.stringify([...tagIds].sort());
  const requestedTagIds = useMemo(() => [...tagIds].sort(), [tagIdsKey]);
  const identity = JSON.stringify([feedId, requestedTagIds]);

  const loadPreview = useCallback(async (): Promise<void> => {
    const version = ++requestVersionRef.current;
    setLoading(true);
    setFailure(null);
    setFailureStage(null);
    try {
      const confirmed = await preview(feedId, { tagIds: requestedTagIds });
      if (version === requestVersionRef.current) setPlan(confirmed);
    } catch (error) {
      if (version === requestVersionRef.current) {
        setFailure(tagErrorMessage(error));
        setFailureStage('preview');
      }
    } finally {
      if (version === requestVersionRef.current) setLoading(false);
    }
  }, [feedId, preview, requestedTagIds]);

  useEffect(() => {
    if (!open) return;
    if (activeIdentityRef.current !== identity) {
      activeIdentityRef.current = identity;
      setPlan(null);
      setResult(null);
      setConfirming(false);
    }
    void loadPreview();
    return () => {
      requestVersionRef.current += 1;
    };
  }, [identity, loadPreview, open]);

  const submit = async (): Promise<void> => {
    if (plan === null || confirming) return;
    const version = ++requestVersionRef.current;
    setConfirming(true);
    setFailure(null);
    setFailureStage(null);
    try {
      const confirmed = await confirm(feedId, { tagIds: requestedTagIds });
      if (version !== requestVersionRef.current) return;
      setResult(confirmed);
      onConfirmed?.(confirmed);
    } catch (error) {
      if (version === requestVersionRef.current) {
        setFailure(tagErrorMessage(error));
        setFailureStage('confirm');
      }
    } finally {
      if (version === requestVersionRef.current) setConfirming(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && confirming) return;
        if (nextOpen) {
          setPlan(null);
          setResult(null);
        }
        setOpen(nextOpen);
        if (!nextOpen) {
          requestVersionRef.current += 1;
        }
      }}
    >
      <DialogTrigger asChild>
        {trigger ?? (
          <Button disabled={tagIds.length === 0} variant="outline">
            <HistoryIcon />
            回填历史文章
          </Button>
        )}
      </DialogTrigger>
      <DialogContent
        onEscapeKeyDown={(event) => {
          if (confirming) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (confirming) event.preventDefault();
        }}
        showCloseButton={!confirming}
      >
        <DialogHeader>
          <DialogTitle>回填历史文章</DialogTitle>
          <DialogDescription>预览不会写入数据；确认时会重新验证这些标签仍是当前 Feed 的默认标签。</DialogDescription>
        </DialogHeader>
        {failure !== null ? (
          <Alert variant="destructive">
            <AlertTitle>{failureStage === 'confirm' ? '历史回填失败' : '历史回填预览失败'}</AlertTitle>
            <AlertDescription>{failure}</AlertDescription>
            {failureStage === 'preview' ? (
              <Button className="mt-2" onClick={() => void loadPreview()} size="sm" variant="outline">
                <RotateCcwIcon />
                重试预览
              </Button>
            ) : null}
          </Alert>
        ) : null}
        {loading && plan === null ? (
          <div className="flex min-h-24 items-center justify-center gap-2 text-muted-foreground">
            <Spinner />
            正在计算回填预览
          </div>
        ) : plan !== null ? (
          <dl className="grid grid-cols-2 gap-2 rounded-lg border p-4">
            <div>
              <dt className="text-muted-foreground">候选文章</dt>
              <dd className="mt-1 text-lg font-medium">{plan.candidateEntryCount}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">待新增关系</dt>
              <dd className="mt-1 text-lg font-medium">{plan.candidateAssignmentCount}</dd>
            </div>
          </dl>
        ) : null}
        {result !== null ? (
          <Alert>
            <AlertTitle>历史回填完成</AlertTitle>
            <AlertDescription>
              已影响 {result.affectedEntryCount} 篇文章，新增 {result.affectedAssignmentCount} 条标签关系。
            </AlertDescription>
          </Alert>
        ) : null}
        <DialogFooter>
          <Button disabled={plan === null || confirming || result !== null} onClick={() => void submit()}>
            {confirming ? <Spinner /> : null}
            确认回填
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
