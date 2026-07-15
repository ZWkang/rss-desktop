import type { AppMetadata, Feed, LocalServiceStatus } from '@agent-collab/contracts';
import {
  CircleCheckIcon,
  Clock3Icon,
  DatabaseIcon,
  FileTextIcon,
  PlusIcon,
  RefreshCwIcon,
  RssIcon,
  ServerIcon,
  TriangleAlertIcon,
} from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type ReactElement } from 'react';

import { createFeed, FeedActionError, getLocalServiceStatus, listFeeds, refreshFeed } from '@/actions/feed';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/utils/tailwind';

type FeedWorkspaceProps = {
  metadata: AppMetadata;
  initialStatus: LocalServiceStatus;
  initialFeeds: Feed[];
};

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
  const [selectedFeedId, setSelectedFeedId] = useState<string | null>(initialFeeds[0]?.id ?? null);
  const [url, setUrl] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [refreshingFeedId, setRefreshingFeedId] = useState<string | null>(null);
  const [monitorError, setMonitorError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const selectedFeed = feeds.find((feed) => feed.id === selectedFeedId) ?? feeds[0] ?? null;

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

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const validationError = validateFeedUrl(url);
    if (validationError !== null) {
      setFieldError(validationError);
      return;
    }

    setFieldError(null);
    setNotice(null);
    setIsSubmitting(true);
    try {
      const result = await createFeed({ url: url.trim() });
      setFeeds((current) => [result.feed, ...current.filter((feed) => feed.id !== result.feed.id)]);
      setSelectedFeedId(result.feed.id);
      setUrl('');
      setNotice({
        kind: 'success',
        title: `已订阅 ${result.feed.title}`,
        description:
          result.insertedEntryCount > 0 ? `新增 ${result.insertedEntryCount} 篇条目` : '订阅成功，当前来源暂时没有条目',
      });
    } catch (error) {
      if (error instanceof FeedActionError && error.code === 'FEED_ALREADY_EXISTS') {
        setSelectedFeedId(error.existingFeedId ?? null);
        setNotice({
          kind: 'info',
          title: '这个来源已经在订阅列表中',
          description: '已定位到现有来源，没有重复写入。',
          requestId: error.requestId,
        });
      } else {
        setNotice(toErrorNotice(error));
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
    <div className="grid min-h-0 flex-1 grid-cols-[268px_minmax(0,1fr)] overflow-hidden max-[760px]:grid-cols-1">
      <aside className="flex min-h-0 flex-col border-border border-r bg-secondary" aria-label="订阅来源">
        <div className="flex items-center gap-2 px-4 py-4">
          <span className="size-2 rotate-45 rounded-xs bg-foreground" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate font-semibold text-sm">{metadata.productName}</span>
          <Button aria-label="聚焦添加订阅" onClick={() => inputRef.current?.focus()} size="icon-sm" variant="ghost">
            <PlusIcon />
          </Button>
        </div>
        <Separator />

        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2 [scrollbar-gutter:stable]">
          <div className="px-2 pt-2 font-mono text-[10px] text-muted-foreground uppercase tracking-[0.14em]">
            Sources · {feeds.length}
          </div>
          {feeds.length === 0 ? (
            <p className="px-2 py-3 text-xs text-muted-foreground leading-5">订阅成功后，来源会出现在这里。</p>
          ) : (
            feeds.map((feed) => {
              const active = feed.id === selectedFeed?.id;
              return (
                <Button
                  aria-current={active ? 'true' : undefined}
                  className="h-auto w-full justify-start px-2 py-2"
                  key={feed.id}
                  onClick={() => setSelectedFeedId(feed.id)}
                  variant={active ? 'secondary' : 'ghost'}
                >
                  <span className="flex min-w-0 flex-1 items-center gap-2 text-left">
                    <span
                      className={cn(
                        'size-1.5 shrink-0 rounded-full',
                        feed.lastError === null ? 'bg-signal' : 'bg-destructive',
                      )}
                      aria-hidden="true"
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
              );
            })
          )}
        </div>

        <Separator />
        <div className="flex items-center gap-3 px-4 py-3">
          <ServerIcon className="size-4 text-muted-foreground" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-xs">本地 SQLite</div>
            <div className="font-mono text-[10px] text-muted-foreground">
              <span data-testid="app-version">v{metadata.version}</span> ·{' '}
              <span data-testid="app-platform">{platformLabels[metadata.platform]}</span>
            </div>
          </div>
          <ServiceStatusBadge status={serviceStatus} />
        </div>
      </aside>

      <section className="min-h-0 min-w-0 overflow-y-auto bg-background [scrollbar-gutter:stable]">
        {monitorError === null ? null : (
          <div className="p-4 pb-0">
            <Alert variant="destructive">
              <TriangleAlertIcon />
              <AlertTitle>无法读取本地服务状态</AlertTitle>
              <AlertDescription>{monitorError}</AlertDescription>
            </Alert>
          </div>
        )}
        <WorkspaceContent
          fieldError={fieldError}
          inputRef={inputRef}
          isSubmitting={isSubmitting}
          notice={notice}
          onRefresh={(feedId) => void handleRefresh(feedId)}
          onSubmit={(event) => void handleSubmit(event)}
          refreshingFeedId={refreshingFeedId}
          selectedFeed={selectedFeed}
          serviceStatus={serviceStatus}
          setUrl={(value) => {
            setUrl(value);
            setFieldError(null);
          }}
          url={url}
        />
      </section>
    </div>
  );
}

type WorkspaceContentProps = {
  fieldError: string | null;
  inputRef: React.RefObject<HTMLInputElement | null>;
  isSubmitting: boolean;
  notice: Notice | null;
  onRefresh: (feedId: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  refreshingFeedId: string | null;
  selectedFeed: Feed | null;
  serviceStatus: LocalServiceStatus;
  setUrl: (value: string) => void;
  url: string;
};

function WorkspaceContent(props: WorkspaceContentProps): ReactElement {
  if (props.serviceStatus.status === 'starting') {
    return <StartingState />;
  }
  if (props.serviceStatus.status === 'failed' || props.serviceStatus.status === 'interrupted') {
    return <LifecycleFailure status={props.serviceStatus} />;
  }

  return (
    <div className="mx-auto grid min-h-full max-w-6xl grid-cols-[minmax(0,1fr)_320px] max-[1060px]:grid-cols-1">
      <div className="flex min-w-0 flex-col gap-6 px-8 py-8 max-[760px]:px-5">
        <header className="flex flex-col gap-2">
          <div className="font-mono text-[10px] text-primary uppercase tracking-[0.16em]">
            {props.selectedFeed === null
              ? 'Local RSS library'
              : `${props.selectedFeed.format} · ${domainFor(props.selectedFeed.url)}`}
          </div>
          <h1 className="font-semibold text-3xl tracking-[-0.035em]">
            {props.selectedFeed?.title ?? '订阅你的第一份 Feed'}
          </h1>
          <p className="max-w-2xl text-sm text-muted-foreground leading-6">
            {props.selectedFeed?.description ?? '粘贴 RSS、Atom 或 JSON Feed 地址，应用会真实抓取、解析并保存到本地。'}
          </p>
        </header>

        <SubscriptionForm {...props} />
        {props.notice === null ? null : <NoticeAlert notice={props.notice} />}

        {props.selectedFeed === null ? (
          <Empty className="min-h-64 border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <RssIcon />
              </EmptyMedia>
              <EmptyTitle>来源列表还是空的</EmptyTitle>
              <EmptyDescription>添加后会显示格式、条目数、最近成功时间和失败诊断。</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <FeedOverview
            feed={props.selectedFeed}
            isRefreshing={props.refreshingFeedId === props.selectedFeed.id}
            onRefresh={props.onRefresh}
          />
        )}
      </div>

      <aside
        className="flex flex-col gap-4 border-border border-l bg-card px-5 py-8 max-[1060px]:border-t max-[1060px]:border-l-0"
        aria-label="抓取诊断"
      >
        <div>
          <div className="font-mono text-[10px] text-muted-foreground uppercase tracking-[0.14em]">Diagnostics</div>
          <h2 className="mt-1 font-semibold text-base">抓取状态</h2>
        </div>
        {props.selectedFeed === null ? <EmptyDiagnostics /> : <FeedDiagnostics feed={props.selectedFeed} />}
      </aside>
    </div>
  );
}

function SubscriptionForm(props: WorkspaceContentProps): ReactElement {
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>添加订阅</CardTitle>
        <CardDescription>仅支持公开的 http(s) Feed；本机与私网地址默认禁止。</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={props.onSubmit}>
          <FieldGroup>
            <Field data-invalid={props.fieldError !== null}>
              <FieldLabel htmlFor="feed-url">Feed URL</FieldLabel>
              <div className="flex gap-2">
                <Input
                  aria-invalid={props.fieldError !== null}
                  autoComplete="url"
                  disabled={props.isSubmitting}
                  id="feed-url"
                  onChange={(event) => props.setUrl(event.target.value)}
                  placeholder="https://example.com/feed.xml"
                  ref={props.inputRef}
                  type="url"
                  value={props.url}
                />
                <Button disabled={props.isSubmitting} type="submit">
                  {props.isSubmitting ? <Spinner data-icon="inline-start" /> : <PlusIcon data-icon="inline-start" />}
                  {props.isSubmitting ? '正在添加' : '添加订阅'}
                </Button>
              </div>
              <FieldDescription>支持 RSS 2.0、Atom 1.0 与 JSON Feed 1.1。</FieldDescription>
              <FieldError>{props.fieldError}</FieldError>
            </Field>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  );
}

function FeedOverview({
  feed,
  isRefreshing,
  onRefresh,
}: {
  feed: Feed;
  isRefreshing: boolean;
  onRefresh: (id: string) => void;
}): ReactElement {
  return (
    <Card>
      <CardHeader>
        <CardTitle>来源概览</CardTitle>
        <CardDescription>这些数字来自当前 SQLite 数据库，不包含模拟内容。</CardDescription>
        <CardAction>
          <Button disabled={isRefreshing} onClick={() => onRefresh(feed.id)} variant="outline">
            {isRefreshing ? <Spinner data-icon="inline-start" /> : <RefreshCwIcon data-icon="inline-start" />}
            {isRefreshing ? '正在刷新' : '刷新来源'}
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-[minmax(0,0.8fr)_minmax(11rem,1.25fr)_minmax(0,0.8fr)] gap-4 max-[620px]:grid-cols-1">
          <Metric icon={FileTextIcon} label="已保存条目" value={String(feed.entryCount)} />
          <Metric icon={Clock3Icon} label="最近成功" value={formatTimestamp(feed.lastSuccessfulAtMs)} />
          <Metric icon={DatabaseIcon} label="订阅格式" value={formatLabel(feed.format)} />
        </dl>
      </CardContent>
      <CardFooter className="border-t font-mono text-[10px] text-muted-foreground">source {feed.id}</CardFooter>
    </Card>
  );
}

function Metric({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof FileTextIcon;
  label: string;
  value: string;
}): ReactElement {
  return (
    <div className="flex min-w-0 gap-2">
      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div className="min-w-0">
        <dt className="text-[11px] text-muted-foreground">{label}</dt>
        <dd className="font-medium text-sm leading-snug">{value}</dd>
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
    <div className="flex flex-col gap-4">
      <Alert>
        <CircleCheckIcon />
        <AlertTitle>最近抓取成功</AlertTitle>
        <AlertDescription>{formatTimestamp(feed.lastSuccessfulAtMs)}</AlertDescription>
      </Alert>
      <dl className="flex flex-col gap-3 text-xs">
        <DiagnosticRow label="最近检查" value={formatTimestamp(feed.lastCheckedAtMs)} />
        <DiagnosticRow label="来源域名" value={domainFor(feed.url)} />
        <DiagnosticRow label="解析格式" value={formatLabel(feed.format)} />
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

function EmptyDiagnostics(): ReactElement {
  return (
    <p className="text-xs text-muted-foreground leading-5">
      选择或添加来源后，这里会显示最近检查时间、成功状态与明确的抓取/解析错误。
    </p>
  );
}

function StartingState(): ReactElement {
  return (
    <div className="mx-auto flex min-h-full max-w-2xl flex-col justify-center gap-6 px-8 py-12">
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
    <div className="mx-auto flex min-h-full max-w-2xl flex-col justify-center gap-6 px-8 py-12">
      <div className="font-mono text-[10px] text-destructive uppercase tracking-[0.16em]">
        Local service unavailable
      </div>
      <div>
        <h1 className="font-semibold text-3xl tracking-[-0.035em]">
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
