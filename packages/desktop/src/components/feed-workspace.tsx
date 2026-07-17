import {
  DEFAULT_FEED_REFRESH_INTERVAL_MS,
  folderListSchema,
  type AppMetadata,
  type Entry,
  type Feed,
  type FeedDiscoveryCandidate,
  type Folder,
  type LocalServiceStatus,
  type OpmlImportResult,
  type OpmlImportSession,
} from '@agent-collab/contracts';
import {
  BookOpenIcon,
  CircleCheckIcon,
  DatabaseIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FileTextIcon,
  FolderIcon,
  InboxIcon,
  Layers3Icon,
  PlusIcon,
  RefreshCwIcon,
  RssIcon,
  ServerIcon,
  TriangleAlertIcon,
  UploadIcon,
  type LucideIcon,
} from 'lucide-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent,
  type ReactElement,
  type SyntheticEvent,
} from 'react';
import { toast } from 'sonner';

import {
  createFeed,
  discoverFeed,
  FeedActionError,
  getLocalServiceStatus,
  listAllEntries,
  listEntries,
  listFeeds,
  refreshFeed,
} from '@/actions/feed';
import {
  cancelOpmlImport,
  confirmOpmlImport,
  exportOpmlToFile,
  listFolders,
  OpmlActionError,
  selectOpmlImportFile,
} from '@/actions/opml';
import { openExternalLink } from '@/actions/shell';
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
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import ToggleTheme from '@/components/toggle-theme';
import WindowControls from '@/components/window-controls';
import { sanitizeEntryContent } from '@/lib/entry-content';
import { cn } from '@/utils/tailwind';

type FeedWorkspaceProps = {
  metadata: AppMetadata;
  initialStatus: LocalServiceStatus;
  initialFeeds: Feed[];
  initialFolders?: Folder[];
  initialFolderError?: string | null;
  initialMonitorError?: MonitorError | null;
};

type MonitorError = {
  kind: 'service-status' | 'feed-list';
  title: string;
  message: string;
};

type WorkspaceSelection =
  | { kind: 'all-entries' }
  | { kind: 'feed'; feedId: string }
  | { kind: 'all-sources'; feedId: string | null }
  | { kind: 'needs-attention'; feedId: string | null }
  | { kind: 'folder'; folderId: string; feedId: string | null };

type OpmlDialogState =
  | { stage: 'preview'; session: OpmlImportSession }
  | { stage: 'importing'; session: OpmlImportSession }
  | { stage: 'result'; fileName: string; result: OpmlImportResult };

type FeedDiscoveryDialogState =
  { stage: 'input' } | { stage: 'choosing'; candidates: FeedDiscoveryCandidate[]; selectedUrl: string };

type Notice = {
  kind: 'success' | 'info' | 'error';
  title: string;
  description: string;
  requestId?: string;
};

const ENTRY_PAGE_LIMIT = 50;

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

const compactDateFormatter = new Intl.DateTimeFormat('zh-CN', {
  month: 'short',
  day: 'numeric',
});

