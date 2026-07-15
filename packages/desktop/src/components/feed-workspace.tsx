import type { AppMetadata, Feed, LocalServiceStatus } from '@agent-collab/contracts';
import {
  ChevronRightIcon,
  CircleCheckIcon,
  Clock3Icon,
  DatabaseIcon,
  FileTextIcon,
  ListIcon,
  PlusIcon,
  RefreshCwIcon,
  RssIcon,
  ServerIcon,
  TriangleAlertIcon,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type ReactElement } from 'react';

import { createFeed, FeedActionError, getLocalServiceStatus, listFeeds, refreshFeed } from '@/actions/feed';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia } from '@/components/ui/empty';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import ToggleTheme from '@/components/toggle-theme';
import WindowControls from '@/components/window-controls';
import { cn } from '@/utils/tailwind';

type FeedWorkspaceProps = {
  metadata: AppMetadata;
  initialStatus: LocalServiceStatus;
  initialFeeds: Feed[];
};

type FeedScope = 'all' | 'needs-attention';

type Notice = {
  kind: 'success' | 'info' | 'error';
  title: string;
  description: string;
  requestId?: string;
};

const platformLabels: Record<AppMetadata['platform'], string> = {
  aix: 'AIX',
  android: 'Android',
  cygwin: 'Cygwin',
  darwin: 'macOS',
  freebsd: 'FreeBSD',
  haiku: 'Haiku',
  linux: 'Linux',
  netbsd: 'NetBSD',
  openbsd: 'OpenBSD',
  sunos: 'SunOS',
  win32: 'Windows',
};

const dateTimeFormatter = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

