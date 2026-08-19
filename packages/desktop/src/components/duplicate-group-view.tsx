import type {
  DuplicateGroup,
  DuplicateGroupMember,
  DuplicateGroupPage,
  DuplicateGroupReason,
  DuplicateGroupStatus,
  EntryReadingState,
  ReadingEntry,
} from '@agent-collab/contracts';
import { duplicateGroupPageSchema } from '@agent-collab/contracts';
import { AlertCircleIcon, ChevronDownIcon, ExternalLinkIcon, FileStackIcon, RefreshCwIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  DuplicateGroupActionError,
  getDuplicateGroupStatus as getDuplicateGroupStatusAction,
  listDuplicateGroups as listDuplicateGroupsAction,
  rebuildDuplicateGroups as rebuildDuplicateGroupsAction,
} from '@/actions/duplicate-group';
import { openExternalLink } from '@/actions/shell';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/utils/tailwind';

type GroupLoader = typeof listDuplicateGroupsAction;
type StatusLoader = typeof getDuplicateGroupStatusAction;
type GroupRebuilder = typeof rebuildDuplicateGroupsAction;
type EntryOpener = (entry: ReadingEntry) => void | Promise<void>;
type ExternalLinkOpener = typeof openExternalLink;

export type DuplicateGroupViewProps = {
  listGroups?: GroupLoader;
  getStatus?: StatusLoader;
  rebuildGroups?: GroupRebuilder;
  onOpenEntry?: EntryOpener;
  openExternal?: ExternalLinkOpener;
  readingEntryOverrides?: ReadonlyMap<string, ReadingEntry>;
  readingStateOverrides?: ReadonlyMap<string, EntryReadingState>;
  className?: string;
};

type ViewFailure = {
  scope: 'initial' | 'load-more' | 'rebuild' | 'open-entry' | 'open-external';
  message: string;
  generationChanged: boolean;
};

const PAGE_LIMIT = 20;
const COUNT_FORMATTER = new Intl.NumberFormat();
const SCORE_FORMATTER = new Intl.NumberFormat(undefined, {
  style: 'percent',
  maximumFractionDigits: 0,
});

