import type {
  EntryRevisionDetail,
  EntryRevisionDiff,
  EntryRevisionDiffSegment,
  EntryRevisionPage,
  EntryRevisionSummary,
} from '@agent-collab/contracts';
import { AlertCircleIcon, ExternalLinkIcon, GitCompareArrowsIcon, HistoryIcon, RotateCcwIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  getEntryRevision as getEntryRevisionAction,
  listEntryRevisions as listEntryRevisionsAction,
} from '@/actions/revision';
import { openExternalLink } from '@/actions/shell';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/utils/tailwind';

type RevisionListLoader = typeof listEntryRevisionsAction;
type RevisionDetailLoader = typeof getEntryRevisionAction;
type ExternalLinkOpener = typeof openExternalLink;

export type RevisionHistoryMountContract = {
  revisionCount: number;
  currentRevision: EntryRevisionSummary | null;
  onOpenRevisionHistory: () => void;
};

export type RevisionHistoryDialogProps = {
  entryId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  listRevisions?: RevisionListLoader;
  getRevision?: RevisionDetailLoader;
  openExternal?: ExternalLinkOpener;
};

type ListFailure = {
  cursor: string | null;
  message: string;
};

const FIELD_LABELS: Record<EntryRevisionDiff['field'], string> = {
  url: '原文链接',
  title: '标题',
  author: '作者',
  summary: '摘要',
  'published-at': '发布时间',
  body: '正文',
};