export default function FeedWorkspace({ metadata, initialFeeds, initialStatus }: FeedWorkspaceProps): ReactElement {
  const [serviceStatus, setServiceStatus] = useState(initialStatus);
  const [feeds, setFeeds] = useState(initialFeeds);
  const [scope, setScope] = useState<FeedScope>('all');
  const [selectedFeedId, setSelectedFeedId] = useState<string | null>(initialFeeds[0]?.id ?? null);
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [dialogNotice, setDialogNotice] = useState<Notice | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [refreshingFeedId, setRefreshingFeedId] = useState<string | null>(null);
  const [monitorError, setMonitorError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const visibleFeeds = feedsForScope(feeds, scope);
  const selectedFeed = visibleFeeds.find((feed) => feed.id === selectedFeedId) ?? visibleFeeds[0] ?? null;
  const attentionCount = feedsForScope(feeds, 'needs-attention').length;

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    let previousStatus = initialStatus.status;

    const poll = async (): Promise<void> => {
      try {
        const nextStatus = await getLocalServiceStatus();
        if (cancelled) {
          return;
        }
        setMonitorError(null);
        setServiceStatus(nextStatus);
        if (nextStatus.status === 'ready' && previousStatus !== 'ready') {
          const nextFeeds = await listFeeds();
          if (!cancelled) {
            setFeeds(nextFeeds);
            setSelectedFeedId((current) => current ?? nextFeeds[0]?.id ?? null);
          }
        }
        previousStatus = nextStatus.status;
        timer = setTimeout(() => void poll(), nextStatus.status === 'starting' ? 250 : 1_000);
      } catch (error) {
        if (!cancelled) {
          setMonitorError(error instanceof Error ? error.message : String(error));
          timer = setTimeout(() => void poll(), 1_000);
        }
      }
    };

    timer = setTimeout(() => void poll(), initialStatus.status === 'starting' ? 100 : 1_000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [initialStatus.status]);

  const handleScopeChange = (nextScope: FeedScope): void => {
    const nextVisibleFeeds = feedsForScope(feeds, nextScope);
    setScope(nextScope);
    setSelectedFeedId((current) =>
      current !== null && nextVisibleFeeds.some((feed) => feed.id === current)
        ? current
        : (nextVisibleFeeds[0]?.id ?? null),
    );
  };

  const resetAddDialog = (): void => {
    setUrl('');
    setFieldError(null);
    setDialogNotice(null);
  };

  const closeAddDialog = (): void => {
    setAddDialogOpen(false);
    resetAddDialog();
  };

  const handleDialogOpenChange = (open: boolean): void => {
    if (!open && isSubmitting) {
      return;
    }
    setAddDialogOpen(open);
    if (!open) {
      resetAddDialog();
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const validationError = validateFeedUrl(url);
    if (validationError !== null) {
      setFieldError(validationError);
      return;
    }

    setFieldError(null);
    setDialogNotice(null);
    setNotice(null);
    setIsSubmitting(true);
    try {
      const result = await createFeed({ url: url.trim() });
      setFeeds((current) => [result.feed, ...current.filter((feed) => feed.id !== result.feed.id)]);
      setScope('all');
      setSelectedFeedId(result.feed.id);
      setNotice({
        kind: 'success',
        title: `已订阅 ${result.feed.title}`,
        description:
          result.insertedEntryCount > 0 ? `新增 ${result.insertedEntryCount} 篇条目` : '订阅成功，当前来源暂时没有条目',
      });
      closeAddDialog();
    } catch (error) {
      if (error instanceof FeedActionError && error.code === 'FEED_ALREADY_EXISTS') {
        setScope('all');
        setSelectedFeedId(error.existingFeedId ?? null);
        setNotice({
          kind: 'info',
          title: '这个来源已经在订阅列表中',
          description: '已定位到现有来源，没有重复写入。',
          requestId: error.requestId,
        });
        closeAddDialog();
      } else {
        setDialogNotice(toErrorNotice(error));
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleRefresh = async (feedId: string): Promise<void> => {
    setNotice(null);
    setRefreshingFeedId(feedId);
    try {
      const result = await refreshFeed(feedId);
      setFeeds((current) => current.map((feed) => (feed.id === result.feed.id ? result.feed : feed)));
      setNotice({
        kind: result.status === 'updated' ? 'success' : 'info',
        title: result.status === 'updated' ? `新增 ${result.insertedEntryCount} 篇条目` : '本次检查没有发现新条目',
        description: `检查完成于 ${formatTimestamp(result.checkedAtMs)}`,
      });
    } catch (error) {
      setNotice(toErrorNotice(error));
      try {
        const nextFeeds = await listFeeds();
        setFeeds(nextFeeds);
      } catch (listError) {
        setMonitorError(listError instanceof Error ? listError.message : String(listError));
      }
    } finally {
      setRefreshingFeedId(null);
    }
  };

  return (
    <Dialog onOpenChange={handleDialogOpenChange} open={addDialogOpen}>
      <div className="grid h-full min-h-0 grid-cols-[216px_minmax(0,1fr)] overflow-hidden">
        <FeedSidebar
          attentionCount={attentionCount}
          canAddFeed={serviceStatus.status === 'ready'}
          feeds={feeds}
          metadata={metadata}
          onScopeChange={handleScopeChange}
          onSelectFeed={setSelectedFeedId}
          scope={scope}
          selectedFeedId={selectedFeed?.id ?? null}
          serviceStatus={serviceStatus}
          visibleFeeds={visibleFeeds}
        />

        <div className="flex min-h-0 min-w-0 flex-col">
          <AppTitlebar feedCount={feeds.length} metadata={metadata} selectedFeed={selectedFeed} />

          {monitorError === null ? null : (
            <div className="shrink-0 p-3 pb-0">
              <Alert variant="destructive">
                <TriangleAlertIcon />
                <AlertTitle>无法读取本地服务状态</AlertTitle>
                <AlertDescription>{monitorError}</AlertDescription>
              </Alert>
            </div>
          )}

          <WorkspaceContent
            notice={notice}
            onRefresh={(feedId) => void handleRefresh(feedId)}
            onScopeChange={handleScopeChange}
            refreshingFeedId={refreshingFeedId}
            scope={scope}
            selectedFeed={selectedFeed}
            serviceStatus={serviceStatus}
          />
        </div>
      </div>

      {serviceStatus.status === 'ready' ? (
        <AddFeedDialogContent
          dialogNotice={dialogNotice}
          fieldError={fieldError}
          inputRef={inputRef}
          isSubmitting={isSubmitting}
          onSubmit={(event) => void handleSubmit(event)}
          setUrl={(value) => {
            setUrl(value);
            setFieldError(null);
            setDialogNotice(null);
          }}
          url={url}
        />
      ) : null}
    </Dialog>
  );
}

type FeedSidebarProps = {
  attentionCount: number;
  canAddFeed: boolean;
  feeds: Feed[];
  metadata: AppMetadata;
  onScopeChange: (scope: FeedScope) => void;
  onSelectFeed: (feedId: string) => void;
  scope: FeedScope;
  selectedFeedId: string | null;
  serviceStatus: LocalServiceStatus;
  visibleFeeds: Feed[];
};

function FeedSidebar(props: FeedSidebarProps): ReactElement {
  return (
    <aside
      aria-label="订阅来源"
      className="app-sidebar drag-region flex min-h-0 flex-col border-border border-r bg-secondary"
      data-testid="app-sidebar"
    >
      <div className="flex items-center gap-2 px-3.5 py-3.5" data-testid="app-sidebar-brand">
        <span aria-hidden="true" className="size-2 rotate-45 rounded-xs bg-foreground" />
        <span className="min-w-0 flex-1 truncate font-serif font-semibold text-[15px] tracking-[-0.015em]">
          {props.metadata.productName}
        </span>
        {props.canAddFeed ? (
          <DialogTrigger asChild>
            <Button aria-label="添加订阅" data-testid="sidebar-add-feed" size="icon-sm" variant="ghost">
              <PlusIcon />
            </Button>
          </DialogTrigger>
        ) : null}
      </div>
      <Separator />

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-2 [scrollbar-gutter:stable]">
        <SidebarLabel>Library</SidebarLabel>
        <SidebarScopeButton
          active={props.scope === 'all'}
          count={props.feeds.length}
          icon={ListIcon}
          label="全部来源"
          onClick={() => props.onScopeChange('all')}
        />
        <SidebarScopeButton
          active={props.scope === 'needs-attention'}
          count={props.attentionCount}
          icon={TriangleAlertIcon}
          label="需要处理"
          onClick={() => props.onScopeChange('needs-attention')}
        />

        <Separator className="my-2" />
        <SidebarLabel>Sources</SidebarLabel>
        <div className="flex flex-col gap-0.5" data-testid="app-sidebar-sources">
          {props.visibleFeeds.length === 0 ? (
            <p className="px-2 py-3 text-xs text-muted-foreground leading-5">
              {props.scope === 'all' ? '添加订阅后，来源会出现在这里。' : '当前没有需要处理的来源。'}
            </p>
          ) : (
            props.visibleFeeds.map((feed) => (
              <Button
                aria-current={feed.id === props.selectedFeedId ? 'true' : undefined}
                className="h-auto w-full justify-start px-2 py-1.5 aria-current:bg-accent aria-current:text-accent-foreground"
                key={feed.id}
                onClick={() => props.onSelectFeed(feed.id)}
                variant="ghost"
              >
                <span className="flex min-w-0 flex-1 items-center gap-2 text-left">
                  <span
                    aria-hidden="true"
                    className={cn(
                      'size-1.5 shrink-0 rounded-full',
                      feed.lastError === null ? 'bg-signal' : 'bg-destructive',
                    )}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{feed.title}</span>
                    <span className="block truncate font-mono text-[10px] text-muted-foreground">
                      {domainFor(feed.url)} · {feed.entryCount}
                    </span>
                  </span>
                </span>
                <span className="sr-only">{feed.lastError === null ? '抓取正常' : '抓取失败'}</span>
              </Button>
            ))
          )}
        </div>
      </div>

      <Separator />
      <div className="flex items-center gap-2.5 px-3.5 py-3">
        <ServerIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs">本地 SQLite</div>
          <div className="font-mono text-[10px] text-muted-foreground">
            <span data-testid="app-version">v{props.metadata.version}</span> ·{' '}
            <span data-testid="app-platform">{platformLabels[props.metadata.platform]}</span>
          </div>
        </div>
        <ServiceStatusBadge status={props.serviceStatus} />
      </div>
    </aside>
  );
}

function SidebarLabel({ children }: { children: string }): ReactElement {
  return (
    <div className="px-2 pb-1 pt-2 font-mono text-[10px] text-muted-foreground uppercase tracking-[0.14em]">
      {children}
    </div>
  );
}

function SidebarScopeButton({
  active,
  count,
  icon: Icon,
  label,
  onClick,
}: {
  active: boolean;
  count: number;
  icon: LucideIcon;
  label: string;
  onClick: () => void;
}): ReactElement {
  return (
    <Button
      aria-current={active ? 'page' : undefined}
      aria-label={`${label} ${count}`}
      className="h-7 w-full justify-start px-2 aria-current:bg-accent aria-current:text-accent-foreground"
      onClick={onClick}
      variant="ghost"
    >
      <Icon data-icon="inline-start" />
      <span className="min-w-0 flex-1 truncate text-left">{label}</span>
      <span className="font-mono text-[10px] text-muted-foreground">{count}</span>
    </Button>
  );
}

function AppTitlebar({
  feedCount,
  metadata,
  selectedFeed,
}: {
  feedCount: number;
  metadata: AppMetadata;
  selectedFeed: Feed | null;
}): ReactElement {
  return (
    <header
      aria-label="应用标题栏"
      className="app-titlebar drag-region flex h-10 shrink-0 items-center gap-3 border-border border-b bg-background px-3.5"
      role="banner"
    >
      <div className="flex min-w-0 items-center gap-1.5 text-xs" data-testid="titlebar-content">
        <span className="shrink-0 font-medium text-foreground">订阅</span>
        <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="truncate text-muted-foreground">{selectedFeed?.title ?? `${feedCount} 个来源`}</span>
      </div>
      <div className="no-drag ml-auto flex h-10 items-center">
        <ToggleTheme />
        {metadata.platform === 'darwin' ? null : <WindowControls />}
      </div>
    </header>
  );
}

type WorkspaceContentProps = {
  notice: Notice | null;
  onRefresh: (feedId: string) => void;
  onScopeChange: (scope: FeedScope) => void;
  refreshingFeedId: string | null;
  scope: FeedScope;
  selectedFeed: Feed | null;
  serviceStatus: LocalServiceStatus;
};

function WorkspaceContent(props: WorkspaceContentProps): ReactElement {
  if (props.serviceStatus.status === 'starting') {
    return <StartingState />;
  }
  if (props.serviceStatus.status === 'failed' || props.serviceStatus.status === 'interrupted') {
    return <LifecycleFailure status={props.serviceStatus} />;
  }

  return (
    <div className="grid min-h-0 min-w-0 flex-1 grid-cols-[minmax(0,1fr)_288px] overflow-hidden">
      {props.selectedFeed === null ? (
        <WorkspaceEmpty onScopeChange={props.onScopeChange} scope={props.scope} />
      ) : (
        <FeedDetailPane
          feed={props.selectedFeed}
          isRefreshing={props.refreshingFeedId === props.selectedFeed.id}
          notice={props.notice}
          onRefresh={props.onRefresh}
        />
      )}

      <aside aria-label="抓取诊断" className="min-h-0 overflow-y-auto border-border border-l bg-secondary/60 px-5 py-7">
        <div className="font-mono text-[10px] text-muted-foreground uppercase tracking-[0.14em]">Diagnostics</div>
        <h2 className="mt-1 font-semibold text-base">抓取诊断</h2>
        <Separator className="my-5" />
        {props.selectedFeed === null ? (
          <EmptyDiagnostics scope={props.scope} />
        ) : (
          <FeedDiagnostics feed={props.selectedFeed} />
        )}
      </aside>
    </div>
  );
}

function WorkspaceEmpty({
  onScopeChange,
  scope,
}: {
  onScopeChange: (scope: FeedScope) => void;
  scope: FeedScope;
}): ReactElement {
  const needsAttention = scope === 'needs-attention';
  return (
    <section aria-label="来源详情" className="min-h-0 min-w-0 overflow-y-auto">
      <Empty className="min-h-full rounded-none px-8 py-12">
        <EmptyHeader>
          <EmptyMedia variant="icon">{needsAttention ? <CircleCheckIcon /> : <RssIcon />}</EmptyMedia>
          <h1 className="font-serif text-3xl font-semibold tracking-[-0.03em]">
            {needsAttention ? '当前没有需要处理的来源' : '订阅你的第一份 Feed'}
          </h1>
          <EmptyDescription>
            {needsAttention
              ? '所有来源最近一次检查都没有记录抓取或解析错误。'
              : '添加公开的 RSS、Atom 或 JSON Feed，内容会真实抓取并保存到本地。'}
          </EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          {needsAttention ? (
            <Button onClick={() => onScopeChange('all')} variant="outline">
              查看全部来源
            </Button>
          ) : (
            <DialogTrigger asChild>
              <Button data-testid="empty-add-feed">
                <PlusIcon data-icon="inline-start" />
                添加订阅
              </Button>
            </DialogTrigger>
          )}
        </EmptyContent>
      </Empty>
    </section>
  );
}

function FeedDetailPane({
  feed,
  isRefreshing,
  notice,
  onRefresh,
}: {
  feed: Feed;
  isRefreshing: boolean;
  notice: Notice | null;
  onRefresh: (feedId: string) => void;
}): ReactElement {
  return (
    <section aria-label="来源详情" className="min-h-0 min-w-0 overflow-y-auto">
      <div className="flex min-h-full flex-col px-8 py-7">
        <header className="flex items-start gap-6">
          <div className="min-w-0 flex-1">
            <div className="font-mono text-[10px] text-primary uppercase tracking-[0.16em]">
              {formatLabel(feed.format)} · {domainFor(feed.url)}
            </div>
            <h1 className="mt-2 font-serif text-[36px] font-semibold leading-[1.08] tracking-[-0.035em]">
              {feed.title}
            </h1>
            <p className="mt-3 max-w-2xl text-sm text-muted-foreground leading-6">
              {feed.description ?? '该来源没有提供描述。'}
            </p>
          </div>
          <Button disabled={isRefreshing} onClick={() => onRefresh(feed.id)} variant="outline">
            {isRefreshing ? (
              <Spinner aria-hidden="true" data-icon="inline-start" />
            ) : (
              <RefreshCwIcon data-icon="inline-start" />
            )}
            {isRefreshing ? '正在刷新' : '刷新来源'}
          </Button>
        </header>

        {notice === null ? null : (
          <div className="mt-6">
            <NoticeAlert notice={notice} />
          </div>
        )}

        <Separator className="my-7" />

        <section aria-labelledby="latest-fetch-heading">
          <div className="flex items-start gap-3">
            {feed.lastError === null ? (
              <CircleCheckIcon aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-signal" />
            ) : (
              <TriangleAlertIcon aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-destructive" />
            )}
            <div>
              <h2 className="font-semibold text-base" id="latest-fetch-heading">
                {feed.lastError === null ? '最近抓取成功' : '最近抓取失败'}
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                {feed.lastError === null
                  ? `完成于 ${formatTimestamp(feed.lastSuccessfulAtMs)}`
                  : `${feed.lastError.code} · ${formatTimestamp(feed.lastError.atMs)}`}
              </p>
            </div>
          </div>
        </section>

        <Separator className="my-7" />

        <section aria-labelledby="source-facts-heading">
          <h2 className="font-semibold text-sm" id="source-facts-heading">
            来源信息
          </h2>
          <dl className="mt-5 grid grid-cols-3 gap-6">
            <Metric icon={FileTextIcon} label="已保存条目" value={String(feed.entryCount)} />
            <Metric icon={Clock3Icon} label="最近检查" value={formatTimestamp(feed.lastCheckedAtMs)} />
            <Metric icon={DatabaseIcon} label="订阅格式" value={formatLabel(feed.format)} />
          </dl>
        </section>

        <div className="mt-auto pt-10 font-mono text-[10px] text-muted-foreground">source {feed.id}</div>
      </div>
    </section>
  );
}

function Metric({ icon: Icon, label, value }: { icon: LucideIcon; label: string; value: string }): ReactElement {
  return (
    <div className="flex min-w-0 gap-2.5">
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0">
        <dt className="text-[11px] text-muted-foreground">{label}</dt>
        <dd className="mt-0.5 font-medium text-sm leading-snug">{value}</dd>
      </div>
    </div>
  );
}

function FeedDiagnostics({ feed }: { feed: Feed }): ReactElement {
  if (feed.lastError !== null) {
    return (
      <Alert variant="destructive">
        <TriangleAlertIcon />
        <AlertTitle>{feed.lastError.code}</AlertTitle>
        <AlertDescription>
          <p>{feed.lastError.message}</p>
          <p className="mt-2 font-mono text-[10px]">{formatTimestamp(feed.lastError.atMs)}</p>
        </AlertDescription>
      </Alert>
    );
  }

  return (
    <div className="flex flex-col">
      <div className="flex items-start gap-2.5">
        <CircleCheckIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-signal" />
        <div>
          <div className="font-medium text-sm">来源状态正常</div>
          <p className="mt-1 text-xs text-muted-foreground leading-5">最近一次抓取和解析已经成功完成。</p>
        </div>
      </div>
      <Separator className="my-5" />
      <dl className="text-xs">
        <DiagnosticRow label="最近检查" value={formatTimestamp(feed.lastCheckedAtMs)} />
        <Separator className="my-3" />
        <DiagnosticRow label="最近成功" value={formatTimestamp(feed.lastSuccessfulAtMs)} />
        <Separator className="my-3" />
        <DiagnosticRow label="来源域名" value={domainFor(feed.url)} />
        <Separator className="my-3" />
        <DiagnosticRow label="解析格式" value={formatLabel(feed.format)} />
        <Separator className="my-3" />
        <DiagnosticRow label="保存条目" value={String(feed.entryCount)} />
      </dl>
    </div>
  );
}

function DiagnosticRow({ label, value }: { label: string; value: string }): ReactElement {
  return (
    <div className="flex items-start justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-mono text-[11px]">{value}</dd>
    </div>
  );
}

function EmptyDiagnostics({ scope }: { scope: FeedScope }): ReactElement {
  return (
    <p className="text-xs text-muted-foreground leading-5">
      {scope === 'needs-attention'
        ? '当前筛选没有异常来源。切回全部来源可以查看最近检查信息。'
        : '添加来源后，这里会显示最近检查、解析格式和明确的抓取错误。'}
    </p>
  );
}

type AddFeedDialogContentProps = {
  dialogNotice: Notice | null;
  fieldError: string | null;
  inputRef: React.RefObject<HTMLInputElement | null>;
  isSubmitting: boolean;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  setUrl: (value: string) => void;
  url: string;
};

function AddFeedDialogContent(props: AddFeedDialogContentProps): ReactElement {
  return (
    <DialogContent className="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>添加订阅</DialogTitle>
        <DialogDescription>输入公开的 RSS、Atom 或 JSON Feed 地址，应用会抓取并保存到本地。</DialogDescription>
      </DialogHeader>
      <form onSubmit={props.onSubmit}>
        <FieldGroup>
          <Field data-invalid={props.fieldError !== null}>
            <FieldLabel htmlFor="feed-url">Feed URL</FieldLabel>
            <Input
              aria-invalid={props.fieldError !== null}
              autoComplete="url"
              autoFocus
              disabled={props.isSubmitting}
              id="feed-url"
              onChange={(event) => props.setUrl(event.target.value)}
              placeholder="https://example.com/feed.xml"
              ref={props.inputRef}
              type="url"
              value={props.url}
            />
            <FieldDescription>仅支持公开的 http(s) 地址；本机与私网地址默认禁止。</FieldDescription>
            <FieldError>{props.fieldError}</FieldError>
          </Field>
          {props.dialogNotice === null ? null : <NoticeAlert notice={props.dialogNotice} />}
        </FieldGroup>
        <DialogFooter className="mt-5">
          <DialogClose asChild>
            <Button disabled={props.isSubmitting} type="button" variant="outline">
              取消
            </Button>
          </DialogClose>
          <Button disabled={props.isSubmitting} type="submit">
            {props.isSubmitting ? (
              <Spinner aria-hidden="true" data-icon="inline-start" />
            ) : (
              <PlusIcon data-icon="inline-start" />
            )}
            {props.isSubmitting ? '正在添加' : '确认添加'}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

function StartingState(): ReactElement {
  return (
    <div className="mx-auto flex min-h-0 flex-1 max-w-2xl flex-col justify-center gap-6 px-8 py-12">
      <div className="flex items-center gap-2 font-mono text-[10px] text-primary uppercase tracking-[0.16em]">
        <Spinner /> Initializing local service
      </div>
      <div className="flex flex-col gap-3">
        <Skeleton className="h-9 w-72" />
        <Skeleton className="h-4 w-full max-w-lg" />
        <Skeleton className="h-4 w-4/5 max-w-md" />
      </div>
      <p className="text-sm text-muted-foreground">正在启动随应用打包的本地服务并打开用户数据库…</p>
    </div>
  );
}

function LifecycleFailure({
  status,
}: {
  status: Extract<LocalServiceStatus, { status: 'failed' | 'interrupted' }>;
}): ReactElement {
  const startupFailure = status.status === 'failed';
  return (
    <div className="mx-auto flex min-h-0 flex-1 max-w-2xl flex-col justify-center gap-6 px-8 py-12">
      <div className="font-mono text-[10px] text-destructive uppercase tracking-[0.16em]">
        Local service unavailable
      </div>
      <div>
        <h1 className="font-serif text-3xl font-semibold tracking-[-0.035em]">
          {startupFailure ? '本地服务启动失败' : '本地服务运行中断'}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground leading-6">
          {startupFailure ? '订阅功能尚未开放，数据库没有被伪装成可用状态。' : '已有本地数据不会被替换为模拟结果。'}
        </p>
      </div>
      <Alert variant="destructive">
        <TriangleAlertIcon />
        <AlertTitle>{status.error.stage}</AlertTitle>
        <AlertDescription>
          <p>{status.error.message}</p>
          <p className="mt-2 font-mono text-[10px]">exit {status.error.exitCode ?? 'n/a'}</p>
        </AlertDescription>
      </Alert>
    </div>
  );
}

function ServiceStatusBadge({ status }: { status: LocalServiceStatus }): ReactElement {
  if (status.status === 'ready') {
    return <Badge variant="secondary">就绪</Badge>;
  }
  if (status.status === 'starting') {
    return <Badge variant="outline">启动中</Badge>;
  }
  return <Badge variant="destructive">异常</Badge>;
}

function NoticeAlert({ notice }: { notice: Notice }): ReactElement {
  return (
    <Alert variant={notice.kind === 'error' ? 'destructive' : 'default'}>
      {notice.kind === 'error' ? <TriangleAlertIcon /> : <CircleCheckIcon />}
      <AlertTitle>{notice.title}</AlertTitle>
      <AlertDescription>
        <p>{notice.description}</p>
        {notice.requestId === undefined ? null : (
          <p className="mt-2 font-mono text-[10px]">request {notice.requestId}</p>
        )}
      </AlertDescription>
    </Alert>
  );
}

function feedsForScope(feeds: Feed[], scope: FeedScope): Feed[] {
  return scope === 'all' ? feeds : feeds.filter((feed) => feed.lastError !== null);
}

function toErrorNotice(error: unknown): Notice {
  if (error instanceof FeedActionError) {
    return {
      kind: 'error',
      title: error.code,
      description: error.message,
      requestId: error.requestId,
    };
  }
  return {
    kind: 'error',
    title: '订阅操作失败',
    description: error instanceof Error ? error.message : String(error),
  };
}

function validateFeedUrl(value: string): string | null {
  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? null : '请输入 http:// 或 https:// Feed 地址';
  } catch {
    return '请输入有效的 Feed URL';
  }
}

function domainFor(value: string): string {
  return new URL(value).hostname;
}

function formatLabel(format: Feed['format']): string {
  return format === 'json-feed' ? 'JSON Feed' : format.toUpperCase();
}

function formatTimestamp(value: number | null): string {
  return value === null ? '尚无成功记录' : dateTimeFormatter.format(value);
}