export function DuplicateGroupView({
  listGroups = listDuplicateGroupsAction,
  getStatus = getDuplicateGroupStatusAction,
  rebuildGroups = rebuildDuplicateGroupsAction,
  onOpenEntry,
  openExternal = openExternalLink,
  readingEntryOverrides,
  readingStateOverrides,
  className,
}: DuplicateGroupViewProps) {
  const [status, setStatus] = useState<DuplicateGroupStatus | null>(null);
  const [page, setPage] = useState<DuplicateGroupPage | null>(null);
  const [initialLoading, setInitialLoading] = useState(true);
  const [loadMorePending, setLoadMorePending] = useState(false);
  const [rebuildPending, setRebuildPending] = useState(false);
  const [failure, setFailure] = useState<ViewFailure | null>(null);
  const requestIdRef = useRef(0);
  const mountedRef = useRef(true);
  const pageRef = useRef<DuplicateGroupPage | null>(null);
  pageRef.current = page;

  const loadInitial = useCallback(async (): Promise<void> => {
    const requestId = ++requestIdRef.current;
    setInitialLoading(true);
    setLoadMorePending(false);
    setFailure(null);
    try {
      const nextStatus = await getStatus();
      if (!isCurrentRequest(requestId, requestIdRef, mountedRef)) return;
      setStatus(nextStatus);
      if (nextStatus.availability === 'unavailable') {
        setPage(null);
        return;
      }
      const nextPage = await listGroups({ limit: PAGE_LIMIT }, nextStatus.generationId);
      if (!isCurrentRequest(requestId, requestIdRef, mountedRef)) return;
      setPage(nextPage);
      setStatus(statusFromPage(nextPage, nextStatus));
    } catch (error) {
      if (!isCurrentRequest(requestId, requestIdRef, mountedRef)) return;
      setPage(null);
      setStatus(null);
      setFailure(toViewFailure('initial', error));
    } finally {
      if (isCurrentRequest(requestId, requestIdRef, mountedRef)) setInitialLoading(false);
    }
  }, [getStatus, listGroups]);

  useEffect(() => {
    mountedRef.current = true;
    void loadInitial();
    return () => {
      mountedRef.current = false;
      requestIdRef.current += 1;
    };
  }, [loadInitial]);

  const loadMore = async (): Promise<void> => {
    const confirmedPage = pageRef.current;
    if (confirmedPage === null || confirmedPage.nextCursor === null || loadMorePending || rebuildPending) return;

    const requestId = ++requestIdRef.current;
    setLoadMorePending(true);
    setFailure(null);
    try {
      const nextPage = await listGroups(
        { limit: PAGE_LIMIT, cursor: confirmedPage.nextCursor },
        confirmedPage.generationId,
      );
      if (!isCurrentRequest(requestId, requestIdRef, mountedRef)) return;
      const currentPage = pageRef.current;
      if (currentPage === null || currentPage.generationId !== confirmedPage.generationId) return;
      const mergedPage = mergeDuplicateGroupPages(currentPage, nextPage);
      setPage(mergedPage);
      setStatus((currentStatus) =>
        currentStatus?.availability === 'available' ? statusFromPage(mergedPage, currentStatus) : currentStatus,
      );
    } catch (error) {
      if (!isCurrentRequest(requestId, requestIdRef, mountedRef)) return;
      const nextFailure = toViewFailure('load-more', error);
      if (nextFailure.generationChanged) {
        setPage(null);
        setStatus(null);
      }
      setFailure(nextFailure);
    } finally {
      if (isCurrentRequest(requestId, requestIdRef, mountedRef)) setLoadMorePending(false);
    }
  };

  const rebuild = async (): Promise<void> => {
    const requestId = ++requestIdRef.current;
    setRebuildPending(true);
    setLoadMorePending(false);
    setFailure(null);
    try {
      const rebuiltStatus = await rebuildGroups();
      if (!isCurrentRequest(requestId, requestIdRef, mountedRef)) return;
      const rebuiltPage = await listGroups({ limit: PAGE_LIMIT }, rebuiltStatus.generationId);
      if (!isCurrentRequest(requestId, requestIdRef, mountedRef)) return;
      setStatus(statusFromPage(rebuiltPage, rebuiltStatus));
      setPage(rebuiltPage);
    } catch (error) {
      if (!isCurrentRequest(requestId, requestIdRef, mountedRef)) return;
      const rebuildFailure = toViewFailure('rebuild', error);
      if (rebuildFailure.generationChanged) {
        setPage(null);
        setStatus(null);
        setFailure(rebuildFailure);
        return;
      }

      try {
        const refreshedStatus = await getStatus();
        if (!isCurrentRequest(requestId, requestIdRef, mountedRef)) return;
        setStatus(refreshedStatus);
        if (refreshedStatus.availability === 'unavailable') {
          setPage(null);
        } else {
          const confirmedPage = pageRef.current;
          if (
            confirmedPage !== null &&
            confirmedPage.generationId === refreshedStatus.generationId &&
            confirmedPage.algorithmVersion === refreshedStatus.algorithmVersion
          ) {
            const refreshedPage = rebindDuplicateGroupPage(confirmedPage, refreshedStatus);
            setPage(refreshedPage);
            setStatus(statusFromPage(refreshedPage, refreshedStatus));
          } else {
            const refreshedPage = await listGroups({ limit: PAGE_LIMIT }, refreshedStatus.generationId);
            if (!isCurrentRequest(requestId, requestIdRef, mountedRef)) return;
            setPage(refreshedPage);
            setStatus(statusFromPage(refreshedPage, refreshedStatus));
          }
        }
        setFailure(rebuildFailure);
      } catch (refreshError) {
        if (!isCurrentRequest(requestId, requestIdRef, mountedRef)) return;
        const refreshFailure = toViewFailure('rebuild', refreshError);
        setPage(null);
        setStatus(null);
        setFailure({
          ...rebuildFailure,
          message: `${rebuildFailure.message}；重建后的状态确认失败：${refreshFailure.message}`,
          generationChanged: refreshFailure.generationChanged,
        });
      }
    } finally {
      if (isCurrentRequest(requestId, requestIdRef, mountedRef)) setRebuildPending(false);
    }
  };

  const openEntry = async (entry: ReadingEntry): Promise<void> => {
    if (onOpenEntry === undefined) return;
    setFailure(null);
    try {
      await onOpenEntry(entry);
    } catch (error) {
      if (mountedRef.current) setFailure(toViewFailure('open-entry', error));
    }
  };

  const openOriginal = async (url: string): Promise<void> => {
    setFailure(null);
    try {
      await openExternal(url);
    } catch (error) {
      if (mountedRef.current) setFailure(toViewFailure('open-external', error));
    }
  };

  const unavailable = status?.availability === 'unavailable' ? status : null;
  const stale = page?.freshness === 'stale' || (status?.availability === 'available' && status.freshness === 'stale');
  const recentFailure = page?.recentFailure ?? status?.recentFailure ?? null;
  const statusLabel = initialLoading
    ? null
    : unavailable !== null
      ? unavailable.recentFailure === null && failure === null
        ? '尚不可用'
        : '构建失败'
      : page === null
        ? '读取失败'
        : stale
          ? '上一成功世代'
          : '最新世代';

  return (
    <section
      aria-label="重复文章聚合"
      className={cn('grid min-h-0 grid-rows-[auto_minmax(0,1fr)] overflow-hidden rounded-lg border bg-card', className)}
      role="region"
    >
      <header className="flex min-h-14 items-start justify-between gap-4 border-b px-4 py-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="flex items-center gap-2 text-pretty text-sm font-semibold">
              <FileStackIcon aria-hidden="true" className="size-4 text-muted-foreground" />
              重复文章
            </h2>
            {statusLabel === null ? null : (
              <Badge variant={statusLabel === '最新世代' ? 'secondary' : 'outline'}>{statusLabel}</Badge>
            )}
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            每个来源仍是独立文章，阅读状态与操作不会在成员之间共享。
          </p>
        </div>
        <Button
          disabled={rebuildPending || initialLoading}
          size="sm"
          type="button"
          variant="outline"
          onClick={() => void rebuild()}
        >
          {rebuildPending ? <Spinner /> : <RefreshCwIcon aria-hidden="true" />}
          {rebuildPending ? '正在重建…' : '重建聚合'}
        </Button>
      </header>

      <div className="min-h-0">
        {initialLoading ? (
          <InitialLoading />
        ) : unavailable !== null ? (
          <UnavailableState
            failure={failure}
            recentFailure={unavailable.recentFailure}
            onRebuild={() => void rebuild()}
          />
        ) : failure?.generationChanged === true && page === null ? (
          <GenerationChangedState failure={failure} onReload={() => void loadInitial()} />
        ) : page === null ? (
          <InitialFailureState failure={failure} onRetry={() => void loadInitial()} />
        ) : (
          <ScrollArea className="h-full">
            <div className="space-y-3 p-3">
              {stale ? <StaleNotice recentFailure={recentFailure} /> : null}
              {failure !== null ? <OperationFailure failure={failure} onRetryLoadMore={() => void loadMore()} /> : null}
              {page.groups.length === 0 ? (
                <Empty className="border">
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <FileStackIcon aria-hidden="true" />
                    </EmptyMedia>
                    <EmptyTitle>没有检测到重复文章</EmptyTitle>
                    <EmptyDescription>当前稳定修订之间没有满足固定阈值的精确或近重复关系。</EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : (
                <ol aria-label="重复文章组" className="space-y-2">
                  {page.groups.map((group) => (
                    <li key={group.groupId}>
                      <DuplicateGroupCard
                        group={group}
                        onOpenEntry={onOpenEntry === undefined ? undefined : openEntry}
                        onOpenOriginal={openOriginal}
                        readingEntryOverrides={readingEntryOverrides}
                        readingStateOverrides={readingStateOverrides}
                      />
                    </li>
                  ))}
                </ol>
              )}
              {page.nextCursor !== null ? (
                <div className="flex justify-center pt-1">
                  <Button
                    disabled={loadMorePending || rebuildPending}
                    type="button"
                    variant="outline"
                    onClick={() => void loadMore()}
                  >
                    {loadMorePending ? <Spinner /> : null}
                    {loadMorePending ? '正在加载…' : '加载更多'}
                  </Button>
                </div>
              ) : null}
            </div>
          </ScrollArea>
        )}
      </div>
    </section>
  );
}

function DuplicateGroupCard({
  group,
  onOpenEntry,
  onOpenOriginal,
  readingEntryOverrides,
  readingStateOverrides,
}: {
  group: DuplicateGroup;
  onOpenEntry: EntryOpener | undefined;
  onOpenOriginal: (url: string) => Promise<void>;
  readingEntryOverrides: ReadonlyMap<string, ReadingEntry> | undefined;
  readingStateOverrides: ReadonlyMap<string, EntryReadingState> | undefined;
}) {
  const title = group.representative.readingEntry.entry.title;
  return (
    <Collapsible className="rounded-lg border bg-background">
      <div className="flex items-center gap-3 p-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant={group.kind === 'exact' ? 'secondary' : 'outline'}>
              {group.kind === 'exact' ? '精确重复' : '近似重复'}
            </Badge>
            <Badge variant="outline">{formatScore(group.score)}</Badge>
            <span className="text-xs text-muted-foreground">{COUNT_FORMATTER.format(group.sources.length)} 个来源</span>
          </div>
          <h3 className="mt-1.5 truncate text-sm font-medium" title={title}>
            {title}
          </h3>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            代表来源：{group.representative.source.feedTitle}
          </p>
        </div>
        <CollapsibleTrigger asChild>
          <Button
            aria-label={`展开或收起重复组：${title}`}
            className="group shrink-0"
            size="icon"
            type="button"
            variant="ghost"
          >
            <ChevronDownIcon
              aria-hidden="true"
              className="transition-transform group-aria-expanded:rotate-180 motion-reduce:transition-none"
            />
          </Button>
        </CollapsibleTrigger>
      </div>
      <CollapsibleContent>
        <ol aria-label={`${title} 的全部成员`} className="divide-y border-t">
          {group.members.map((member) => (
            <li key={member.revisionId}>
              <DuplicateMember
                member={member}
                representative={member.revisionId === group.representative.revisionId}
                onOpenEntry={onOpenEntry}
                onOpenOriginal={onOpenOriginal}
                readingEntryOverride={readingEntryOverrides?.get(member.readingEntry.entry.id)}
                readingStateOverride={readingStateOverrides?.get(member.readingEntry.entry.id)}
              />
            </li>
          ))}
        </ol>
      </CollapsibleContent>
    </Collapsible>
  );
}

function DuplicateMember({
  member,
  representative,
  onOpenEntry,
  onOpenOriginal,
  readingEntryOverride,
  readingStateOverride,
}: {
  member: DuplicateGroupMember;
  representative: boolean;
  onOpenEntry: EntryOpener | undefined;
  onOpenOriginal: (url: string) => Promise<void>;
  readingEntryOverride: ReadingEntry | undefined;
  readingStateOverride: EntryReadingState | undefined;
}) {
  const readingEntry = resolveMemberReadingEntry(member, readingEntryOverride, readingStateOverride);
  const { entry, state } = readingEntry;
  return (
    <article className="space-y-2.5 p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            {representative ? <Badge variant="secondary">代表项</Badge> : null}
            <Badge variant="outline">{state.isRead ? '已读' : '未读'}</Badge>
            {state.isStarred ? <Badge variant="outline">已收藏</Badge> : null}
            {state.isSavedForLater ? <Badge variant="outline">稍后读</Badge> : null}
            {state.isArchived ? <Badge variant="outline">已归档</Badge> : null}
          </div>
          <h4 className="mt-1.5 break-words text-pretty text-sm font-medium">{entry.title}</h4>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {member.source.feedTitle} · 匹配分数 {formatScore(member.score)}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
          {onOpenEntry === undefined ? null : (
            <Button size="sm" type="button" variant="outline" onClick={() => void onOpenEntry(readingEntry)}>
              打开文章
            </Button>
          )}
          {entry.url === null ? null : (
            <Button size="sm" type="button" variant="ghost" onClick={() => void onOpenOriginal(entry.url!)}>
              <ExternalLinkIcon aria-hidden="true" />
              打开原文
            </Button>
          )}
        </div>
      </div>
      <dl className="grid gap-x-4 gap-y-1 text-xs sm:grid-cols-[auto_minmax(0,1fr)]">
        <dt className="text-muted-foreground">来源</dt>
        <dd className="break-words">
          {member.source.feedTitle} · {member.source.feedUrl}
        </dd>
        <dt className="text-muted-foreground">修订</dt>
        <dd className="break-all font-mono text-[0.6875rem]" translate="no">
          {member.revisionId}
        </dd>
        <dt className="text-muted-foreground">判定原因</dt>
        <dd className="flex flex-wrap gap-1">
          {member.reasons.map((reason) => (
            <Badge key={reason.kind} variant="outline">
              {reasonLabel(reason)}
            </Badge>
          ))}
        </dd>
      </dl>
    </article>
  );
}

function resolveMemberReadingEntry(
  member: DuplicateGroupMember,
  entryOverride: ReadingEntry | undefined,
  stateOverride: EntryReadingState | undefined,
): ReadingEntry {
  const entry = entryOverride ?? member.readingEntry;
  if (entry.entry.id !== member.readingEntry.entry.id || entry.state.entryId !== member.readingEntry.entry.id) {
    throw new Error(`Duplicate member reading override identity mismatch: ${member.readingEntry.entry.id}`);
  }
  if (stateOverride === undefined) return entry;
  if (stateOverride.entryId !== member.readingEntry.entry.id) {
    throw new Error(`Duplicate member reading state override identity mismatch: ${member.readingEntry.entry.id}`);
  }
  return { ...entry, state: stateOverride };
}

function InitialLoading() {
  return (
    <div aria-label="正在加载重复文章…" aria-live="polite" className="space-y-3 p-3" role="status">
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-24 w-full" />
    </div>
  );
}

function UnavailableState({
  recentFailure,
  failure,
  onRebuild,
}: {
  recentFailure: { message: string } | null;
  failure: ViewFailure | null;
  onRebuild: () => void;
}) {
  return (
    <Empty className="m-3 border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <FileStackIcon aria-hidden="true" />
        </EmptyMedia>
        <EmptyTitle>聚合结果尚不可用</EmptyTitle>
        <EmptyDescription>
          {failure?.message ?? recentFailure?.message ?? '运行一次完整重建后才能查看重复文章。'}
        </EmptyDescription>
        <Button type="button" variant="outline" onClick={onRebuild}>
          <RefreshCwIcon aria-hidden="true" />
          开始重建
        </Button>
      </EmptyHeader>
    </Empty>
  );
}

function GenerationChangedState({ failure, onReload }: { failure: ViewFailure; onReload: () => void }) {
  return (
    <Alert className="m-3 w-auto" variant="destructive">
      <AlertCircleIcon aria-hidden="true" />
      <AlertTitle>聚合世代已经变化</AlertTitle>
      <AlertDescription>{failure.message} 旧页已清空，重新读取后才会显示新世代。</AlertDescription>
      <Button className="mt-2" size="sm" type="button" variant="outline" onClick={onReload}>
        <RefreshCwIcon aria-hidden="true" />
        重新读取
      </Button>
    </Alert>
  );
}

function InitialFailureState({ failure, onRetry }: { failure: ViewFailure | null; onRetry: () => void }) {
  return (
    <Alert className="m-3 w-auto" variant="destructive">
      <AlertCircleIcon aria-hidden="true" />
      <AlertTitle>聚合读取失败</AlertTitle>
      <AlertDescription className="break-words">{failure?.message ?? '未能读取聚合状态。'}</AlertDescription>
      <Button className="mt-2" size="sm" type="button" variant="outline" onClick={onRetry}>
        <RefreshCwIcon aria-hidden="true" />
        重试
      </Button>
    </Alert>
  );
}

function StaleNotice({ recentFailure }: { recentFailure: { message: string } | null }) {
  return (
    <Alert>
      <AlertCircleIcon aria-hidden="true" />
      <AlertTitle>当前显示的是上一成功世代</AlertTitle>
      <AlertDescription className="break-words">
        {recentFailure?.message ?? '文章内容已经变化，重建完成前不会把新旧世代混合显示。'}
      </AlertDescription>
    </Alert>
  );
}

function OperationFailure({ failure, onRetryLoadMore }: { failure: ViewFailure; onRetryLoadMore: () => void }) {
  const title =
    failure.scope === 'load-more'
      ? '更多聚合加载失败'
      : failure.scope === 'rebuild'
        ? '聚合重建失败'
        : failure.scope === 'open-entry'
          ? '文章打开失败'
          : failure.scope === 'open-external'
            ? '原文打开失败'
            : '聚合读取失败';
  return (
    <Alert variant="destructive">
      <AlertCircleIcon aria-hidden="true" />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription className="break-words">{failure.message}</AlertDescription>
      {failure.scope === 'load-more' ? (
        <Button className="mt-2" size="sm" type="button" variant="outline" onClick={onRetryLoadMore}>
          重试加载
        </Button>
      ) : null}
    </Alert>
  );
}

function reasonLabel(reason: DuplicateGroupReason): string {
  switch (reason.kind) {
    case 'exact-content':
      return `正文摘要 ${reason.digest.slice(0, 8)}`;
    case 'near-jaccard':
      return `Jaccard ${formatScore(reason.score)}`;
    case 'near-containment':
      return `包含度 ${formatScore(reason.score)}`;
    case 'near-length-ratio':
      return `长度比 ${formatScore(reason.score)}`;
    case 'title-support':
      return `标题支持 ${formatScore(reason.score)}`;
    case 'candidate-source':
      return '向量候选';
  }
}

function formatScore(score: number): string {
  return SCORE_FORMATTER.format(score);
}

function isCurrentRequest(
  requestId: number,
  requestIdRef: React.RefObject<number>,
  mountedRef: React.RefObject<boolean>,
): boolean {
  return mountedRef.current && requestIdRef.current === requestId;
}

function statusFromPage(
  page: DuplicateGroupPage,
  previous: Extract<DuplicateGroupStatus, { availability: 'available' }>,
): Extract<DuplicateGroupStatus, { availability: 'available' }> {
  return {
    ...previous,
    generationId: page.generationId,
    algorithmVersion: page.algorithmVersion,
    freshness: page.freshness,
    recentFailure: page.recentFailure,
  };
}

function mergeDuplicateGroupPages(currentPage: DuplicateGroupPage, nextPage: DuplicateGroupPage): DuplicateGroupPage {
  if (
    currentPage.generationId !== nextPage.generationId ||
    currentPage.algorithmVersion !== nextPage.algorithmVersion
  ) {
    throw new Error('Duplicate group response generation mismatch while merging pages');
  }
  const groups = [...currentPage.groups, ...nextPage.groups].map((group) => ({
    ...group,
    freshness: nextPage.freshness,
    recentFailure: nextPage.recentFailure,
  }));
  return duplicateGroupPageSchema.parse({
    ...nextPage,
    groups,
  });
}

function rebindDuplicateGroupPage(
  page: DuplicateGroupPage,
  status: Extract<DuplicateGroupStatus, { availability: 'available' }>,
): DuplicateGroupPage {
  return duplicateGroupPageSchema.parse({
    ...page,
    freshness: status.freshness,
    recentFailure: status.recentFailure,
    groups: page.groups.map((group) => ({
      ...group,
      freshness: status.freshness,
      recentFailure: status.recentFailure,
    })),
  });
}

function toViewFailure(scope: ViewFailure['scope'], error: unknown): ViewFailure {
  const generationChanged =
    error instanceof DuplicateGroupActionError
      ? error.code === 'DUPLICATE_GROUP_GENERATION_CHANGED'
      : error instanceof Error && error.message.includes('generation mismatch');
  return {
    scope,
    message: error instanceof Error ? error.message : '发生未知错误',
    generationChanged,
  };
}