export function RevisionHistoryDialog({
  entryId,
  open,
  onOpenChange,
  listRevisions = listEntryRevisionsAction,
  getRevision = getEntryRevisionAction,
  openExternal = openExternalLink,
}: RevisionHistoryDialogProps) {
  const [page, setPage] = useState<EntryRevisionPage | null>(null);
  const [selectedRevisionId, setSelectedRevisionId] = useState<string | null>(null);
  const [detail, setDetail] = useState<EntryRevisionDetail | null>(null);
  const [listLoading, setListLoading] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [listFailure, setListFailure] = useState<ListFailure | null>(null);
  const [detailFailure, setDetailFailure] = useState<string | null>(null);
  const [externalFailure, setExternalFailure] = useState<string | null>(null);
  const [listReloadToken, setListReloadToken] = useState(0);
  const [detailReloadToken, setDetailReloadToken] = useState(0);

  const openRef = useRef(open);
  const entryIdRef = useRef(entryId);
  const activeEntryIdRef = useRef<string | null>(null);
  const activeDetailKeyRef = useRef<string | null>(null);
  const listRequestIdRef = useRef(0);
  const detailRequestIdRef = useRef(0);
  const confirmedPageRef = useRef<EntryRevisionPage | null>(null);
  openRef.current = open;
  entryIdRef.current = entryId;

  const loadPage = useCallback(
    async (targetEntryId: string, cursor: string | null): Promise<void> => {
      const requestId = ++listRequestIdRef.current;
      setListLoading(true);
      setListFailure(null);
      try {
        const nextPage = await listRevisions(targetEntryId, {
          limit: 20,
          ...(cursor === null ? {} : { cursor }),
        });
        if (requestId !== listRequestIdRef.current || !openRef.current || entryIdRef.current !== targetEntryId) {
          return;
        }

        const mergedPage =
          cursor === null || confirmedPageRef.current === null
            ? nextPage
            : {
                revisions: [...confirmedPageRef.current.revisions, ...nextPage.revisions],
                nextCursor: nextPage.nextCursor,
              };
        confirmedPageRef.current = mergedPage;
        setPage(mergedPage);
        setSelectedRevisionId((currentId) =>
          currentId !== null && mergedPage.revisions.some((revision) => revision.id === currentId)
            ? currentId
            : (mergedPage.revisions[0]?.id ?? null),
        );
      } catch (error) {
        if (requestId === listRequestIdRef.current && openRef.current && entryIdRef.current === targetEntryId) {
          setListFailure({ cursor, message: errorMessage(error) });
        }
      } finally {
        if (requestId === listRequestIdRef.current) setListLoading(false);
      }
    },
    [listRevisions],
  );

  useEffect(() => {
    listRequestIdRef.current += 1;
    detailRequestIdRef.current += 1;
    if (!open || entryId === null) {
      setListLoading(false);
      setDetailLoading(false);
      return;
    }

    if (activeEntryIdRef.current !== entryId) {
      activeEntryIdRef.current = entryId;
      activeDetailKeyRef.current = null;
      confirmedPageRef.current = null;
      setPage(null);
      setSelectedRevisionId(null);
      setDetail(null);
      setListFailure(null);
      setDetailFailure(null);
      setExternalFailure(null);
    }
    void loadPage(entryId, null);

    return () => {
      listRequestIdRef.current += 1;
      detailRequestIdRef.current += 1;
    };
  }, [entryId, listReloadToken, loadPage, open]);

  useEffect(() => {
    detailRequestIdRef.current += 1;
    if (!open || entryId === null || selectedRevisionId === null) {
      setDetailLoading(false);
      return;
    }

    const detailKey = `${entryId}\0${selectedRevisionId}`;
    if (activeDetailKeyRef.current !== detailKey) {
      activeDetailKeyRef.current = detailKey;
      setDetail(null);
      setExternalFailure(null);
    }
    setDetailFailure(null);
    setDetailLoading(true);
    const requestId = detailRequestIdRef.current;

    void getRevision(entryId, selectedRevisionId)
      .then((nextDetail) => {
        if (requestId === detailRequestIdRef.current && openRef.current && entryIdRef.current === entryId) {
          setDetail(nextDetail);
        }
      })
      .catch((error: unknown) => {
        if (requestId === detailRequestIdRef.current && openRef.current && entryIdRef.current === entryId) {
          setDetailFailure(errorMessage(error));
        }
      })
      .finally(() => {
        if (requestId === detailRequestIdRef.current) setDetailLoading(false);
      });

    return () => {
      detailRequestIdRef.current += 1;
    };
  }, [detailReloadToken, entryId, getRevision, open, selectedRevisionId]);

  const retryList = () => {
    if (entryId === null || listFailure === null) return;
    if (listFailure.cursor === null) {
      setListReloadToken((value) => value + 1);
      return;
    }
    void loadPage(entryId, listFailure.cursor);
  };

  const openOriginal = async () => {
    const url = detail?.revision.url;
    if (url === null || url === undefined) return;
    setExternalFailure(null);
    try {
      await openExternal(url);
    } catch (error) {
      setExternalFailure(errorMessage(error));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="h-[min(44rem,calc(100vh-2rem))] grid-rows-[auto_minmax(0,1fr)] gap-3 overflow-hidden overscroll-contain p-0 sm:max-w-[min(70rem,calc(100%-2rem))]">
        <DialogHeader className="border-b px-5 py-4 pr-12">
          <DialogTitle className="flex items-center gap-2 text-base">
            <HistoryIcon aria-hidden="true" className="size-4 text-muted-foreground" />
            修订历史
          </DialogTitle>
          <DialogDescription>
            按本地发现顺序查看 Feed 文章的已确认版本；每个版本默认与直接前一版本比较。
          </DialogDescription>
        </DialogHeader>

        {entryId === null ? (
          <Empty className="m-5 border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <HistoryIcon aria-hidden="true" />
              </EmptyMedia>
              <EmptyTitle>尚未选择文章</EmptyTitle>
              <EmptyDescription>选择一篇文章后才能查看它的修订历史。</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="grid min-h-0 grid-cols-1 md:grid-cols-[17rem_minmax(0,1fr)]">
            <aside className="flex min-h-0 flex-col border-b md:border-r md:border-b-0">
              <div className="flex h-10 shrink-0 items-center justify-between border-b px-3">
                <span className="font-medium">版本</span>
                <span aria-live="polite" className="flex items-center gap-1 text-muted-foreground">
                  {listLoading && page !== null ? <Spinner className="size-3" /> : null}
                  {page === null ? '—' : `已加载 ${page.revisions.length}`}
                </span>
              </div>
              <ScrollArea className="min-h-0 flex-1">
                <RevisionList
                  page={page}
                  loading={listLoading}
                  selectedRevisionId={selectedRevisionId}
                  onSelect={setSelectedRevisionId}
                />
                {listFailure !== null ? (
                  <Alert variant="destructive" className="m-3 w-auto">
                    <AlertCircleIcon aria-hidden="true" />
                    <AlertTitle>版本列表读取失败</AlertTitle>
                    <AlertDescription className="break-words">{listFailure.message}</AlertDescription>
                    <Button className="mt-2" size="sm" variant="outline" onClick={retryList}>
                      <RotateCcwIcon aria-hidden="true" />
                      重试
                    </Button>
                  </Alert>
                ) : null}
                {page?.nextCursor !== null && page?.nextCursor !== undefined && listFailure === null ? (
                  <div className="p-3 pt-0">
                    <Button
                      className="w-full"
                      disabled={listLoading}
                      size="sm"
                      variant="outline"
                      onClick={() => void loadPage(entryId, page.nextCursor)}
                    >
                      {listLoading ? <Spinner /> : null}
                      加载更早版本
                    </Button>
                  </div>
                ) : null}
              </ScrollArea>
            </aside>

            <section className="flex min-h-0 flex-col">
              <RevisionDetailPanel
                detail={detail}
                loading={detailLoading}
                failure={detailFailure}
                externalFailure={externalFailure}
                onRetry={() => setDetailReloadToken((value) => value + 1)}
                onOpenOriginal={() => void openOriginal()}
              />
            </section>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function RevisionList({
  page,
  loading,
  selectedRevisionId,
  onSelect,
}: {
  page: EntryRevisionPage | null;
  loading: boolean;
  selectedRevisionId: string | null;
  onSelect: (revisionId: string) => void;
}) {
  if (page === null && loading) {
    return (
      <div aria-label="正在加载版本列表" aria-live="polite" className="space-y-2 p-3" role="status">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
      </div>
    );
  }
  if (page !== null && page.revisions.length === 0) {
    return (
      <Empty className="min-h-56">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <HistoryIcon aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle>还没有修订记录</EmptyTitle>
          <EmptyDescription>这篇文章尚未生成可查看的版本。</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  if (page === null) return null;

  return (
    <div aria-label="版本列表" className="space-y-1 p-2" role="list">
      {page.revisions.map((revision) => (
        <div key={revision.id} role="listitem">
          <button
            aria-label={`查看版本 ${revision.sequenceNo}`}
            aria-pressed={selectedRevisionId === revision.id}
            className={cn(
              'w-full touch-manipulation rounded-lg border border-transparent px-3 py-2.5 text-left outline-none',
              'hover:bg-muted focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30',
              selectedRevisionId === revision.id && 'border-border bg-muted',
            )}
            onClick={() => onSelect(revision.id)}
            type="button"
          >
            <span className="flex items-center justify-between gap-2">
              <span className="font-medium tabular-nums">版本 {revision.sequenceNo}</span>
              {revision.isCurrent ? <Badge variant="secondary">当前</Badge> : null}
            </span>
            <span className="mt-1 flex items-center justify-between gap-2 text-[0.6875rem] text-muted-foreground">
              <span>Feed</span>
              <time className="tabular-nums" dateTime={new Date(revision.discoveredAtMs).toISOString()}>
                {formatTime(revision.discoveredAtMs)}
              </time>
            </span>
            {revision.sourceUpdatedAtMs !== null ? (
              <span className="mt-0.5 block text-[0.625rem] text-muted-foreground">
                来源更新 {formatTime(revision.sourceUpdatedAtMs)}
              </span>
            ) : null}
          </button>
        </div>
      ))}
    </div>
  );
}

function RevisionDetailPanel({
  detail,
  loading,
  failure,
  externalFailure,
  onRetry,
  onOpenOriginal,
}: {
  detail: EntryRevisionDetail | null;
  loading: boolean;
  failure: string | null;
  externalFailure: string | null;
  onRetry: () => void;
  onOpenOriginal: () => void;
}) {
  if (detail === null && loading) {
    return (
      <div aria-label="正在加载版本详情" aria-live="polite" className="space-y-4 p-5" role="status">
        <div className="space-y-2">
          <Skeleton className="h-5 w-2/5" />
          <Skeleton className="h-3 w-3/5" />
        </div>
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }
  if (detail === null && failure !== null) {
    return (
      <div className="p-5">
        <Alert variant="destructive">
          <AlertCircleIcon aria-hidden="true" />
          <AlertTitle>版本详情读取失败</AlertTitle>
          <AlertDescription className="break-words">{failure}</AlertDescription>
          <Button className="mt-2" size="sm" variant="outline" onClick={onRetry}>
            <RotateCcwIcon aria-hidden="true" />
            重试详情
          </Button>
        </Alert>
      </div>
    );
  }
  if (detail === null) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <GitCompareArrowsIcon aria-hidden="true" />
          </EmptyMedia>
          <EmptyTitle>选择一个版本</EmptyTitle>
          <EmptyDescription>选择左侧版本后查看快照和相对前一版本的差异。</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <>
      <div className="flex shrink-0 items-start justify-between gap-4 border-b px-5 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-sm font-medium tabular-nums">版本 {detail.revision.sequenceNo}</h3>
            {detail.revision.isCurrent ? <Badge variant="secondary">当前版本</Badge> : null}
            {loading ? <Spinner className="size-3" /> : null}
          </div>
          <p className="mt-0.5 text-muted-foreground">Feed · 本地发现 {formatTime(detail.revision.discoveredAtMs)}</p>
        </div>
        <Button disabled={detail.revision.url === null} size="sm" variant="outline" onClick={onOpenOriginal}>
          <ExternalLinkIcon aria-hidden="true" />
          打开此版本原文
        </Button>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <div className="space-y-5 p-5">
          {failure !== null ? (
            <Alert variant="destructive">
              <AlertCircleIcon aria-hidden="true" />
              <AlertTitle>详情刷新失败，仍显示最近确认版本</AlertTitle>
              <AlertDescription className="break-words">{failure}</AlertDescription>
              <Button className="mt-2" size="sm" variant="outline" onClick={onRetry}>
                <RotateCcwIcon aria-hidden="true" />
                重试详情
              </Button>
            </Alert>
          ) : null}
          {externalFailure !== null ? (
            <Alert variant="destructive">
              <AlertCircleIcon aria-hidden="true" />
              <AlertTitle>原文打开失败</AlertTitle>
              <AlertDescription className="break-words">{externalFailure}</AlertDescription>
            </Alert>
          ) : null}

          <section aria-labelledby="revision-snapshot-title" className="space-y-2">
            <div>
              <p className="text-[0.6875rem] font-medium tracking-wide text-muted-foreground uppercase">版本快照</p>
              <h4 className="mt-1 break-words text-base font-medium" id="revision-snapshot-title">
                {detail.revision.title}
              </h4>
            </div>
            {detail.revision.author !== null ? (
              <p className="text-muted-foreground">作者：{detail.revision.author}</p>
            ) : null}
            {detail.revision.summary !== null ? (
              <p className="break-words rounded-lg border bg-muted/30 p-3 text-muted-foreground">
                {detail.revision.summary}
              </p>
            ) : null}
            <p className="break-words whitespace-pre-wrap text-sm/relaxed">{detail.revision.bodyText}</p>
          </section>

          <section aria-labelledby="revision-diff-title" className="space-y-3 border-t pt-5">
            <div className="flex items-center gap-2">
              <GitCompareArrowsIcon aria-hidden="true" className="size-4 text-muted-foreground" />
              <h4 className="font-medium" id="revision-diff-title">
                与前一版本的差异
              </h4>
            </div>
            {detail.previousRevisionId === null ? (
              <p className="rounded-lg border border-dashed p-3 text-muted-foreground">
                初始版本，没有前一版本可比较。
              </p>
            ) : detail.diff.length === 0 ? (
              <p className="rounded-lg border border-dashed p-3 text-muted-foreground">与前一版本没有可见字段差异。</p>
            ) : (
              <div className="space-y-3">
                {detail.diff.map((fieldDiff) => (
                  <div className="rounded-lg border" key={fieldDiff.field}>
                    <div className="border-b bg-muted/40 px-3 py-1.5 font-medium">{FIELD_LABELS[fieldDiff.field]}</div>
                    <p className="break-words whitespace-pre-wrap px-3 py-2.5 text-sm/relaxed">
                      {fieldDiff.segments.map((segment, index) => (
                        <DiffSegment key={`${segment.kind}-${index}`} segment={segment} />
                      ))}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </ScrollArea>
    </>
  );
}

function DiffSegment({ segment }: { segment: EntryRevisionDiffSegment }) {
  if (segment.kind === 'insert') {
    return <ins className="bg-emerald-500/15 text-emerald-800 no-underline dark:text-emerald-300">{segment.text}</ins>;
  }
  if (segment.kind === 'delete') {
    return <del className="bg-destructive/10 text-destructive">{segment.text}</del>;
  }
  return <span>{segment.text}</span>;
}

function formatTime(timestampMs: number): string {
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(timestampMs);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