export default function FeedWorkspace({
  metadata,
  initialFeeds,
  initialFolders = [],
  initialFolderError = null,
  initialStatus,
  initialMonitorError = null,
}: FeedWorkspaceProps): ReactElement {
  const [serviceStatus, setServiceStatus] = useState(initialStatus);
  const [feeds, setFeeds] = useState(initialFeeds);
  const [folders, setFolders] = useState(initialFolders);
  const [selection, setSelection] = useState<WorkspaceSelection>({ kind: 'all-entries' });
  const [entries, setEntries] = useState<Entry[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [entriesVersion, setEntriesVersion] = useState(0);
  const [isLoadingEntries, setIsLoadingEntries] = useState(initialStatus.status === 'ready');
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [entriesError, setEntriesError] = useState<Notice | null>(null);
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [feedDiscoveryDialog, setFeedDiscoveryDialog] = useState<FeedDiscoveryDialogState>({ stage: 'input' });
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [dialogNotice, setDialogNotice] = useState<Notice | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [refreshingFeedId, setRefreshingFeedId] = useState<string | null>(null);
  const [monitorError, setMonitorError] = useState<MonitorError | null>(initialMonitorError);
  const [folderMonitorError, setFolderMonitorError] = useState<string | null>(initialFolderError);
  const [opmlDialog, setOpmlDialog] = useState<OpmlDialogState | null>(null);
  const [opmlDialogNotice, setOpmlDialogNotice] = useState<Notice | null>(null);
  const [opmlNotice, setOpmlNotice] = useState<Notice | null>(null);
  const [isSelectingOpml, setIsSelectingOpml] = useState(false);
  const [isExportingOpml, setIsExportingOpml] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const feedsById = useMemo(() => new Map(feeds.map((feed) => [feed.id, feed])), [feeds]);
  const foldersById = useMemo(() => new Map(folders.map((folder) => [folder.id, folder])), [folders]);
  const entriesById = useMemo(() => new Map(entries.map((entry) => [entry.id, entry])), [entries]);
  const selectedEntry = selectedEntryId === null ? null : (entriesById.get(selectedEntryId) ?? null);
  const attentionFeeds = useMemo(() => feeds.filter((feed) => feed.lastError !== null), [feeds]);
  const readingFeedId = selection.kind === 'feed' ? selection.feedId : null;
  const readingFeed = readingFeedId === null ? null : (feedsById.get(readingFeedId) ?? null);
  const managementFeeds =
    selection.kind === 'needs-attention'
      ? attentionFeeds
      : selection.kind === 'folder'
        ? feeds.filter((feed) => feed.folderId === selection.folderId)
        : feeds;
  const managementFeedId =
    selection.kind === 'all-sources' || selection.kind === 'needs-attention' || selection.kind === 'folder'
      ? selection.feedId
      : null;
  const selectedManagementFeed =
    (managementFeedId === null ? null : managementFeeds.find((feed) => feed.id === managementFeedId)) ??
    managementFeeds[0] ??
    null;
  const entryCount = feeds.reduce((count, feed) => count + feed.entryCount, 0);
  const isReadingMode = selection.kind === 'all-entries' || selection.kind === 'feed';
  const managementTitle =
    selection.kind === 'needs-attention'
      ? '需要处理'
      : selection.kind === 'folder'
        ? (foldersById.get(selection.folderId)?.name ?? '文件夹')
        : '全部来源';

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    let previousStatus = initialStatus.status;

    const poll = async (): Promise<void> => {
      try {
        const nextStatus = await getLocalServiceStatus();
        if (cancelled) return;
        setMonitorError((current) => (current?.kind === 'service-status' ? null : current));
        setServiceStatus(nextStatus);
        if (nextStatus.status === 'ready' && previousStatus !== 'ready') {
          try {
            const nextFeeds = await listFeeds();
            if (!cancelled) {
              setFeeds(nextFeeds);
              setMonitorError((current) => (current?.kind === 'feed-list' ? null : current));
            }
          } catch (error) {
            if (!cancelled) {
              setMonitorError({
                kind: 'feed-list',
                title: '无法读取来源列表',
                message: error instanceof Error ? error.message : String(error),
              });
            }
          }
          try {
            const nextFolders = await listFolders();
            if (!cancelled) {
              setFolders(nextFolders);
              setFolderMonitorError(null);
            }
          } catch (error) {
            if (!cancelled) {
              setFolderMonitorError(error instanceof Error ? error.message : String(error));
            }
          }
        }
        previousStatus = nextStatus.status;
        timer = setTimeout(() => void poll(), nextStatus.status === 'starting' ? 250 : 1_000);
      } catch (error) {
        if (!cancelled) {
          setMonitorError({
            kind: 'service-status',
            title: '无法读取本地服务状态',
            message: error instanceof Error ? error.message : String(error),
          });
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

  useEffect(() => {
    if (serviceStatus.status !== 'ready') return;
    if (selection.kind !== 'all-entries' && selection.kind !== 'feed') return;

    let cancelled = false;
    setIsLoadingEntries(true);
    setEntriesError(null);
    const request =
      selection.kind === 'all-entries'
        ? listAllEntries({ limit: ENTRY_PAGE_LIMIT })
        : listEntries(selection.feedId, { limit: ENTRY_PAGE_LIMIT });

    void request
      .then((page) => {
        if (cancelled) return;
        setEntries(page.entries);
        setNextCursor(page.nextCursor);
        setSelectedEntryId((current) =>
          current !== null && page.entries.some((entry) => entry.id === current)
            ? current
            : (page.entries[0]?.id ?? null),
        );
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setEntries([]);
        setNextCursor(null);
        setSelectedEntryId(null);
        setEntriesError(toErrorNotice(error, '读取条目失败'));
      })
      .finally(() => {
        if (!cancelled) setIsLoadingEntries(false);
      });

    return () => {
      cancelled = true;
    };
  }, [entriesVersion, selection.kind, readingFeedId, serviceStatus.status]);

  const resetAddDialog = (): void => {
    setUrl('');
    setFeedDiscoveryDialog({ stage: 'input' });
    setFieldError(null);
    setDialogNotice(null);
  };

  const closeAddDialog = (): void => {
    setAddDialogOpen(false);
    resetAddDialog();
  };

  const handleDialogOpenChange = (open: boolean): void => {
    if (!open && isSubmitting) return;
    setAddDialogOpen(open);
    if (!open) resetAddDialog();
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (feedDiscoveryDialog.stage === 'input') {
      const validationError = validateFeedUrl(url);
      if (validationError !== null) {
        setFieldError(validationError);
        return;
      }
    }

    setFieldError(null);
    setDialogNotice(null);
    setNotice(null);
    setIsSubmitting(true);
    try {
      let selectedUrl: string;
      if (feedDiscoveryDialog.stage === 'input') {
        const discovery = await discoverFeed({ url: url.trim() });
        const firstCandidate = discovery.candidates[0];
        if (firstCandidate === undefined) {
          throw new Error('Feed discovery returned no candidates');
        }
        if (discovery.candidates.length > 1) {
          setFeedDiscoveryDialog({
            stage: 'choosing',
            candidates: discovery.candidates,
            selectedUrl: firstCandidate.url,
          });
          return;
        }
        selectedUrl = firstCandidate.url;
      } else {
        selectedUrl = feedDiscoveryDialog.selectedUrl;
      }

      const result = await createFeed({ url: selectedUrl });
      setFeeds((current) => [result.feed, ...current.filter((feed) => feed.id !== result.feed.id)]);
      setSelection({ kind: 'feed', feedId: result.feed.id });
      setEntriesVersion((current) => current + 1);
      toast.success(`已订阅 ${result.feed.title}`, {
        description:
          result.insertedEntryCount > 0 ? `新增 ${result.insertedEntryCount} 篇条目` : '订阅成功，当前来源暂时没有条目',
      });
      closeAddDialog();
    } catch (error) {
      if (error instanceof FeedActionError && error.code === 'FEED_ALREADY_EXISTS') {
        const existingFeedId = error.existingFeedId;
        if (existingFeedId !== undefined) setSelection({ kind: 'feed', feedId: existingFeedId });
        toast.info('这个来源已经在订阅列表中', {
          description: '已定位到现有来源，没有重复写入。',
        });
        closeAddDialog();
      } else {
        setDialogNotice(toErrorNotice(error, '添加订阅失败'));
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
      const title =
        result.status === 'updated'
          ? `新增 ${result.insertedEntryCount} 篇条目`
          : result.status === 'not-modified'
            ? '服务器确认没有更新'
            : '完成检查但没有新条目';
      const toastOptions = {
        description: `检查完成于 ${formatTimestamp(result.checkedAtMs)}`,
      };
      if (result.status === 'updated') toast.success(title, toastOptions);
      else toast.info(title, toastOptions);
      if (selection.kind === 'feed' && selection.feedId === feedId) {
        setEntriesVersion((current) => current + 1);
      }
    } catch (error) {
      setNotice(toErrorNotice(error, '刷新来源失败'));
      try {
        setFeeds(await listFeeds());
        setMonitorError((current) => (current?.kind === 'feed-list' ? null : current));
      } catch (listError) {
        setMonitorError({
          kind: 'feed-list',
          title: '无法读取来源列表',
          message: listError instanceof Error ? listError.message : String(listError),
        });
      }
    } finally {
      setRefreshingFeedId(null);
    }
  };

  const handleLoadMore = async (): Promise<void> => {
    if (nextCursor === null || isLoadingMore) return;
    setIsLoadingMore(true);
    setEntriesError(null);
    try {
      const page =
        selection.kind === 'all-entries'
          ? await listAllEntries({ cursor: nextCursor, limit: ENTRY_PAGE_LIMIT })
          : selection.kind === 'feed'
            ? await listEntries(selection.feedId, { cursor: nextCursor, limit: ENTRY_PAGE_LIMIT })
            : null;
      if (page === null) return;
      setEntries((current) => {
        const known = new Set(current.map((entry) => entry.id));
        return [...current, ...page.entries.filter((entry) => !known.has(entry.id))];
      });
      setNextCursor(page.nextCursor);
    } catch (error) {
      setEntriesError(toErrorNotice(error, '读取更多条目失败'));
    } finally {
      setIsLoadingMore(false);
    }
  };

  const handleSelectOpmlFile = async (): Promise<void> => {
    if (isSelectingOpml) return;
    setIsSelectingOpml(true);
    setOpmlNotice(null);
    setOpmlDialogNotice(null);
    try {
      const result = await selectOpmlImportFile();
      if (result.status === 'selected') setOpmlDialog({ stage: 'preview', session: result.session });
    } catch (error) {
      setOpmlNotice(toErrorNotice(error, '选择 OPML 文件失败'));
    } finally {
      setIsSelectingOpml(false);
    }
  };

  const handleCancelOpmlImport = async (): Promise<void> => {
    if (opmlDialog?.stage !== 'preview') return;
    setOpmlDialogNotice(null);
    try {
      await cancelOpmlImport(opmlDialog.session.sessionId);
      setOpmlDialog(null);
    } catch (error) {
      setOpmlDialogNotice(toErrorNotice(error, '取消 OPML 导入失败'));
    }
  };

  const reloadFeedsAndFolders = async (): Promise<void> => {
    const [feedResult, folderResult] = await Promise.allSettled([listFeeds(), listFolders()]);

    if (feedResult.status === 'fulfilled') {
      setFeeds(feedResult.value);
      setMonitorError((current) => (current?.kind === 'feed-list' ? null : current));
    } else {
      setMonitorError({
        kind: 'feed-list',
        title: '无法读取来源列表',
        message: feedResult.reason instanceof Error ? feedResult.reason.message : String(feedResult.reason),
      });
    }

    if (folderResult.status === 'fulfilled') {
      setFolders(folderResult.value);
      setFolderMonitorError(null);
    } else {
      setFolderMonitorError(
        folderResult.reason instanceof Error ? folderResult.reason.message : String(folderResult.reason),
      );
    }

    setSelection((current) => {
      if (
        current.kind === 'folder' &&
        folderResult.status === 'fulfilled' &&
        !folderResult.value.some((folder) => folder.id === current.folderId)
      ) {
        return {
          kind: 'all-sources',
          feedId: feedResult.status === 'fulfilled' ? (feedResult.value[0]?.id ?? null) : null,
        };
      }
      if (
        current.kind === 'feed' &&
        feedResult.status === 'fulfilled' &&
        !feedResult.value.some((feed) => feed.id === current.feedId)
      ) {
        return { kind: 'all-sources', feedId: feedResult.value[0]?.id ?? null };
      }
      return current;
    });
  };

  const handleConfirmOpmlImport = async (): Promise<void> => {
    if (opmlDialog?.stage !== 'preview') return;
    const session = opmlDialog.session;
    setOpmlDialogNotice(null);
    setOpmlDialog({ stage: 'importing', session });
    try {
      const result = await confirmOpmlImport(session.sessionId);
      setOpmlDialog({ stage: 'result', fileName: session.fileName, result });
      await reloadFeedsAndFolders();
      const toastOptions = {
        description: `新增 ${result.summary.createdCount}，重复 ${result.summary.duplicateCount}，失败 ${result.summary.failedCount}`,
      };
      if (result.summary.failedCount === 0) toast.success('OPML 导入完成', toastOptions);
      else toast.info('OPML 导入完成，部分来源失败', toastOptions);
    } catch (error) {
      setOpmlDialog({ stage: 'preview', session });
      setOpmlDialogNotice(toErrorNotice(error, '导入 OPML 失败'));
    }
  };

  const handleExportOpml = async (): Promise<void> => {
    if (isExportingOpml) return;
    setIsExportingOpml(true);
    setOpmlNotice(null);
    try {
      const result = await exportOpmlToFile();
      if (result.status === 'saved') {
        toast.success(`已导出 ${result.fileName}`, { description: 'OPML 文件已完整保存。' });
      }
    } catch (error) {
      setOpmlNotice(toErrorNotice(error, '导出 OPML 失败'));
    } finally {
      setIsExportingOpml(false);
    }
  };

  const handleOpmlDialogOpenChange = (open: boolean): void => {
    if (open || opmlDialog === null || opmlDialog.stage === 'importing') return;
    if (opmlDialog.stage === 'preview') {
      void handleCancelOpmlImport();
      return;
    }
    setOpmlDialog(null);
  };

  return (
    <>
      <Dialog onOpenChange={handleDialogOpenChange} open={addDialogOpen}>
        <div className="grid h-full min-h-0 min-w-[920px] grid-rows-[36px_minmax(0,1fr)] overflow-hidden bg-background">
          <AppTitlebar feedsById={feedsById} foldersById={foldersById} metadata={metadata} selection={selection} />
          <div className="reader-workspace grid min-h-0 grid-cols-[260px_400px_minmax(0,1fr)] overflow-hidden">
            <FeedSidebar
              attentionCount={attentionFeeds.length}
              canAddFeed={serviceStatus.status === 'ready'}
              entryCount={entryCount}
              feeds={feeds}
              folders={folders}
              metadata={metadata}
              onSelectAllEntries={() => setSelection({ kind: 'all-entries' })}
              onSelectAllSources={() => setSelection({ kind: 'all-sources', feedId: feeds[0]?.id ?? null })}
              onSelectFeed={(feedId) => setSelection({ kind: 'feed', feedId })}
              onSelectFolder={(folderId) =>
                setSelection({
                  kind: 'folder',
                  folderId,
                  feedId: feeds.find((feed) => feed.folderId === folderId)?.id ?? null,
                })
              }
              onSelectNeedsAttention={() =>
                setSelection({ kind: 'needs-attention', feedId: attentionFeeds[0]?.id ?? null })
              }
              selection={selection}
              serviceStatus={serviceStatus}
            />

            {serviceStatus.status === 'starting' ? (
              <StartingState />
            ) : serviceStatus.status === 'failed' || serviceStatus.status === 'interrupted' ? (
              <LifecycleFailure status={serviceStatus} />
            ) : isReadingMode ? (
              <>
                <EntryListPane
                  entries={entries}
                  error={entriesError}
                  feed={readingFeed}
                  feedsById={feedsById}
                  isLoading={isLoadingEntries}
                  isLoadingMore={isLoadingMore}
                  isRefreshing={readingFeed !== null && refreshingFeedId === readingFeed.id}
                  nextCursor={nextCursor}
                  notice={notice}
                  onLoadMore={() => void handleLoadMore()}
                  onRefresh={readingFeed === null ? null : () => void handleRefresh(readingFeed.id)}
                  onRetry={() => setEntriesVersion((current) => current + 1)}
                  onSelectEntry={setSelectedEntryId}
                  selectedEntryId={selectedEntryId}
                  selection={selection}
                  showAddFeed={feeds.length === 0}
                />
                <ArticlePane
                  entry={selectedEntry}
                  feed={selectedEntry === null ? null : (feedsById.get(selectedEntry.feedId) ?? null)}
                  key={selectedEntry?.id ?? 'empty-article'}
                />
              </>
            ) : (
              <>
                <SourceListPane
                  feeds={managementFeeds}
                  isExportingOpml={isExportingOpml}
                  isSelectingOpml={isSelectingOpml}
                  mode={selection.kind}
                  notice={opmlNotice}
                  onExportOpml={() => void handleExportOpml()}
                  onSelectFeed={(feedId) => {
                    if (selection.kind === 'folder') {
                      setSelection({ kind: 'folder', folderId: selection.folderId, feedId });
                    } else {
                      setSelection({ kind: selection.kind, feedId });
                    }
                  }}
                  onSelectOpml={() => void handleSelectOpmlFile()}
                  selectedFeedId={selectedManagementFeed?.id ?? null}
                  title={managementTitle}
                />
                <SourceDetailPane
                  feed={selectedManagementFeed}
                  isRefreshing={selectedManagementFeed !== null && refreshingFeedId === selectedManagementFeed.id}
                  notice={notice}
                  onRead={(feedId) => setSelection({ kind: 'feed', feedId })}
                  onRefresh={(feedId) => void handleRefresh(feedId)}
                />
              </>
            )}
          </div>

          {monitorError === null && folderMonitorError === null ? null : (
            <div className="pointer-events-none absolute right-4 top-12 z-20 flex w-[360px] flex-col gap-2">
              {monitorError === null ? null : (
                <Alert variant="destructive">
                  <TriangleAlertIcon />
                  <AlertTitle>{monitorError.title}</AlertTitle>
                  <AlertDescription>{monitorError.message}</AlertDescription>
                </Alert>
              )}
              {folderMonitorError === null ? null : (
                <Alert variant="destructive">
                  <TriangleAlertIcon />
                  <AlertTitle>无法读取文件夹列表</AlertTitle>
                  <AlertDescription>{folderMonitorError}</AlertDescription>
                </Alert>
              )}
            </div>
          )}
        </div>

        {serviceStatus.status === 'ready' ? (
          <AddFeedDialogContent
            dialogNotice={dialogNotice}
            discoveryState={feedDiscoveryDialog}
            fieldError={fieldError}
            inputRef={inputRef}
            isSubmitting={isSubmitting}
            onSubmit={(event) => void handleSubmit(event)}
            onSelectCandidate={(selectedUrl) =>
              setFeedDiscoveryDialog((current) =>
                current.stage === 'choosing' ? { ...current, selectedUrl } : current,
              )
            }
            setUrl={(value) => {
              setUrl(value);
              setFieldError(null);
              setDialogNotice(null);
            }}
            url={url}
          />
        ) : null}
      </Dialog>

      <Dialog onOpenChange={handleOpmlDialogOpenChange} open={opmlDialog !== null}>
        {opmlDialog === null ? null : (
          <OpmlImportDialogContent
            notice={opmlDialogNotice}
            onCancel={() => void handleCancelOpmlImport()}
            onConfirm={() => void handleConfirmOpmlImport()}
            onDone={() => setOpmlDialog(null)}
            onSelectAnother={() => {
              setOpmlDialog(null);
              void handleSelectOpmlFile();
            }}
            state={opmlDialog}
          />
        )}
      </Dialog>
    </>
  );
}

function AppTitlebar({
  metadata,
  selection,
  feedsById,
  foldersById,
}: {
  metadata: AppMetadata;
  selection: WorkspaceSelection;
  feedsById: Map<string, Feed>;
  foldersById: Map<string, Folder>;
}): ReactElement {
  let context = '全部条目';
  if (selection.kind === 'all-sources') context = '全部来源';
  if (selection.kind === 'needs-attention') context = '需要处理';
  if (selection.kind === 'feed') context = feedsById.get(selection.feedId)?.title ?? '来源';
  if (selection.kind === 'folder') context = foldersById.get(selection.folderId)?.name ?? '文件夹';

  return (
    <header
      aria-label="应用标题栏"
      className="app-titlebar drag-region relative z-10 flex h-9 items-center bg-background pl-[84px] text-xs text-muted-foreground"
      data-testid="app-titlebar"
      role="banner"
    >
      <div className="flex h-full min-w-0 translate-y-px items-center" data-testid="titlebar-content">
        <span className="font-medium text-foreground">阅读器</span>
        <span aria-hidden="true" className="px-1.5 text-border">
          /
        </span>
        <span className="truncate">{context}</span>
      </div>
      <div className="no-drag ml-auto flex h-9 items-center pr-1">
        <ToggleTheme />
        {metadata.platform === 'darwin' ? null : <WindowControls className="h-9" />}
      </div>
    </header>
  );
}

type FeedSidebarProps = {
  attentionCount: number;
  canAddFeed: boolean;
  entryCount: number;
  feeds: Feed[];
  folders: Folder[];
  metadata: AppMetadata;
  onSelectAllEntries: () => void;
  onSelectAllSources: () => void;
  onSelectFeed: (feedId: string) => void;
  onSelectFolder: (folderId: string) => void;
  onSelectNeedsAttention: () => void;
  selection: WorkspaceSelection;
  serviceStatus: LocalServiceStatus;
};

function FeedSidebar(props: FeedSidebarProps): ReactElement {
  const folderTree = useMemo(() => buildFolderTree(props.folders), [props.folders]);
  const feedsByFolderId = useMemo(() => {
    const grouped = new Map<string | null, Feed[]>();
    for (const feed of props.feeds) {
      const group = grouped.get(feed.folderId) ?? [];
      group.push(feed);
      grouped.set(feed.folderId, group);
    }
    return grouped;
  }, [props.feeds]);

  return (
    <aside aria-label="订阅导航" className="flex min-h-0 flex-col border-r bg-secondary" data-testid="app-sidebar">
      <div className="flex items-center gap-2 px-[18px] pb-3 pt-4" data-testid="app-sidebar-brand">
        <span aria-hidden="true" className="size-2 shrink-0 rotate-45 rounded-[2px] bg-foreground" />
        <span className="min-w-0 flex-1 truncate font-serif text-lg font-semibold leading-none tracking-[-0.02em]">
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

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3 [scrollbar-gutter:stable]">
        <SidebarLabel>Library</SidebarLabel>
        <SidebarNavButton
          active={props.selection.kind === 'all-entries'}
          count={props.entryCount}
          icon={InboxIcon}
          label="全部条目"
          onClick={props.onSelectAllEntries}
        />
        <SidebarNavButton
          active={props.selection.kind === 'all-sources'}
          count={props.feeds.length}
          icon={Layers3Icon}
          label="全部来源"
          onClick={props.onSelectAllSources}
        />
        <SidebarNavButton
          active={props.selection.kind === 'needs-attention'}
          count={props.attentionCount}
          icon={TriangleAlertIcon}
          label="需要处理"
          onClick={props.onSelectNeedsAttention}
        />

        <Separator className="my-2" />
        <SidebarLabel>Sources</SidebarLabel>
        <div className="flex flex-col gap-0.5" data-testid="app-sidebar-sources">
          {props.feeds.length === 0 ? (
            <p className="px-2 py-3 text-xs leading-5 text-muted-foreground">添加订阅后，来源会在这里持续更新。</p>
          ) : (
            <>
              {(feedsByFolderId.get(null) ?? []).map((feed) => (
                <SidebarFeedButton
                  active={props.selection.kind === 'feed' && props.selection.feedId === feed.id}
                  depth={0}
                  feed={feed}
                  key={feed.id}
                  onSelect={props.onSelectFeed}
                />
              ))}
              {folderTree.map((folder) => (
                <SidebarFolderNode
                  feedsByFolderId={feedsByFolderId}
                  folder={folder}
                  key={folder.id}
                  onSelectFeed={props.onSelectFeed}
                  onSelectFolder={props.onSelectFolder}
                  selection={props.selection}
                />
              ))}
            </>
          )}
        </div>
      </div>

      <div className="border-t px-3.5 py-3">
        <div className="flex items-center gap-2.5">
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
      </div>
    </aside>
  );
}

type FolderTreeNode = Folder & { children: FolderTreeNode[] };

function buildFolderTree(folders: Folder[]): FolderTreeNode[] {
  const validatedFolders = folderListSchema.parse(folders);
  const nodes = new Map(validatedFolders.map((folder) => [folder.id, { ...folder, children: [] as FolderTreeNode[] }]));
  const roots: FolderTreeNode[] = [];
  for (const folder of validatedFolders) {
    const node = nodes.get(folder.id);
    if (node === undefined) throw new Error('Cannot build folder tree because a folder node is missing.');
    if (folder.parentId === null) {
      roots.push(node);
      continue;
    }
    const parent = nodes.get(folder.parentId);
    if (parent === undefined) throw new Error('Cannot build folder tree because a parent node is missing.');
    parent.children.push(node);
  }
  return roots;
}

function SidebarFolderNode({
  depth = 0,
  feedsByFolderId,
  folder,
  onSelectFeed,
  onSelectFolder,
  selection,
}: {
  depth?: number;
  feedsByFolderId: Map<string | null, Feed[]>;
  folder: FolderTreeNode;
  onSelectFeed: (feedId: string) => void;
  onSelectFolder: (folderId: string) => void;
  selection: WorkspaceSelection;
}): ReactElement {
  const directFeeds = feedsByFolderId.get(folder.id) ?? [];
  const isActive = selection.kind === 'folder' && selection.folderId === folder.id;
  return (
    <div>
      <button
        aria-current={isActive ? 'true' : undefined}
        aria-label={`查看文件夹 ${folder.name} ${directFeeds.length}`}
        className={cn(
          'flex h-8 w-full items-center gap-2 rounded-md pr-2 text-left text-[13px] transition-colors',
          isActive ? 'bg-accent font-medium text-foreground' : 'hover:bg-muted',
        )}
        onClick={() => onSelectFolder(folder.id)}
        style={{ paddingLeft: `${8 + depth * 14}px` }}
        type="button"
      >
        <FolderIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate">{folder.name}</span>
        <span className="font-mono text-[10px] text-muted-foreground">{directFeeds.length}</span>
      </button>
      {directFeeds.map((feed) => (
        <SidebarFeedButton
          active={selection.kind === 'feed' && selection.feedId === feed.id}
          depth={depth + 1}
          feed={feed}
          key={feed.id}
          onSelect={onSelectFeed}
        />
      ))}
      {folder.children.map((child) => (
        <SidebarFolderNode
          depth={depth + 1}
          feedsByFolderId={feedsByFolderId}
          folder={child}
          key={child.id}
          onSelectFeed={onSelectFeed}
          onSelectFolder={onSelectFolder}
          selection={selection}
        />
      ))}
    </div>
  );
}

function SidebarFeedButton({
  active,
  depth,
  feed,
  onSelect,
}: {
  active: boolean;
  depth: number;
  feed: Feed;
  onSelect: (feedId: string) => void;
}): ReactElement {
  return (
    <button
      aria-current={active ? 'true' : undefined}
      aria-label={`阅读来源 ${feed.title}`}
      className={cn(
        'flex min-h-9 w-full items-center gap-2 rounded-md pr-2 py-1.5 text-left text-[13px] transition-colors',
        active ? 'bg-accent font-medium text-foreground' : 'hover:bg-muted',
      )}
      onClick={() => onSelect(feed.id)}
      style={{ paddingLeft: `${8 + depth * 14}px` }}
      type="button"
    >
      <span
        aria-hidden="true"
        className={cn('size-1.5 shrink-0 rounded-full', feed.lastError === null ? 'bg-signal' : 'bg-destructive')}
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate">{feed.title}</span>
        <span className="block truncate font-mono text-[10px] text-muted-foreground">{domainFor(feed.url)}</span>
      </span>
      <span className={cn('font-mono text-[10px]', active ? 'text-foreground' : 'text-muted-foreground')}>
        {feed.entryCount}
      </span>
    </button>
  );
}

function SidebarLabel({ children }: { children: string }): ReactElement {
  return (
    <div className="px-2 pb-1 pt-3 font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
      {children}
    </div>
  );
}

function SidebarNavButton({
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
    <button
      aria-current={active ? 'page' : undefined}
      aria-label={`${label} ${count}`}
      className={cn(
        'flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-[13px] transition-colors',
        active ? 'bg-accent font-medium text-foreground' : 'text-secondary-foreground hover:bg-muted',
      )}
      onClick={onClick}
      type="button"
    >
      <Icon aria-hidden="true" className="size-3.5 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate text-left">{label}</span>
      <span className="font-mono text-[10px] text-muted-foreground">{count}</span>
    </button>
  );
}

type EntryListPaneProps = {
  entries: Entry[];
  error: Notice | null;
  feed: Feed | null;
  feedsById: Map<string, Feed>;
  isLoading: boolean;
  isLoadingMore: boolean;
  isRefreshing: boolean;
  nextCursor: string | null;
  notice: Notice | null;
  onLoadMore: () => void;
  onRefresh: (() => void) | null;
  onRetry: () => void;
  onSelectEntry: (entryId: string) => void;
  selectedEntryId: string | null;
  selection: Extract<WorkspaceSelection, { kind: 'all-entries' | 'feed' }>;
  showAddFeed: boolean;
};

function EntryListPane(props: EntryListPaneProps): ReactElement {
  const title = props.selection.kind === 'all-entries' ? '全部条目' : (props.feed?.title ?? '来源条目');

  return (
    <section className="flex min-h-0 min-w-0 flex-col border-r bg-background" data-testid="entries-pane">
      <header className="flex min-h-[66px] items-start gap-3 border-b px-5 py-3.5">
        <div className="min-w-0 flex-1">
          <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Reading</div>
          <h1 className="truncate font-serif text-xl font-semibold tracking-[-0.02em]">{title}</h1>
        </div>
        {props.onRefresh === null ? null : (
          <Button
            aria-label="刷新来源"
            disabled={props.isRefreshing}
            onClick={props.onRefresh}
            size="sm"
            variant="outline"
          >
            {props.isRefreshing ? <Spinner /> : <RefreshCwIcon />}
            {props.isRefreshing ? '正在刷新' : '刷新来源'}
          </Button>
        )}
      </header>

      {props.notice === null ? null : (
        <div className="border-b p-3">
          <NoticeAlert notice={props.notice} />
        </div>
      )}
      {props.error === null ? null : (
        <div className="border-b p-3">
          <NoticeAlert notice={props.error} />
          <Button className="mt-2" onClick={props.onRetry} size="sm" variant="outline">
            <RefreshCwIcon />
            重试读取
          </Button>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
        {props.isLoading ? (
          <EntryListSkeleton />
        ) : props.entries.length === 0 ? (
          <EntryListEmpty showAddFeed={props.showAddFeed} />
        ) : (
          <ol>
            {props.entries.map((entry) => {
              const source = props.feedsById.get(entry.feedId);
              const isSelected = entry.id === props.selectedEntryId;
              return (
                <li className="entry-list-item border-b" key={entry.id}>
                  <button
                    aria-current={isSelected ? 'true' : undefined}
                    aria-label={`阅读条目 ${entry.title}`}
                    className={cn(
                      'w-full px-5 py-4 text-left transition-colors',
                      isSelected ? 'bg-accent' : 'hover:bg-secondary/70',
                    )}
                    onClick={() => props.onSelectEntry(entry.id)}
                    type="button"
                  >
                    <div className="truncate font-mono text-[10px] uppercase tracking-[0.08em] text-primary">
                      {source?.title ?? domainForNullable(entry.url) ?? '未知来源'}
                    </div>
                    <h2 className="mt-1.5 line-clamp-2 font-serif text-[17px] font-semibold leading-[1.22] tracking-[-0.015em]">
                      {entry.title}
                    </h2>
                    {entry.summary === null ? null : (
                      <p className="mt-1.5 line-clamp-2 text-xs leading-5 text-muted-foreground">{entry.summary}</p>
                    )}
                    <div className="mt-2.5 flex items-center gap-2 font-mono text-[10px] text-muted-foreground">
                      <span>{formatCompactTimestamp(entry.publishedAtMs ?? entry.createdAtMs)}</span>
                      {entry.author === null ? null : (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="truncate">{entry.author}</span>
                        </>
                      )}
                    </div>
                  </button>
                </li>
              );
            })}
          </ol>
        )}
        {props.nextCursor === null ? null : (
          <div className="p-4 text-center">
            <Button disabled={props.isLoadingMore} onClick={props.onLoadMore} variant="outline">
              {props.isLoadingMore ? <Spinner /> : null}
              {props.isLoadingMore ? '正在读取' : '加载更多'}
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}

function EntryListEmpty({ showAddFeed }: { showAddFeed: boolean }): ReactElement {
  return (
    <div className="flex min-h-full flex-col items-center justify-center px-8 py-12 text-center">
      <BookOpenIcon aria-hidden="true" className="size-8 text-muted-foreground" />
      <h2 className="mt-5 font-serif text-2xl font-semibold tracking-[-0.025em]">还没有可阅读的条目</h2>
      <p className="mt-2 max-w-xs text-sm leading-6 text-muted-foreground">
        {showAddFeed ? '添加一份公开 Feed，真实内容会保存在本地数据库中。' : '这个范围当前没有保存的条目。'}
      </p>
      {showAddFeed ? (
        <DialogTrigger asChild>
          <Button className="mt-5" data-testid="empty-add-feed">
            <PlusIcon />
            添加订阅
          </Button>
        </DialogTrigger>
      ) : null}
    </div>
  );
}

function EntryListSkeleton(): ReactElement {
  return (
    <div className="space-y-0">
      {Array.from({ length: 5 }, (_, index) => (
        <div className="border-b px-5 py-4" key={index}>
          <Skeleton className="h-2.5 w-24" />
          <Skeleton className="mt-3 h-5 w-full" />
          <Skeleton className="mt-2 h-3.5 w-4/5" />
          <Skeleton className="mt-3 h-2.5 w-20" />
        </div>
      ))}
    </div>
  );
}

type ArticlePaneProps = {
  entry: Entry | null;
  feed: Feed | null;
};

function ArticlePane(props: ArticlePaneProps): ReactElement {
  const [linkError, setLinkError] = useState<string | null>(null);
  const content = useMemo(() => {
    if (props.entry === null) return null;
    return sanitizeEntryContent({
      html: props.entry.contentHtml ?? textAsHtml(props.entry.contentText ?? props.entry.summary ?? ''),
      baseUrl: props.entry.url,
      imageMode: 'automatic',
    });
  }, [props.entry]);
  const sanitizedHtml = useMemo(() => ({ __html: content?.html ?? '' }), [content?.html]);

  const handleArticleClick = (event: MouseEvent<HTMLElement>): void => {
    if (!(event.target instanceof Element)) return;
    const anchor = event.target.closest<HTMLAnchorElement>('a[href]');
    if (anchor === null || !event.currentTarget.contains(anchor)) return;
    event.preventDefault();
    setLinkError(null);
    void openExternalLink(anchor.href).catch((error: unknown) => {
      setLinkError(error instanceof Error ? error.message : String(error));
    });
  };

  const handleArticleImageError = (event: SyntheticEvent<HTMLElement>): void => {
    if (!(event.target instanceof HTMLImageElement)) return;
    const failed = document.createElement('span');
    failed.dataset.blockedImage = '';
    failed.textContent = `图片加载失败：${event.target.alt || '远程图片'}`;
    event.target.replaceWith(failed);
  };

  return (
    <section className="flex min-h-0 min-w-0 flex-col bg-background" data-testid="article-pane">
      {props.entry === null || content === null ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-10 text-center">
          <FileTextIcon aria-hidden="true" className="size-8 text-muted-foreground" />
          <h2 className="mt-5 font-serif text-2xl font-semibold tracking-[-0.025em]">选择一篇文章开始阅读</h2>
          <p className="mt-2 max-w-sm text-sm leading-6 text-muted-foreground">
            正文会在这个阅读区展开，不会离开本地应用。
          </p>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
          <article
            className="mx-auto max-w-[640px] px-12 pb-24 pt-12"
            onClick={handleArticleClick}
            onErrorCapture={handleArticleImageError}
          >
            <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-primary">
              {props.feed?.title ?? domainForNullable(props.entry.url) ?? '订阅文章'}
            </div>
            <h1 className="mt-3 text-balance font-serif text-[42px] font-semibold leading-[1.1] tracking-[-0.02em]">
              {props.entry.title}
            </h1>
            <div className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              {props.entry.author === null ? null : <span>{props.entry.author}</span>}
              <span>{formatTimestamp(props.entry.publishedAtMs ?? props.entry.createdAtMs)}</span>
              {props.entry.url === null ? null : (
                <a className="inline-flex items-center gap-1 text-primary hover:underline" href={props.entry.url}>
                  原文 <ExternalLinkIcon className="size-3" />
                </a>
              )}
            </div>
            {props.entry.summary === null ? null : (
              <p className="mt-8 border-l-2 border-primary pl-5 font-serif text-xl leading-8 text-muted-foreground">
                {props.entry.summary}
              </p>
            )}
            {linkError === null ? null : (
              <Alert className="mt-6" variant="destructive">
                <TriangleAlertIcon />
                <AlertTitle>无法打开外部链接</AlertTitle>
                <AlertDescription>{linkError}</AlertDescription>
              </Alert>
            )}
            <div className="entry-article mt-10" dangerouslySetInnerHTML={sanitizedHtml} />
          </article>
        </div>
      )}
    </section>
  );
}

function SourceListPane({
  feeds,
  isExportingOpml,
  isSelectingOpml,
  mode,
  notice,
  onExportOpml,
  onSelectFeed,
  onSelectOpml,
  selectedFeedId,
  title,
}: {
  feeds: Feed[];
  isExportingOpml: boolean;
  isSelectingOpml: boolean;
  mode: 'all-sources' | 'needs-attention' | 'folder';
  notice: Notice | null;
  onExportOpml: () => void;
  onSelectFeed: (feedId: string) => void;
  onSelectOpml: () => void;
  selectedFeedId: string | null;
  title: string;
}): ReactElement {
  return (
    <section className="flex min-h-0 min-w-0 flex-col border-r bg-background" data-testid="sources-pane">
      <header className="flex min-h-[66px] items-start gap-2 border-b px-5 py-3.5">
        <div className="min-w-0 flex-1">
          <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Sources</div>
          <h1 className="truncate font-serif text-xl font-semibold tracking-[-0.02em]">{title}</h1>
        </div>
        <div className="flex shrink-0 gap-1">
          <Button disabled={isSelectingOpml || isExportingOpml} onClick={onSelectOpml} size="sm" variant="outline">
            {isSelectingOpml ? <Spinner /> : <UploadIcon data-icon="inline-start" />}
            {isSelectingOpml ? '选择中' : '导入 OPML'}
          </Button>
          <Button disabled={isSelectingOpml || isExportingOpml} onClick={onExportOpml} size="sm" variant="outline">
            {isExportingOpml ? <Spinner /> : <DownloadIcon data-icon="inline-start" />}
            {isExportingOpml ? '保存中' : '导出 OPML'}
          </Button>
        </div>
      </header>
      {notice === null ? null : (
        <div className="border-b p-3">
          <NoticeAlert notice={notice} />
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">
        {feeds.length === 0 ? (
          <div className="flex min-h-full flex-col items-center justify-center px-8 text-center">
            {mode === 'needs-attention' ? (
              <CircleCheckIcon aria-hidden="true" className="size-8 text-signal" />
            ) : (
              <RssIcon aria-hidden="true" className="size-8 text-muted-foreground" />
            )}
            <h2 className="mt-5 font-serif text-2xl font-semibold">
              {mode === 'needs-attention'
                ? '当前没有需要处理的来源'
                : mode === 'folder'
                  ? '这个文件夹没有直接归属的来源'
                  : '还没有订阅来源'}
            </h2>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              {mode === 'needs-attention'
                ? '所有来源最近一次检查都没有记录错误。'
                : mode === 'folder'
                  ? '子文件夹中的来源需要分别选择对应文件夹查看。'
                  : '使用左上角的添加按钮订阅公开 Feed。'}
            </p>
          </div>
        ) : (
          feeds.map((feed) => {
            const isSelected = feed.id === selectedFeedId;
            return (
              <button
                aria-current={isSelected ? 'true' : undefined}
                aria-label={`管理来源 ${feed.title}`}
                className={cn(
                  'source-list-item flex w-full items-start gap-3 border-b px-5 py-4 text-left transition-colors',
                  isSelected ? 'bg-accent' : 'hover:bg-secondary/70',
                )}
                key={feed.id}
                onClick={() => onSelectFeed(feed.id)}
                type="button"
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'mt-1.5 size-2 shrink-0 rounded-full',
                    feed.lastError === null ? 'bg-signal' : 'bg-destructive',
                  )}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-serif text-[17px] font-semibold">{feed.title}</span>
                  <span className="mt-1 block truncate text-xs text-muted-foreground">{feed.url}</span>
                  <span className="mt-2 block font-mono text-[10px] text-muted-foreground">
                    {feed.entryCount} 篇 · {formatLabel(feed.format)}
                  </span>
                </span>
                {feed.lastError === null ? null : <TriangleAlertIcon className="size-4 shrink-0 text-destructive" />}
              </button>
            );
          })
        )}
      </div>
    </section>
  );
}

function SourceDetailPane({
  feed,
  isRefreshing,
  notice,
  onRead,
  onRefresh,
}: {
  feed: Feed | null;
  isRefreshing: boolean;
  notice: Notice | null;
  onRead: (feedId: string) => void;
  onRefresh: (feedId: string) => void;
}): ReactElement {
  if (feed === null) {
    return (
      <section
        className="flex min-h-0 min-w-0 flex-col items-center justify-center px-10 text-center"
        data-testid="source-detail-pane"
      >
        <RssIcon aria-hidden="true" className="size-8 text-muted-foreground" />
        <h2 className="mt-5 font-serif text-2xl font-semibold">没有可显示的来源</h2>
      </section>
    );
  }

  return (
    <section className="min-h-0 min-w-0 overflow-y-auto" data-testid="source-detail-pane">
      <div className="mx-auto flex min-h-full max-w-[820px] flex-col px-10 py-10">
        <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-primary">
          {formatLabel(feed.format)} · {domainFor(feed.url)}
        </div>
        <h1 className="mt-3 text-balance font-serif text-[42px] font-semibold leading-[1.1] tracking-[-0.02em]">
          {feed.title}
        </h1>
        <p className="mt-5 max-w-2xl text-sm leading-6 text-muted-foreground">
          {feed.description ?? '该来源没有提供描述。'}
        </p>
        <div className="mt-6 flex flex-wrap gap-2">
          <Button onClick={() => onRead(feed.id)}>
            <BookOpenIcon />
            阅读条目
          </Button>
          <Button disabled={isRefreshing} onClick={() => onRefresh(feed.id)} variant="outline">
            {isRefreshing ? <Spinner /> : <RefreshCwIcon />}
            {isRefreshing ? '正在刷新' : '刷新来源'}
          </Button>
        </div>
        {notice === null ? null : (
          <div className="mt-6 max-w-xl">
            <NoticeAlert notice={notice} />
          </div>
        )}

        <Separator className="my-8" />
        <dl className="grid max-w-2xl grid-cols-2 gap-x-8 gap-y-6 text-sm">
          <SourceFact icon={DatabaseIcon} label="Feed URL" value={feed.url} />
          <SourceFact icon={FileTextIcon} label="已保存条目" value={String(feed.entryCount)} />
          <SourceFact icon={RefreshCwIcon} label="最近检查" value={formatTimestamp(feed.lastCheckedAtMs)} />
          <SourceFact
            icon={RefreshCwIcon}
            label="下次检查"
            value={formatTimestamp(feed.lastCheckedAtMs + DEFAULT_FEED_REFRESH_INTERVAL_MS)}
          />
          <SourceFact icon={CircleCheckIcon} label="最近成功" value={formatTimestamp(feed.lastSuccessfulAtMs)} />
          <SourceFact
            icon={ServerIcon}
            label="最近 HTTP"
            value={feed.lastHttpStatus === null ? '无响应' : String(feed.lastHttpStatus)}
          />
          <SourceFact icon={TriangleAlertIcon} label="连续失败" value={String(feed.consecutiveFailureCount)} />
        </dl>

        {feed.lastError === null ? (
          <div className="mt-10 flex max-w-2xl items-start gap-3 border-t pt-6">
            <CircleCheckIcon className="mt-0.5 size-5 shrink-0 text-signal" />
            <div>
              <h2 className="font-medium">来源状态正常</h2>
              <p className="mt-1 text-sm text-muted-foreground">最近一次抓取与解析已成功完成。</p>
            </div>
          </div>
        ) : (
          <Alert className="mt-10 max-w-2xl" variant="destructive">
            <TriangleAlertIcon />
            <AlertTitle>{feed.lastError.code}</AlertTitle>
            <AlertDescription>
              <p>{feed.lastError.message}</p>
              <p className="mt-2 font-mono text-[10px]">{formatTimestamp(feed.lastError.atMs)}</p>
            </AlertDescription>
          </Alert>
        )}
      </div>
    </section>
  );
}

function SourceFact({ icon: Icon, label, value }: { icon: LucideIcon; label: string; value: string }): ReactElement {
  return (
    <div className="flex min-w-0 gap-3">
      <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0">
        <dt className="text-xs text-muted-foreground">{label}</dt>
        <dd className="mt-1 break-all font-medium">{value}</dd>
      </div>
    </div>
  );
}

type AddFeedDialogContentProps = {
  dialogNotice: Notice | null;
  discoveryState: FeedDiscoveryDialogState;
  fieldError: string | null;
  inputRef: React.RefObject<HTMLInputElement | null>;
  isSubmitting: boolean;
  onSelectCandidate: (url: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  setUrl: (value: string) => void;
  url: string;
};

function AddFeedDialogContent(props: AddFeedDialogContentProps): ReactElement {
  const choosingState = props.discoveryState.stage === 'choosing' ? props.discoveryState : null;
  const isChoosing = choosingState !== null;
  return (
    <DialogContent className={isChoosing ? 'sm:max-w-lg' : 'sm:max-w-md'}>
      <DialogHeader>
        <DialogTitle>添加订阅</DialogTitle>
        <DialogDescription>
          {isChoosing
            ? '该网站公开了多个 Feed。请选择一个来源后再订阅。'
            : '输入公开网站或 Feed 地址，应用只读取页面明确声明的 RSS、Atom 或 JSON Feed。'}
        </DialogDescription>
      </DialogHeader>
      <form onSubmit={props.onSubmit}>
        <FieldGroup>
          {choosingState === null ? (
            <Field data-invalid={props.fieldError !== null}>
              <FieldLabel htmlFor="feed-url">网站或 Feed URL</FieldLabel>
              <Input
                aria-invalid={props.fieldError !== null}
                autoComplete="url"
                autoFocus
                disabled={props.isSubmitting}
                id="feed-url"
                onChange={(event) => props.setUrl(event.target.value)}
                placeholder="https://example.com/"
                ref={props.inputRef}
                type="url"
                value={props.url}
              />
              <FieldDescription>仅支持公开的 http(s) 地址；不会猜测固定 Feed 路径。</FieldDescription>
              <FieldError>{props.fieldError}</FieldError>
            </Field>
          ) : (
            <fieldset className="flex max-h-72 flex-col gap-2 overflow-y-auto pr-1">
              <legend className="sr-only">选择要订阅的 Feed</legend>
              {choosingState.candidates.map((candidate) => {
                const displayTitle = candidate.title ?? '未命名 Feed';
                return (
                  <label
                    className="flex cursor-pointer items-start gap-3 rounded-md border p-3 hover:bg-muted has-[:checked]:border-primary has-[:checked]:bg-primary/5"
                    key={candidate.url}
                  >
                    <input
                      aria-label={`${displayTitle} ${formatLabel(candidate.format)}`}
                      checked={choosingState.selectedUrl === candidate.url}
                      className="mt-1"
                      disabled={props.isSubmitting}
                      name="feed-discovery-candidate"
                      onChange={() => props.onSelectCandidate(candidate.url)}
                      type="radio"
                      value={candidate.url}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate font-medium">{displayTitle}</span>
                        <Badge variant="outline">{formatLabel(candidate.format)}</Badge>
                      </span>
                      <span className="mt-1 block break-all font-mono text-[10px] text-muted-foreground">
                        {candidate.url}
                      </span>
                    </span>
                  </label>
                );
              })}
            </fieldset>
          )}
          {props.dialogNotice === null ? null : <NoticeAlert notice={props.dialogNotice} />}
        </FieldGroup>
        <DialogFooter className="mt-5">
          <DialogClose asChild>
            <Button disabled={props.isSubmitting} type="button" variant="outline">
              取消
            </Button>
          </DialogClose>
          <Button disabled={props.isSubmitting} type="submit">
            {props.isSubmitting ? <Spinner /> : <PlusIcon />}
            {props.isSubmitting ? (isChoosing ? '正在订阅' : '正在查找') : isChoosing ? '订阅所选' : '查找订阅'}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

function OpmlImportDialogContent({
  notice,
  onCancel,
  onConfirm,
  onDone,
  onSelectAnother,
  state,
}: {
  notice: Notice | null;
  onCancel: () => void;
  onConfirm: () => void;
  onDone: () => void;
  onSelectAnother: () => void;
  state: OpmlDialogState;
}): ReactElement {
  if (state.stage === 'importing') {
    return (
      <DialogContent
        className="sm:max-w-md"
        onEscapeKeyDown={(event) => event.preventDefault()}
        onPointerDownOutside={(event) => event.preventDefault()}
        showCloseButton={false}
      >
        <DialogHeader>
          <DialogTitle>正在导入 OPML</DialogTitle>
          <DialogDescription>{state.session.fileName}</DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-3 py-6 text-sm">
          <Spinner />
          <span>正在逐项订阅候选来源，请保持窗口开启。</span>
        </div>
      </DialogContent>
    );
  }

  if (state.stage === 'result') {
    const failedItems = state.result.items.filter((item) => item.status === 'failed');
    return (
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>OPML 导入结果</DialogTitle>
          <DialogDescription>{state.fileName}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-2">
          <Badge variant="secondary">新增 {state.result.summary.createdCount}</Badge>
          <Badge variant="outline">重复 {state.result.summary.duplicateCount}</Badge>
          <Badge variant={state.result.summary.failedCount > 0 ? 'destructive' : 'outline'}>
            失败 {state.result.summary.failedCount}
          </Badge>
        </div>
        {failedItems.length === 0 ? (
          <Alert>
            <CircleCheckIcon />
            <AlertTitle>导入完成</AlertTitle>
            <AlertDescription>所有候选来源都已得到明确结果。</AlertDescription>
          </Alert>
        ) : (
          <div className="flex max-h-56 flex-col gap-2 overflow-y-auto">
            {failedItems.map((item) => (
              <Alert key={item.index} variant="destructive">
                <TriangleAlertIcon />
                <AlertTitle>{item.error?.code ?? 'OPML_IMPORT_FAILED'}</AlertTitle>
                <AlertDescription>
                  <p>{item.error?.message ?? '该来源导入失败。'}</p>
                  <p className="mt-1 font-mono text-[10px]">
                    {item.normalizedUrl ?? `项目 ${item.index + 1}`} · {formatFolderPath(item.folderPath)}
                  </p>
                </AlertDescription>
              </Alert>
            ))}
          </div>
        )}
        <DialogFooter>
          <Button onClick={onSelectAnother} type="button" variant="outline">
            <UploadIcon data-icon="inline-start" />
            重新选择 OPML
          </Button>
          <Button onClick={onDone} type="button">
            完成
          </Button>
        </DialogFooter>
      </DialogContent>
    );
  }

  const preview = state.session.preview;
  return (
    <DialogContent className="sm:max-w-xl">
      <DialogHeader>
        <DialogTitle>导入 OPML 预览</DialogTitle>
        <DialogDescription>{state.session.fileName}</DialogDescription>
      </DialogHeader>
      <div className="flex flex-wrap gap-2">
        <Badge variant="outline">{preview.summary.folderCount} 个文件夹</Badge>
        <Badge variant="outline">{preview.summary.subscriptionCount} 个订阅</Badge>
        <Badge variant="secondary">预计新增 {preview.summary.candidateCount}</Badge>
        <Badge variant="outline">已存在 {preview.summary.duplicateCount}</Badge>
        <Badge variant={preview.summary.invalidCount > 0 ? 'destructive' : 'outline'}>
          无效 {preview.summary.invalidCount}
        </Badge>
      </div>
      <p className="text-xs leading-5 text-muted-foreground">
        “预计新增”只表示本地尚无相同地址；确认后才会逐项联网抓取，最终结果可能包含失败。
      </p>
      <div className="flex max-h-64 flex-col gap-2 overflow-y-auto">
        {preview.items.length === 0 ? (
          <p className="rounded-md border px-3 py-4 text-center text-muted-foreground">文档中没有订阅项目。</p>
        ) : (
          preview.items.map((item) => (
            <div className="flex items-start gap-3 rounded-md border px-3 py-2.5" key={item.index}>
              <Badge
                className="mt-0.5 shrink-0"
                variant={
                  item.status === 'invalid' ? 'destructive' : item.status === 'duplicate' ? 'outline' : 'secondary'
                }
              >
                {item.status === 'candidate' ? '预计新增' : item.status === 'duplicate' ? '已存在' : '无效'}
              </Badge>
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{item.title ?? item.xmlUrl ?? `项目 ${item.index + 1}`}</p>
                <p className="truncate font-mono text-[10px] text-muted-foreground">
                  {formatFolderPath(item.folderPath)}
                </p>
                {item.error === null ? null : (
                  <p className="mt-1 text-destructive">
                    <span className="font-mono">{item.error.code}</span> · {item.error.message}
                  </p>
                )}
              </div>
            </div>
          ))
        )}
      </div>
      {notice === null ? null : <NoticeAlert notice={notice} />}
      <DialogFooter>
        <Button onClick={onCancel} type="button" variant="outline">
          取消导入
        </Button>
        <Button onClick={onConfirm} type="button">
          <UploadIcon data-icon="inline-start" />
          确认导入
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

function StartingState(): ReactElement {
  return (
    <div className="col-span-2 mx-auto flex min-h-0 w-full max-w-2xl flex-col justify-center gap-6 px-8 py-12">
      <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-[0.16em] text-primary">
        <Spinner /> Initializing local service
      </div>
      <div className="flex flex-col gap-3">
        <Skeleton className="h-9 w-72" />
        <Skeleton className="h-4 w-full max-w-lg" />
        <Skeleton className="h-4 w-4/5 max-w-md" />
      </div>
      <p className="text-sm text-muted-foreground">正在启动随应用打包的本地服务并打开用户数据库...</p>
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
    <div className="col-span-2 mx-auto flex min-h-0 w-full max-w-2xl flex-col justify-center gap-6 px-8 py-12">
      <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-destructive">
        Local service unavailable
      </div>
      <div>
        <h1 className="font-serif text-3xl font-semibold tracking-[-0.035em]">
          {startupFailure ? '本地服务启动失败' : '本地服务运行中断'}
        </h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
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
  if (status.status === 'ready') return <Badge variant="secondary">就绪</Badge>;
  if (status.status === 'starting') return <Badge variant="outline">启动中</Badge>;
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

function toErrorNotice(error: unknown, title: string): Notice {
  if (error instanceof FeedActionError || error instanceof OpmlActionError) {
    return {
      kind: 'error',
      title: error.code,
      description: error.message,
      requestId: error.requestId,
    };
  }
  return {
    kind: 'error',
    title,
    description: error instanceof Error ? error.message : String(error),
  };
}

function formatFolderPath(folderPath: string[]): string {
  return folderPath.length === 0 ? '根级来源' : folderPath.join(' / ');
}

function validateFeedUrl(value: string): string | null {
  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? null : '请输入 http:// 或 https:// 网站或 Feed 地址';
  } catch {
    return '请输入有效的网站或 Feed URL';
  }
}

function domainFor(value: string): string {
  return new URL(value).hostname;
}

function domainForNullable(value: string | null): string | null {
  if (value === null) return null;
  try {
    return new URL(value).hostname;
  } catch {
    return null;
  }
}

function formatLabel(format: Feed['format']): string {
  return format === 'json-feed' ? 'JSON Feed' : format.toUpperCase();
}

function formatTimestamp(value: number | null): string {
  return value === null ? '尚无成功记录' : dateTimeFormatter.format(value);
}

function formatCompactTimestamp(value: number): string {
  return compactDateFormatter.format(value);
}

function textAsHtml(value: string): string {
  return `<p>${value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;')
    .replaceAll('\n', '<br>')}</p>`;
}
