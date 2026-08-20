import {
  DEFAULT_FEED_REFRESH_INTERVAL_MS,
  folderListSchema,
  type AppMetadata,
  type AdvancedSearchHit,
  type AdvancedSearchStatus,
  type BusinessEvent,
  type CanonicalEntryQueryV1,
  type EntryContentDetail,
  type EntrySearchRetrieval,
  type Feed,
  type FeedDiscoveryCandidate,
  type Folder,
  type LocalServiceStatus,
  type OpmlImportResult,
  type OpmlImportSession,
  type ReadingDataImportSession,
  type ReadingDataPreview,
  type ReadingCounts,
  type ReadingEntry,
  type ReadingEntryCommand,
  type EntryReadingState,
  type RefreshFeedResponse,
  type ReadingScope,
  type ReadingScopeCommandScope,
  type SavedSearch,
  type SearchField,
} from '@agent-collab/contracts';
import {
  BookOpenIcon,
  ArchiveIcon,
  CheckSquareIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  Clock3Icon,
  DatabaseIcon,
  ExternalLinkIcon,
  FileStackIcon,
  FileTextIcon,
  FolderIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  GripVerticalIcon,
  InboxIcon,
  Layers3Icon,
  MailIcon,
  MoreHorizontalIcon,
  MoveIcon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  RssIcon,
  ServerIcon,
  SettingsIcon,
  StarIcon,
  TagsIcon,
  TriangleAlertIcon,
  Trash2Icon,
  UploadIcon,
  type LucideIcon,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type DragEvent,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
} from 'react';
import { toast } from 'sonner';

import {
  createFeed,
  discoverFeed,
  FeedActionError,
  getLocalServiceStatus,
  listFeeds,
  refreshFeed,
} from '@/actions/feed';
import { ContentActionError, extractEntryContent, getEntryContent } from '@/actions/content';
import { subscribeBusinessEvents } from '@/actions/business-events';
import {
  createFolder,
  deleteFolder,
  FolderActionError,
  listFolders,
  moveFeedToFolder,
  moveFolder,
  renameFolder,
} from '@/actions/folder';
import {
  commandReadingBatch,
  commandReadingEntry,
  commandReadingScope,
  getEntryReadingPosition,
  getReadingAnchorWindow,
  getReadingCounts,
  getReadingScopePosition,
  getReadingScopeUnreadCount,
  getSearchStatus,
  listReadingEntries,
  previewReadingScopeCommand,
  queryEntries,
  rebuildSearchIndex,
  ReadingActionError,
  saveEntryReadingPosition,
  saveReadingScopePosition,
} from '@/actions/reading';
import {
  cancelOpmlImport,
  confirmOpmlImport,
  exportOpmlToFile,
  OpmlActionError,
  selectOpmlImportFile,
} from '@/actions/opml';
import {
  cancelReadingDataImport,
  confirmReadingDataImport,
  exportReadingDataToFile,
  ReadingDataActionError,
  selectReadingDataImportFile,
} from '@/actions/reading-data';
import { openExternalLink } from '@/actions/shell';
import { executeSavedSearch } from '@/actions/saved-search';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Separator } from '@/components/ui/separator';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { ArticleTopbar } from '@/components/article-topbar';
import { BatchTagDialog } from '@/components/batch-tag-dialog';
import { DuplicateGroupView } from '@/components/duplicate-group-view';
import { EntrySearchCommand, type EntrySearchSelection } from '@/components/entry-search-command';
import { EntryTagPicker } from '@/components/entry-tag-picker';
import { FeedDefaultTagPanel } from '@/components/feed-default-tag-panel';
import { RevisionHistoryDialog } from '@/components/revision-history-dialog';
import { EntryRuleDecision } from '@/components/entry-rule-decision';
import { RuleEvaluationPreviewDialog } from '@/components/rule-evaluation-preview-dialog';
import { SelectionActionBar } from '@/components/selection-action-bar';
import { SourcesHeader } from '@/components/sources-header';
import ToggleTheme from '@/components/toggle-theme';
import WindowControls from '@/components/window-controls';
import { sanitizeEntryContent, summaryToPlainText } from '@/lib/entry-content';
import { cn } from '@/utils/tailwind';

type FeedWorkspaceProps = {
  metadata: AppMetadata;
  initialStatus: LocalServiceStatus;
  initialFeeds: Feed[];
  initialFolders?: Folder[];
  initialFolderError?: string | null;
  initialMonitorError?: MonitorError | null;
  onOpenSettings: () => void;
};

type MonitorError = {
  kind: 'service-status' | 'feed-list';
  title: string;
  message: string;
};

type WorkspaceSelection =
  | { kind: 'inbox' }
  | { kind: 'unread' }
  | { kind: 'favorite' }
  | { kind: 'later' }
  | { kind: 'archive' }
  | { kind: 'duplicates' }
  | { kind: 'search'; query: string; retrieval: EntrySearchRetrieval }
  | { kind: 'saved-search'; savedSearch: SavedSearch }
  | { kind: 'feed'; feedId: string }
  | { kind: 'all-sources'; feedId: string | null }
  | { kind: 'needs-attention'; feedId: string | null }
  | { kind: 'folder'; folderId: string };

type OpmlDialogState =
  | { stage: 'preview'; session: OpmlImportSession }
  | { stage: 'importing'; session: OpmlImportSession }
  | { stage: 'result'; fileName: string; result: OpmlImportResult };

type ReadingDataDialogState =
  | { stage: 'preview'; session: ReadingDataImportSession }
  | { stage: 'restoring'; session: ReadingDataImportSession }
  | { stage: 'result'; fileName: string; result: ReadingDataPreview };

type FeedDiscoveryDialogState =
  { stage: 'input' } | { stage: 'choosing'; candidates: FeedDiscoveryCandidate[]; selectedUrl: string };

type Notice = {
  kind: 'success' | 'info' | 'error';
  title: string;
  description: string;
  requestId?: string;
};

type ReadingCommandFailure = Notice & {
  command: ReadingEntryCommand['command'];
  entryId: string;
};

type FolderDialogState =
  | { kind: 'create'; parentId: string | null; parentName: string | null }
  | { kind: 'rename'; folder: Folder }
  | { kind: 'move'; folder: Folder }
  | { kind: 'delete'; folder: Folder }
  | { kind: 'move-feed'; feed: Feed };

type ScopeCommandDialogState = {
  candidateCount: number | null;
  isCommitting: boolean;
  notice: Notice | null;
  scope: ReadingScopeCommandScope;
};

type WorkspaceFactsReloadResult = {
  feeds: boolean;
  feedUnreadCounts: boolean;
  folders: boolean;
  folderUnreadCounts: boolean;
  readingCounts: boolean;
};

const ENTRY_PAGE_LIMIT = 50;
const ROOT_FOLDER_VALUE = '__root__';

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

function advancedEntryQuery(
  value: string,
  retrieval: EntrySearchRetrieval,
  tagIds: readonly string[] = [],
): CanonicalEntryQueryV1 {
  return {
    queryVersion: 1,
    text: { value, retrieval },
    filter: tagIds.length === 0 ? null : { type: 'tags-all', tagIds: [...tagIds].sort() },
    sort: { kind: 'relevance' },
    limit: ENTRY_PAGE_LIMIT,
  };
}

function searchModeLabel(retrieval: EntrySearchRetrieval): string {
  if (retrieval === 'lexical') return '词法';
  if (retrieval === 'semantic') return '语义';
  return '混合';
}

function searchFieldLabel(field: SearchField): string {
  if (field === 'title') return '标题';
  if (field === 'author') return '作者';
  if (field === 'feed-title') return '来源';
  if (field === 'summary') return '摘要';
  if (field === 'body') return '正文';
  return '标签';
}

const dateTimeFormatter = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

const compactDateFormatter = new Intl.DateTimeFormat('zh-CN', {
  month: 'short',
  day: 'numeric',
});

const searchSimilarityFormatter = new Intl.NumberFormat('zh-CN', {
  style: 'percent',
  maximumFractionDigits: 1,
});

export default function FeedWorkspace({
  metadata,
  initialFeeds,
  initialFolders = [],
  initialFolderError = null,
  initialStatus,
  initialMonitorError = null,
  onOpenSettings,
}: FeedWorkspaceProps): ReactElement {
  const [serviceStatus, setServiceStatus] = useState(initialStatus);
  const [feeds, setFeeds] = useState(initialFeeds);
  const [folders, setFolders] = useState(initialFolders);
  const [selection, setSelection] = useState<WorkspaceSelection>({ kind: 'inbox' });
  const [searchHits, setSearchHits] = useState<Map<string, AdvancedSearchHit>>(() => new Map());
  const [searchStatus, setSearchStatus] = useState<AdvancedSearchStatus | null>(null);
  const [searchStatusError, setSearchStatusError] = useState<Notice | null>(null);
  const [searchRebuildError, setSearchRebuildError] = useState<Notice | null>(null);
  const [isRebuildingSearch, setIsRebuildingSearch] = useState(false);
  const [activeTagIds, setActiveTagIds] = useState<string[]>([]);
  const [entries, setEntries] = useState<ReadingEntry[]>([]);
  const [businessEventStateOverrides, setBusinessEventStateOverrides] = useState<Map<string, EntryReadingState>>(
    () => new Map(),
  );
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [openedEntry, setOpenedEntry] = useState<ReadingEntry | null>(null);
  const [readingCounts, setReadingCounts] = useState<ReadingCounts | null>(null);
  const [readingCountsError, setReadingCountsError] = useState<Notice | null>(null);
  const [readingCommandFailure, setReadingCommandFailure] = useState<ReadingCommandFailure | null>(null);
  const [pendingReadingEntryIds, setPendingReadingEntryIds] = useState<Set<string>>(() => new Set());
  const [selectedEntryIds, setSelectedEntryIds] = useState<Set<string>>(() => new Set());
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [batchCommandNotice, setBatchCommandNotice] = useState<Notice | null>(null);
  const [isBatchCommandPending, setIsBatchCommandPending] = useState(false);
  const [feedUnreadCounts, setFeedUnreadCounts] = useState<Map<string, number>>(() => new Map());
  const [feedUnreadCountsError, setFeedUnreadCountsError] = useState<Notice | null>(null);
  const [folderUnreadCounts, setFolderUnreadCounts] = useState<Map<string, number>>(() => new Map());
  const [folderDialog, setFolderDialog] = useState<FolderDialogState | null>(null);
  const [folderDialogName, setFolderDialogName] = useState('');
  const [folderDialogParentId, setFolderDialogParentId] = useState(ROOT_FOLDER_VALUE);
  const [folderDialogNotice, setFolderDialogNotice] = useState<Notice | null>(null);
  const [folderDeleteBlock, setFolderDeleteBlock] = useState<{ directFeeds: number; directChildren: number } | null>(
    null,
  );
  const [isFolderSubmitting, setIsFolderSubmitting] = useState(false);
  const [movingFeedId, setMovingFeedId] = useState<string | null>(null);
  const [scopeCommandDialog, setScopeCommandDialog] = useState<ScopeCommandDialogState | null>(null);
  const [entriesVersion, setEntriesVersion] = useState(0);
  const [isLoadingEntries, setIsLoadingEntries] = useState(initialStatus.status === 'ready');
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [entriesError, setEntriesError] = useState<Notice | null>(null);
  const [timelineNotice, setTimelineNotice] = useState<Notice | null>(null);
  const [timelineSaveFailure, setTimelineSaveFailure] = useState<
    (Notice & { scope: ReadingScope; anchorEntryId: string }) | null
  >(null);
  const [timelineHasNewerEntries, setTimelineHasNewerEntries] = useState(false);
  const [pendingTimelineAnchor, setPendingTimelineAnchor] = useState<string | null>(null);
  const [backgroundPositionFailure, setBackgroundPositionFailure] = useState<Notice | null>(null);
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
  const [readingDataDialog, setReadingDataDialog] = useState<ReadingDataDialogState | null>(null);
  const [readingDataDialogNotice, setReadingDataDialogNotice] = useState<Notice | null>(null);
  const [readingDataNotice, setReadingDataNotice] = useState<Notice | null>(null);
  const [isSelectingReadingData, setIsSelectingReadingData] = useState(false);
  const [isExportingReadingData, setIsExportingReadingData] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const readingContextVersion = useRef(0);
  const readingCountsRequestVersion = useRef(0);
  const readingMutationRequestVersion = useRef(0);
  const feedUnreadCountsRequestVersion = useRef(0);
  const folderUnreadCountsRequestVersion = useRef(0);
  const readingListVersion = useRef(0);
  const businessEventSequenceRef = useRef(0);
  const businessEventIdsRef = useRef(new Set<string>());
  const entryListOwnershipVersionRef = useRef(0);
  const searchStatusRequestVersion = useRef(0);
  const searchStatusRef = useRef<AdvancedSearchStatus | null>(null);
  const pendingReadingEntryIdsRef = useRef(new Set<string>());
  const openedEntryRef = useRef<ReadingEntry | null>(null);
  const openedEntryListMembershipRef = useRef<{
    contextVersion: number;
    entryId: string;
    listVersion: number;
  } | null>(null);
  const feedsRef = useRef(initialFeeds);
  const foldersRef = useRef(initialFolders);
  const entriesScrollRef = useRef<HTMLDivElement>(null);
  const visibleTimelineAnchorRef = useRef<string | null>(null);
  const latestTimelineLoadRef = useRef<ReadingScope | null>(null);
  openedEntryRef.current = openedEntry;

  const feedsById = useMemo(() => new Map(feeds.map((feed) => [feed.id, feed])), [feeds]);
  const foldersById = useMemo(() => new Map(folders.map((folder) => [folder.id, folder])), [folders]);
  const duplicateReadingEntriesById = useMemo(
    () => new Map(entries.map((entry) => [entry.entry.id, entry])),
    [entries],
  );
  const attentionFeeds = useMemo(() => feeds.filter((feed) => feed.lastError !== null), [feeds]);
  const readingFeedId = selection.kind === 'feed' ? selection.feedId : null;
  const readingFeed = readingFeedId === null ? null : (feedsById.get(readingFeedId) ?? null);
  const readingFolder = selection.kind === 'folder' ? (foldersById.get(selection.folderId) ?? null) : null;
  const managementFeeds = selection.kind === 'needs-attention' ? attentionFeeds : feeds;
  const managementFeedId =
    selection.kind === 'all-sources' || selection.kind === 'needs-attention' ? selection.feedId : null;
  const selectedManagementFeed =
    (managementFeedId === null ? null : managementFeeds.find((feed) => feed.id === managementFeedId)) ??
    managementFeeds[0] ??
    null;
  const isReadingMode = isEntryListSelection(selection);
  const selectionStateFlags = useMemo(() => {
    const selectedItems = entries.filter((item) => selectedEntryIds.has(item.entry.id));
    if (selectedItems.length === 0) {
      return { allRead: false, allStarred: false, allSaved: false, allArchived: false };
    }
    return {
      allRead: selectedItems.every((item) => item.state.isRead),
      allStarred: selectedItems.every((item) => item.state.isStarred),
      allSaved: selectedItems.every((item) => item.state.isSavedForLater),
      allArchived: selectedItems.every((item) => item.state.isArchived),
    };
  }, [entries, selectedEntryIds]);
  const scopeCommandScope = activeTagIds.length === 0 ? readingScopeCommandScopeFor(selection) : null;
  const managementTitle = selection.kind === 'needs-attention' ? '需要处理' : '全部来源';
  const feedIdsKey = feeds.map((feed) => feed.id).join('\u0000');
  const folderIdsKey = folders.map((folder) => folder.id).join('\u0000');
  const activeTagIdsKey = activeTagIds.join('\u0000');
  const replaceEntries = useCallback((nextEntries: ReadingEntry[]): void => {
    entryListOwnershipVersionRef.current += 1;
    setEntries(nextEntries);
  }, []);

  const refreshFeedUnreadCounts = async (targetFeeds: Feed[]): Promise<boolean> => {
    const requestVersion = ++feedUnreadCountsRequestVersion.current;
    const results = await Promise.allSettled(
      targetFeeds.map(
        async (feed) => [feed.id, await getReadingScopeUnreadCount({ kind: 'feed', feedId: feed.id })] as const,
      ),
    );
    if (feedUnreadCountsRequestVersion.current !== requestVersion) return true;
    const failed = results.find((result) => result.status === 'rejected');
    if (failed?.status === 'rejected') {
      const error = toErrorNotice(failed.reason, '无法刷新来源未读数');
      setFeedUnreadCountsError({
        ...error,
        title: '无法刷新来源未读数',
        description: error.title === '无法刷新来源未读数' ? error.description : `${error.title}: ${error.description}`,
      });
      return false;
    }
    setFeedUnreadCounts(new Map(results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []))));
    setFeedUnreadCountsError(null);
    return true;
  };

  const refreshFolderUnreadCounts = async (targetFolders: Folder[]): Promise<boolean> => {
    const requestVersion = ++folderUnreadCountsRequestVersion.current;
    const results = await Promise.allSettled(
      targetFolders.map(
        async (folder) =>
          [folder.id, await getReadingScopeUnreadCount({ kind: 'folder', folderId: folder.id })] as const,
      ),
    );
    if (folderUnreadCountsRequestVersion.current !== requestVersion) return true;
    const failed = results.find((result) => result.status === 'rejected');
    if (failed?.status === 'rejected') {
      setFolderMonitorError(failed.reason instanceof Error ? failed.reason.message : String(failed.reason));
      return false;
    }
    setFolderUnreadCounts(new Map(results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []))));
    setFolderMonitorError(null);
    return true;
  };

  const refreshReadingCountsFromServer = async (): Promise<void> => {
    const requestVersion = ++readingCountsRequestVersion.current;
    try {
      const counts = await getReadingCounts();
      if (readingCountsRequestVersion.current !== requestVersion) return;
      setReadingCounts(counts);
      setReadingCountsError(null);
    } catch (error) {
      if (readingCountsRequestVersion.current !== requestVersion) return;
      setReadingCountsError(toErrorNotice(error, '读取阅读计数失败'));
    }
  };

  const applyReadingMutationCounts = (counts: ReadingCounts, mutationVersion: number): void => {
    readingCountsRequestVersion.current += 1;
    if (readingMutationRequestVersion.current === mutationVersion) {
      setReadingCounts(counts);
      setReadingCountsError(null);
      return;
    }
    void refreshReadingCountsFromServer();
  };

  const setConfirmedFolders = (nextFolders: Folder[]): void => {
    foldersRef.current = nextFolders;
    setFolders(nextFolders);
  };

  const setConfirmedFeeds = (nextFeeds: Feed[]): void => {
    feedsRef.current = nextFeeds;
    setFeeds(nextFeeds);
  };

  const silentReloadCurrentFacts = async (): Promise<void> => {
    if (serviceStatus.status !== 'ready') return;
    const contextVersion = readingContextVersion.current;
    const listVersion = ++readingListVersion.current;
    setIsLoadingMore(false);
    const selectedWorkspace = selection;
    const selectedTagIds = [...activeTagIds];
    const countsRequestVersion = ++readingCountsRequestVersion.current;
    const listRequest: Promise<
      | { kind: 'reading'; entries: ReadingEntry[]; nextCursor: string | null }
      | { kind: 'search'; entries: ReadingEntry[]; hits: AdvancedSearchHit[]; nextCursor: string | null }
      | null
    > = isReadingSelection(selectedWorkspace)
      ? listReadingEntries({
          scope: readingScopeFor(selectedWorkspace),
          limit: ENTRY_PAGE_LIMIT,
          ...(selectedTagIds.length === 0 ? {} : { tagIds: selectedTagIds }),
        }).then((page) => ({ kind: 'reading' as const, ...page }))
      : selectedWorkspace.kind === 'search'
        ? queryEntries(advancedEntryQuery(selectedWorkspace.query, selectedWorkspace.retrieval, selectedTagIds)).then(
            (page) => ({
              kind: 'search' as const,
              entries: page.hits.map((hit) => hit.entry),
              hits: page.hits,
              nextCursor: page.nextCursor,
            }),
          )
        : selectedWorkspace.kind === 'saved-search'
          ? executeSavedSearch(selectedWorkspace.savedSearch, {
              limit: selectedWorkspace.savedSearch.query.limit,
            }).then((page) => ({
              kind: 'search' as const,
              entries: page.hits.map((hit) => hit.entry),
              hits: page.hits,
              nextCursor: page.nextCursor,
            }))
          : Promise.resolve(null);

    const countsRequest = getReadingCounts();
    const [listResult, countsResult] = await Promise.allSettled([listRequest, countsRequest]);
    if (readingContextVersion.current !== contextVersion || readingListVersion.current !== listVersion) return;

    if (listResult.status === 'fulfilled' && listResult.value !== null) {
      const page = listResult.value;
      replaceEntries(page.entries);
      setNextCursor(page.nextCursor);
      setEntriesError(null);
      if (page.kind === 'search') {
        setSearchHits(new Map(page.hits.map((hit) => [hit.entry.entry.id, hit])));
      } else {
        setSearchHits(new Map());
      }
      const confirmedOpened =
        openedEntryRef.current === null
          ? undefined
          : page.entries.find((item) => item.entry.id === openedEntryRef.current?.entry.id);
      if (confirmedOpened !== undefined) {
        setOpenedEntry((current) =>
          current?.entry.id === confirmedOpened.entry.id ? { ...current, state: confirmedOpened.state } : current,
        );
      }
      const pageEntryIds = new Set(page.entries.map((item) => item.entry.id));
      setSelectedEntryIds((current) => new Set([...current].filter((entryId) => pageEntryIds.has(entryId))));
    } else if (listResult.status === 'rejected') {
      setEntriesError({
        ...toErrorNotice(listResult.reason, '同步阅读数据失败'),
        title: '同步阅读数据失败',
      });
    }
    setIsLoadingEntries(false);

    if (countsResult.status === 'fulfilled' && readingCountsRequestVersion.current === countsRequestVersion) {
      setReadingCounts(countsResult.value);
      setReadingCountsError(null);
    } else if (countsResult.status === 'rejected' && readingCountsRequestVersion.current === countsRequestVersion) {
      setReadingCountsError(toErrorNotice(countsResult.reason, '同步阅读计数失败'));
    }
  };

  const reconcileBusinessEvent = useEffectEvent((event: BusinessEvent): void => {
    if (businessEventIdsRef.current.has(event.eventId) || event.sequence <= businessEventSequenceRef.current) return;
    if (businessEventSequenceRef.current !== 0 && event.sequence !== businessEventSequenceRef.current + 1) {
      setEntriesError({
        kind: 'error',
        title: '实时同步序列中断',
        description: `期望事件 ${businessEventSequenceRef.current + 1}，实际收到 ${event.sequence}。`,
      });
      return;
    }
    businessEventIdsRef.current.add(event.eventId);
    businessEventSequenceRef.current = event.sequence;
    readingMutationRequestVersion.current += 1;
    readingCountsRequestVersion.current += 1;
    setReadingCounts(event.change.result.counts);
    setReadingCountsError(null);

    if (event.kind === 'reading.entries-changed') {
      const states = event.change.type === 'entry' ? [event.change.result.state] : event.change.result.items;
      const statesByEntryId = new Map(states.map((state) => [state.entryId, state]));
      if (selection.kind === 'duplicates') {
        setBusinessEventStateOverrides((current) => {
          const next = new Map(current);
          for (const state of states) next.set(state.entryId, state);
          return next;
        });
      }
      const openedState =
        openedEntryRef.current === null ? undefined : statesByEntryId.get(openedEntryRef.current.entry.id);
      if (openedEntryRef.current !== null && openedState !== undefined) {
        openedEntryRef.current = { ...openedEntryRef.current, state: openedState };
      }
      setOpenedEntry((current) => {
        if (current === null) return null;
        const state = statesByEntryId.get(current.entry.id);
        return state === undefined ? current : { ...current, state };
      });
      setEntries((current) => {
        if (selection.kind === 'duplicates') {
          let next = current.map((item) => {
            const state = statesByEntryId.get(item.entry.id);
            return state === undefined ? item : { ...item, state };
          });
          const opened = openedEntryRef.current;
          if (opened !== null && statesByEntryId.has(opened.entry.id)) {
            next = upsertReadingEntry(next, opened, selection);
          }
          return next;
        }
        if (!isReadingSelection(selection)) {
          return current.map((item) => {
            const state = statesByEntryId.get(item.entry.id);
            return state === undefined ? item : { ...item, state };
          });
        }
        let next = current;
        for (const state of statesByEntryId.values()) {
          const existing = next.find((item) => item.entry.id === state.entryId);
          if (existing === undefined) continue;
          const updated = { ...existing, state };
          next = entryMatchesReadingSelection(updated, selection)
            ? upsertReadingEntry(next, updated, selection)
            : next.filter((item) => item.entry.id !== state.entryId);
        }
        return next;
      });
      setSelectedEntryIds((current) => {
        const next = new Set(current);
        for (const state of states) {
          const existing = entries.find((item) => item.entry.id === state.entryId);
          if (existing !== undefined && !entryMatchesReadingSelection({ ...existing, state }, selection)) {
            next.delete(state.entryId);
          }
        }
        return next;
      });
    } else {
      const opened = openedEntryRef.current;
      if (
        opened !== null &&
        entryWasAffectedByScopeCommand(opened, event.change.scope, feedsRef.current, foldersRef.current)
      ) {
        const updated = {
          ...opened,
          state: { ...opened.state, isRead: true, readAtMs: event.change.committedAtMs },
        };
        openedEntryRef.current = updated;
        setOpenedEntry((current) => (current?.entry.id === updated.entry.id ? updated : current));
      }
    }

    void silentReloadCurrentFacts();
    void refreshFeedUnreadCounts(feedsRef.current);
    void refreshFolderUnreadCounts(foldersRef.current);
  });

  useEffect(() => subscribeBusinessEvents((event) => reconcileBusinessEvent(event)), []);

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
              setConfirmedFeeds(nextFeeds);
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
              setConfirmedFolders(nextFolders);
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
    if (!isReadingSelection(selection)) return;

    let cancelled = false;
    const listVersion = ++readingListVersion.current;
    setIsLoadingEntries(true);
    setIsLoadingMore(false);
    setEntriesError(null);
    setSearchHits(new Map());
    const scope = readingScopeFor(selection);
    const loadLatest = async (): Promise<void> => {
      const page = await listReadingEntries({
        scope,
        limit: ENTRY_PAGE_LIMIT,
        ...(activeTagIds.length === 0 ? {} : { tagIds: activeTagIds }),
      });
      if (cancelled || readingListVersion.current !== listVersion) return;
      replaceEntries(page.entries);
      setNextCursor(page.nextCursor);
      setTimelineHasNewerEntries(false);
      setPendingTimelineAnchor(null);
    };
    const latestTimelineScope = latestTimelineLoadRef.current;
    latestTimelineLoadRef.current = null;
    const skipRestore =
      activeTagIds.length > 0 || (latestTimelineScope !== null && readingScopesMatch(latestTimelineScope, scope));

    void (async () => {
      try {
        if (!skipRestore) {
          try {
            const saved = await getReadingScopePosition(scope);
            if (cancelled || readingListVersion.current !== listVersion) return;
            if (saved !== null) {
              const window = await getReadingAnchorWindow({
                scope,
                anchorEntryId: saved.anchorEntryId,
                limit: ENTRY_PAGE_LIMIT,
              });
              if (cancelled || readingListVersion.current !== listVersion) return;
              if (window.status === 'available') {
                replaceEntries(window.entries);
                setNextCursor(window.nextCursor);
                setTimelineHasNewerEntries(window.hasNewerEntries);
                setPendingTimelineAnchor(window.anchorEntryId);
                setTimelineNotice(null);
                return;
              }
              setTimelineNotice({
                kind: 'info',
                title: '原位置已不在当前列表，已回到最新',
                description: '条目状态或范围已经变化，没有自动打开其他文章。',
              });
            } else {
              setTimelineNotice(null);
            }
          } catch (error) {
            if (cancelled || readingListVersion.current !== listVersion) return;
            setTimelineNotice(toErrorNotice(error, '读取时间线位置失败，已回到最新'));
          }
        } else if (activeTagIds.length === 0) {
          setTimelineNotice(null);
        }
        await loadLatest();
      } catch (error) {
        if (cancelled || readingListVersion.current !== listVersion) return;
        setEntriesError(toErrorNotice(error, '读取条目失败'));
      } finally {
        if (!cancelled && readingListVersion.current === listVersion) setIsLoadingEntries(false);
      }
    })();

    const countsRequestVersion = ++readingCountsRequestVersion.current;
    void getReadingCounts()
      .then((counts) => {
        if (cancelled || readingCountsRequestVersion.current !== countsRequestVersion) return;
        setReadingCounts(counts);
        setReadingCountsError(null);
      })
      .catch((error: unknown) => {
        if (cancelled || readingCountsRequestVersion.current !== countsRequestVersion) return;
        setReadingCountsError(toErrorNotice(error, '读取阅读计数失败'));
      });

    return () => {
      cancelled = true;
    };
  }, [
    entriesVersion,
    selection.kind,
    readingFeedId,
    selection.kind === 'folder' ? selection.folderId : null,
    serviceStatus.status,
    activeTagIdsKey,
    replaceEntries,
  ]);

  useEffect(() => {
    if (serviceStatus.status !== 'ready' || selection.kind !== 'search') return;
    let cancelled = false;
    const listVersion = ++readingListVersion.current;
    const contextVersion = readingContextVersion.current;
    const query = advancedEntryQuery(selection.query, selection.retrieval, activeTagIds);
    setIsLoadingEntries(true);
    setIsLoadingMore(false);
    setEntriesError(null);
    setSearchRebuildError(null);
    setTimelineHasNewerEntries(false);
    setTimelineNotice(null);
    setTimelineSaveFailure(null);
    const queryRequest = queryEntries(query);
    const statusRequestVersion = ++searchStatusRequestVersion.current;
    const statusRequest = getSearchStatus();
    void Promise.allSettled([queryRequest, statusRequest]).then(([queryResult, statusResult]) => {
      if (cancelled || readingListVersion.current !== listVersion || readingContextVersion.current !== contextVersion) {
        return;
      }

      const statusIsCurrent = searchStatusRequestVersion.current === statusRequestVersion;
      if (statusResult.status === 'fulfilled' && statusIsCurrent) {
        searchStatusRef.current = statusResult.value;
        setSearchStatus(statusResult.value);
        setSearchStatusError(null);
      } else if (statusResult.status === 'rejected' && statusIsCurrent) {
        setSearchStatusError(toErrorNotice(statusResult.reason, '读取搜索索引状态失败'));
      }
      const comparableStatus =
        statusResult.status === 'fulfilled' && statusIsCurrent ? statusResult.value : searchStatusRef.current;

      if (queryResult.status === 'fulfilled') {
        if (comparableStatus !== null && comparableStatus.indexGeneration !== queryResult.value.indexGeneration) {
          setEntriesVersion((current) => current + 1);
          return;
        }
        replaceEntries(queryResult.value.hits.map((hit) => hit.entry));
        setSearchHits(new Map(queryResult.value.hits.map((hit) => [hit.entry.entry.id, hit])));
        setNextCursor(queryResult.value.nextCursor);
        setEntriesError(null);
      } else {
        replaceEntries([]);
        setSearchHits(new Map());
        setNextCursor(null);
        const capability = comparableStatus?.[selection.retrieval] ?? null;
        if (capability === null || capability.status === 'ready') {
          setEntriesError({
            ...toErrorNotice(queryResult.reason, '搜索本地文章失败'),
            title: '搜索本地文章失败',
          });
        } else {
          setEntriesError(null);
        }
      }
      setIsLoadingEntries(false);
    });
    return () => {
      cancelled = true;
    };
  }, [
    entriesVersion,
    selection.kind === 'search' ? selection.query : null,
    selection.kind === 'search' ? selection.retrieval : null,
    serviceStatus.status,
    activeTagIdsKey,
    replaceEntries,
  ]);

  useEffect(() => {
    if (serviceStatus.status !== 'ready' || selection.kind !== 'saved-search') return;
    let cancelled = false;
    const listVersion = ++readingListVersion.current;
    const contextVersion = readingContextVersion.current;
    const { savedSearch } = selection;
    setIsLoadingEntries(true);
    setIsLoadingMore(false);
    setEntriesError(null);
    setSearchRebuildError(null);
    setTimelineHasNewerEntries(false);
    setTimelineNotice(null);
    setTimelineSaveFailure(null);
    const queryRequest = executeSavedSearch(savedSearch, { limit: savedSearch.query.limit });
    const statusRequestVersion = ++searchStatusRequestVersion.current;
    const statusRequest = getSearchStatus();
    void Promise.allSettled([queryRequest, statusRequest]).then(([queryResult, statusResult]) => {
      if (cancelled || readingListVersion.current !== listVersion || readingContextVersion.current !== contextVersion) {
        return;
      }

      const statusIsCurrent = searchStatusRequestVersion.current === statusRequestVersion;
      if (statusResult.status === 'fulfilled' && statusIsCurrent) {
        searchStatusRef.current = statusResult.value;
        setSearchStatus(statusResult.value);
        setSearchStatusError(null);
      } else if (statusResult.status === 'rejected' && statusIsCurrent) {
        setSearchStatusError(toErrorNotice(statusResult.reason, '读取搜索索引状态失败'));
      }
      const comparableStatus =
        statusResult.status === 'fulfilled' && statusIsCurrent ? statusResult.value : searchStatusRef.current;

      if (queryResult.status === 'fulfilled') {
        if (queryResult.value.savedSearchVersion !== savedSearch.version) {
          replaceEntries([]);
          setSearchHits(new Map());
          setNextCursor(null);
          setEntriesError({
            kind: 'error',
            title: '保存搜索版本已变化',
            description: '当前定义已被更新，请从保存搜索管理器重新打开。',
          });
        } else if (
          comparableStatus !== null &&
          comparableStatus.indexGeneration !== queryResult.value.indexGeneration
        ) {
          setEntriesVersion((current) => current + 1);
          return;
        } else {
          replaceEntries(queryResult.value.hits.map((hit) => hit.entry));
          setSearchHits(new Map(queryResult.value.hits.map((hit) => [hit.entry.entry.id, hit])));
          setNextCursor(queryResult.value.nextCursor);
          setEntriesError(null);
        }
      } else {
        replaceEntries([]);
        setSearchHits(new Map());
        setNextCursor(null);
        const retrieval = savedSearch.query.text?.retrieval ?? null;
        const capability = retrieval === null ? null : (comparableStatus?.[retrieval] ?? null);
        if (capability === null || capability.status === 'ready') {
          setEntriesError({
            ...toErrorNotice(queryResult.reason, '执行保存搜索失败'),
            title: '执行保存搜索失败',
          });
        } else {
          setEntriesError(null);
        }
      }
      setIsLoadingEntries(false);
    });
    return () => {
      cancelled = true;
    };
  }, [
    entriesVersion,
    selection.kind === 'saved-search' ? selection.savedSearch.id : null,
    selection.kind === 'saved-search' ? selection.savedSearch.version : null,
    serviceStatus.status,
  ]);

  useEffect(() => {
    const retrieval = searchRetrievalForSelection(selection);
    if (serviceStatus.status !== 'ready' || retrieval === null) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const contextVersion = readingContextVersion.current;

    const poll = async (): Promise<void> => {
      const requestVersion = ++searchStatusRequestVersion.current;
      try {
        const nextStatus = await getSearchStatus();
        if (
          cancelled ||
          readingContextVersion.current !== contextVersion ||
          searchStatusRequestVersion.current !== requestVersion
        ) {
          return;
        }
        const previousStatus = searchStatusRef.current;
        searchStatusRef.current = nextStatus;
        setSearchStatus(nextStatus);
        setSearchStatusError(null);
        const previousCapability = previousStatus?.[retrieval] ?? null;
        const nextCapability = nextStatus[retrieval];
        if (
          previousCapability !== null &&
          nextCapability.status === 'ready' &&
          (previousCapability.status !== 'ready' ||
            previousCapability.generation !== nextCapability.generation ||
            previousStatus?.indexGeneration !== nextStatus.indexGeneration)
        ) {
          setEntriesVersion((current) => current + 1);
        }
      } catch (error) {
        if (
          cancelled ||
          readingContextVersion.current !== contextVersion ||
          searchStatusRequestVersion.current !== requestVersion
        ) {
          return;
        }
        setSearchStatusError(toErrorNotice(error, '读取搜索索引状态失败'));
      }
      if (!cancelled && readingContextVersion.current === contextVersion) {
        timer = setTimeout(() => void poll(), 1_000);
      }
    };

    timer = setTimeout(() => void poll(), 1_000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      searchStatusRequestVersion.current += 1;
    };
  }, [
    selection.kind === 'search' ? selection.query : null,
    selection.kind === 'search' ? selection.retrieval : null,
    selection.kind === 'saved-search' ? selection.savedSearch.id : null,
    selection.kind === 'saved-search' ? selection.savedSearch.version : null,
    serviceStatus.status,
    activeTagIdsKey,
    replaceEntries,
  ]);

  useEffect(() => {
    if (pendingTimelineAnchor === null) return;
    const row = [...(entriesScrollRef.current?.querySelectorAll<HTMLElement>('[data-entry-id]') ?? [])].find(
      (candidate) => candidate.dataset.entryId === pendingTimelineAnchor,
    );
    row?.scrollIntoView({ block: 'start' });
    setPendingTimelineAnchor(null);
  }, [entries, pendingTimelineAnchor]);

  useEffect(() => {
    if (!isReadingSelection(selection)) return;
    if (activeTagIds.length > 0) {
      visibleTimelineAnchorRef.current = null;
      return;
    }
    const root = entriesScrollRef.current;
    if (entries.length === 0) {
      visibleTimelineAnchorRef.current = null;
      return;
    }
    if (root === null || typeof IntersectionObserver === 'undefined') return;
    const scope = readingScopeFor(selection);
    let active = true;
    const visibleRows = new Map<Element, { entryId: string; top: number }>();
    const observer = new IntersectionObserver(
      (observations) => {
        if (!active) return;
        for (const observation of observations) {
          const entryId = observation.target.getAttribute('data-entry-id');
          if (!observation.isIntersecting || entryId === null) {
            visibleRows.delete(observation.target);
          } else {
            visibleRows.set(observation.target, { entryId, top: observation.boundingClientRect.top });
          }
        }
        const nextAnchor =
          [...visibleRows.values()].toSorted((left, right) => left.top - right.top)[0]?.entryId ?? null;
        if (nextAnchor === visibleTimelineAnchorRef.current) return;
        visibleTimelineAnchorRef.current = nextAnchor;
        if (nextAnchor !== null) void persistTimelineAnchor(scope, nextAnchor);
      },
      { root, threshold: 0 },
    );
    for (const row of root.querySelectorAll('[data-entry-id]')) observer.observe(row);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [
    entries,
    selection.kind,
    readingFeedId,
    selection.kind === 'folder' ? selection.folderId : null,
    activeTagIdsKey,
  ]);

  useEffect(() => {
    if (serviceStatus.status !== 'ready') return;
    void refreshFeedUnreadCounts(feeds);
  }, [feedIdsKey, serviceStatus.status]);

  useEffect(() => {
    if (serviceStatus.status !== 'ready') return;
    void refreshFolderUnreadCounts(folders);
  }, [folderIdsKey, serviceStatus.status]);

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
      setConfirmedFeeds([result.feed, ...feedsRef.current.filter((feed) => feed.id !== result.feed.id)]);
      selectWorkspace({ kind: 'feed', feedId: result.feed.id });
      setEntriesVersion((current) => current + 1);
      setNotice(ruleEvaluationPartialNotice(result));
      const entryDescription =
        result.insertedEntryCount > 0 ? `新增 ${result.insertedEntryCount} 篇条目` : '订阅成功，当前来源暂时没有条目';
      toast.success(`已订阅 ${result.feed.title}`, {
        description: appendRuleEvaluationStatus(entryDescription, result),
      });
      closeAddDialog();
    } catch (error) {
      if (error instanceof FeedActionError && error.code === 'FEED_ALREADY_EXISTS') {
        const existingFeedId = error.existingFeedId;
        if (existingFeedId !== undefined) selectWorkspace({ kind: 'feed', feedId: existingFeedId });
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
      setConfirmedFeeds(feedsRef.current.map((feed) => (feed.id === result.feed.id ? result.feed : feed)));
      void refreshFeedUnreadCounts(feedsRef.current);
      const title = refreshResultTitle(result);
      setNotice(ruleEvaluationPartialNotice(result));
      const toastOptions = {
        description: appendRuleEvaluationStatus(`检查完成于 ${formatTimestamp(result.checkedAtMs)}`, result),
      };
      if (result.status === 'updated') toast.success(title, toastOptions);
      else toast.info(title, toastOptions);
      if (selection.kind === 'feed' && selection.feedId === feedId) {
        setEntriesVersion((current) => current + 1);
      }
    } catch (error) {
      setNotice(toErrorNotice(error, '刷新来源失败'));
      try {
        setConfirmedFeeds(await listFeeds());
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
    if (!isEntryListSelection(selection)) return;
    const contextVersion = readingContextVersion.current;
    const listVersion = readingListVersion.current;
    setIsLoadingMore(true);
    setEntriesError(null);
    try {
      if (selection.kind === 'search') {
        const page = await queryEntries({
          ...advancedEntryQuery(selection.query, selection.retrieval, activeTagIds),
          cursor: nextCursor,
        });
        if (readingContextVersion.current !== contextVersion || readingListVersion.current !== listVersion) return;
        if (searchStatusRef.current !== null && searchStatusRef.current.indexGeneration !== page.indexGeneration) {
          setEntriesVersion((current) => current + 1);
          return;
        }
        setEntries((current) => {
          const known = new Set(current.map((item) => item.entry.id));
          return [...current, ...page.hits.map((hit) => hit.entry).filter((item) => !known.has(item.entry.id))];
        });
        setSearchHits((current) => {
          const next = new Map(current);
          for (const hit of page.hits) next.set(hit.entry.entry.id, hit);
          return next;
        });
        setNextCursor(page.nextCursor);
        return;
      }
      if (selection.kind === 'saved-search') {
        const page = await executeSavedSearch(selection.savedSearch, {
          limit: selection.savedSearch.query.limit,
          cursor: nextCursor,
        });
        if (readingContextVersion.current !== contextVersion || readingListVersion.current !== listVersion) return;
        if (page.savedSearchVersion !== selection.savedSearch.version) {
          throw new Error('Saved Search definition changed while loading another page');
        }
        if (searchStatusRef.current !== null && searchStatusRef.current.indexGeneration !== page.indexGeneration) {
          setEntriesVersion((current) => current + 1);
          return;
        }
        setEntries((current) => {
          const known = new Set(current.map((item) => item.entry.id));
          return [...current, ...page.hits.map((hit) => hit.entry).filter((item) => !known.has(item.entry.id))];
        });
        setSearchHits((current) => {
          const next = new Map(current);
          for (const hit of page.hits) next.set(hit.entry.entry.id, hit);
          return next;
        });
        setNextCursor(page.nextCursor);
        return;
      }
      const page = await listReadingEntries({
        scope: readingScopeFor(selection),
        cursor: nextCursor,
        limit: ENTRY_PAGE_LIMIT,
        ...(activeTagIds.length === 0 ? {} : { tagIds: activeTagIds }),
      });
      if (readingContextVersion.current !== contextVersion || readingListVersion.current !== listVersion) return;
      setEntries((current) => {
        const known = new Set(current.map((item) => item.entry.id));
        return [...current, ...page.entries.filter((item) => !known.has(item.entry.id))];
      });
      setNextCursor(page.nextCursor);
    } catch (error) {
      if (readingContextVersion.current !== contextVersion || readingListVersion.current !== listVersion) return;
      setEntriesError({ ...toErrorNotice(error, '读取更多条目失败'), title: '读取更多条目失败' });
    } finally {
      if (readingContextVersion.current === contextVersion && readingListVersion.current === listVersion) {
        setIsLoadingMore(false);
      }
    }
  };

  const persistTimelineAnchor = async (scope: ReadingScope, anchorEntryId: string): Promise<void> => {
    try {
      await saveReadingScopePosition(scope, anchorEntryId);
      setTimelineSaveFailure((current) =>
        current !== null && readingScopesMatch(current.scope, scope) ? null : current,
      );
    } catch (error) {
      setTimelineSaveFailure({
        ...toErrorNotice(error, '保存时间线位置失败'),
        scope,
        anchorEntryId,
      });
    }
  };

  const handleReturnToLatest = (): void => {
    if (!isReadingSelection(selection)) return;
    latestTimelineLoadRef.current = readingScopeFor(selection);
    setEntriesVersion((current) => current + 1);
  };

  const selectWorkspace = (nextSelection: WorkspaceSelection): void => {
    if (workspaceSelectionsEqual(selection, nextSelection)) return;
    if (activeTagIds.length === 0 && isReadingSelection(selection) && visibleTimelineAnchorRef.current !== null) {
      void persistTimelineAnchor(readingScopeFor(selection), visibleTimelineAnchorRef.current);
    }
    visibleTimelineAnchorRef.current = null;
    readingContextVersion.current += 1;
    setOpenedEntry(null);
    setReadingCommandFailure(null);
    setBatchCommandNotice(null);
    setBusinessEventStateOverrides(new Map());
    setSelectedEntryIds(new Set());
    setIsLoadingMore(false);
    if (isEntryListSelection(nextSelection) || nextSelection.kind === 'duplicates') {
      replaceEntries([]);
      setSearchHits(new Map());
      setNextCursor(null);
      setEntriesError(null);
    }
    searchStatusRequestVersion.current += 1;
    setIsRebuildingSearch(false);
    if (nextSelection.kind === 'search' || nextSelection.kind === 'saved-search') {
      searchStatusRef.current = null;
      setSearchStatus(null);
      setSearchStatusError(null);
      setSearchRebuildError(null);
    } else {
      searchStatusRef.current = null;
      setSearchStatus(null);
      setSearchStatusError(null);
      setSearchRebuildError(null);
    }
    setSelection(nextSelection);
  };

  const handleRebuildSearch = async (): Promise<void> => {
    if (searchRetrievalForSelection(selection) === null || isRebuildingSearch) return;
    const contextVersion = readingContextVersion.current;
    setIsRebuildingSearch(true);
    setSearchRebuildError(null);
    try {
      const nextStatus = await rebuildSearchIndex();
      if (readingContextVersion.current !== contextVersion) return;
      searchStatusRef.current = nextStatus;
      setSearchStatus(nextStatus);
      setSearchStatusError(null);
      setEntriesVersion((current) => current + 1);
    } catch (error) {
      if (readingContextVersion.current !== contextVersion) return;
      setSearchRebuildError(toErrorNotice(error, '重建搜索索引失败'));
    } finally {
      if (readingContextVersion.current === contextVersion) setIsRebuildingSearch(false);
    }
  };

  const toggleEntrySelection = (entryId: string): void => {
    setSelectedEntryIds((current) => {
      const next = new Set(current);
      if (next.has(entryId)) next.delete(entryId);
      else next.add(entryId);
      return next;
    });
  };

  const exitSelectionMode = (): void => {
    setSelectedEntryIds(new Set());
    setIsSelectionMode(false);
  };

  const toggleSelectionMode = (): void => {
    setIsSelectionMode((current) => {
      const next = !current;
      if (!next) setSelectedEntryIds(new Set());
      return next;
    });
  };

  useEffect(() => {
    if (!isSelectionMode) return;
    const handler = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      const target = event.target;
      if (target instanceof HTMLElement) {
        const tag = target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable) return;
      }
      exitSelectionMode();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [isSelectionMode]);

  const runReadingBatchCommand = async (command: ReadingEntryCommand['command']): Promise<void> => {
    if (selectedEntryIds.size === 0 || isBatchCommandPending) return;
    const entryIds = [...selectedEntryIds];
    const contextVersion = readingContextVersion.current;
    const mutationVersion = ++readingMutationRequestVersion.current;
    setIsBatchCommandPending(true);
    setBatchCommandNotice(null);
    try {
      const result = await commandReadingBatch({ entryIds, command });
      const responseIsCurrent = readingMutationRequestVersion.current === mutationVersion;
      if (responseIsCurrent) {
        applyReadingMutationCounts(result.counts, mutationVersion);
        void refreshFeedUnreadCounts(feedsRef.current);
        void refreshFolderUnreadCounts(foldersRef.current);
      }
      if (readingContextVersion.current !== contextVersion) {
        setEntriesVersion((current) => current + 1);
        return;
      }
      const statesByEntryId = new Map(result.items.map((state) => [state.entryId, state]));
      if (responseIsCurrent) {
        setOpenedEntry((current) => {
          if (current === null) return null;
          const state = statesByEntryId.get(current.entry.id);
          return state === undefined ? current : { ...current, state };
        });
        setEntries((current) =>
          current
            .map((item) => {
              const state = statesByEntryId.get(item.entry.id);
              return state === undefined ? item : { ...item, state };
            })
            .filter((item) => entryMatchesReadingSelection(item, selection)),
        );
      }
      setSelectedEntryIds((current) => {
        const next = new Set(current);
        for (const entryId of statesByEntryId.keys()) next.delete(entryId);
        return next;
      });
      toast.success(`已更新 ${result.affectedCount} 篇条目`, { description: '列表与计数已按服务端确认结果更新。' });
    } catch (error) {
      if (
        readingContextVersion.current !== contextVersion ||
        readingMutationRequestVersion.current !== mutationVersion
      ) {
        return;
      }
      setBatchCommandNotice(toErrorNotice(error, '批量操作失败'));
    } finally {
      setIsBatchCommandPending(false);
    }
  };

  const runReadingCommand = async (target: ReadingEntry, command: ReadingEntryCommand['command']): Promise<boolean> => {
    if (pendingReadingEntryIdsRef.current.has(target.entry.id)) return false;
    const contextVersion = readingContextVersion.current;
    const mutationVersion = ++readingMutationRequestVersion.current;
    pendingReadingEntryIdsRef.current.add(target.entry.id);
    setPendingReadingEntryIds(new Set(pendingReadingEntryIdsRef.current));
    setReadingCommandFailure(null);
    try {
      const result = await commandReadingEntry(target.entry.id, { command });
      const responseIsCurrent = readingMutationRequestVersion.current === mutationVersion;
      if (responseIsCurrent) {
        applyReadingMutationCounts(result.counts, mutationVersion);
        void refreshFeedUnreadCounts(feedsRef.current);
        void refreshFolderUnreadCounts(foldersRef.current);
      }
      if (readingContextVersion.current !== contextVersion) {
        setEntriesVersion((current) => current + 1);
        return false;
      }
      if (!responseIsCurrent) {
        if (command !== 'mark-read' || openedEntryRef.current?.entry.id !== target.entry.id) return true;
        return openedEntryRef.current.state.isRead;
      }
      const updated = { ...target, state: result.state };
      const remainsInCurrentScope = entryMatchesReadingSelection(updated, selection);
      setOpenedEntry((current) => (current?.entry.id === target.entry.id ? updated : current));
      if (!remainsInCurrentScope) {
        setSelectedEntryIds((current) => {
          if (!current.has(target.entry.id)) return current;
          const next = new Set(current);
          next.delete(target.entry.id);
          return next;
        });
      }
      setEntries((current) => {
        const openedEntryListMembership = openedEntryListMembershipRef.current;
        const targetIsOwnedByCurrentList =
          current.some((item) => item.entry.id === target.entry.id) ||
          (openedEntryListMembership?.entryId === target.entry.id &&
            openedEntryListMembership.contextVersion === contextVersion &&
            openedEntryListMembership.listVersion === entryListOwnershipVersionRef.current) ||
          selection.kind === 'duplicates';
        if (!targetIsOwnedByCurrentList) return current;
        if (!remainsInCurrentScope) {
          return current.filter((item) => item.entry.id !== target.entry.id);
        }
        return upsertReadingEntry(current, updated, selection);
      });
      return true;
    } catch (error) {
      if (
        readingContextVersion.current !== contextVersion ||
        readingMutationRequestVersion.current !== mutationVersion
      ) {
        return false;
      }
      setReadingCommandFailure({
        ...toErrorNotice(error, `${readingCommandLabel(command)}失败`),
        command,
        entryId: target.entry.id,
      });
      return false;
    } finally {
      pendingReadingEntryIdsRef.current.delete(target.entry.id);
      setPendingReadingEntryIds(new Set(pendingReadingEntryIdsRef.current));
    }
  };

  const handleOpenEntry = (target: ReadingEntry): void => {
    openedEntryListMembershipRef.current = entries.some((item) => item.entry.id === target.entry.id)
      ? {
          contextVersion: readingContextVersion.current,
          entryId: target.entry.id,
          listVersion: entryListOwnershipVersionRef.current,
        }
      : null;
    setBackgroundPositionFailure(null);
    openedEntryRef.current = target;
    setOpenedEntry(target);
    setReadingCommandFailure(null);
    void runReadingCommand(target, 'mark-read');
  };

  const handleSelectGlobalSearchResult = ({ hit }: EntrySearchSelection): void => {
    handleOpenEntry(hit.entry);
  };

  const handleOpenNextEntry = async (): Promise<void> => {
    const currentEntry = openedEntry;
    if (currentEntry === null) return;
    const currentIndex = entries.findIndex((item) => item.entry.id === currentEntry.entry.id);
    const nextEntry = currentIndex >= 0 && currentIndex < entries.length - 1 ? entries[currentIndex + 1] : null;
    if (!currentEntry.state.isRead) {
      const didMarkRead = await runReadingCommand(currentEntry, 'mark-read');
      if (!didMarkRead || openedEntryRef.current?.entry.id !== currentEntry.entry.id) return;
    }
    if (nextEntry !== undefined && nextEntry !== null) handleOpenEntry(nextEntry);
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

  const reloadWorkspaceFacts = async (): Promise<WorkspaceFactsReloadResult> => {
    const countsRequestVersion = ++readingCountsRequestVersion.current;
    const [feedResult, folderResult, countsResult] = await Promise.allSettled([
      listFeeds(),
      listFolders(),
      getReadingCounts(),
    ]);

    if (feedResult.status === 'fulfilled') {
      setConfirmedFeeds(feedResult.value);
      setMonitorError((current) => (current?.kind === 'feed-list' ? null : current));
    } else {
      setMonitorError({
        kind: 'feed-list',
        title: '无法读取来源列表',
        message: feedResult.reason instanceof Error ? feedResult.reason.message : String(feedResult.reason),
      });
    }

    const feedUnreadCountsReloaded =
      feedResult.status === 'fulfilled' ? await refreshFeedUnreadCounts(feedResult.value) : false;
    let folderUnreadCountsReloaded = false;
    if (folderResult.status === 'fulfilled') {
      setConfirmedFolders(folderResult.value);
      folderUnreadCountsReloaded = await refreshFolderUnreadCounts(folderResult.value);
    } else {
      setFolderMonitorError(
        folderResult.reason instanceof Error ? folderResult.reason.message : String(folderResult.reason),
      );
    }

    const readingCountsReloaded = readingCountsRequestVersion.current !== countsRequestVersion;
    if (countsResult.status === 'fulfilled' && readingCountsRequestVersion.current === countsRequestVersion) {
      setReadingCounts(countsResult.value);
      setReadingCountsError(null);
    } else if (countsResult.status === 'rejected' && readingCountsRequestVersion.current === countsRequestVersion) {
      setReadingCountsError(toErrorNotice(countsResult.reason, '读取阅读计数失败'));
    }

    setSelection((current) => {
      if (
        current.kind === 'folder' &&
        folderResult.status === 'fulfilled' &&
        !folderResult.value.some((folder) => folder.id === current.folderId)
      ) {
        readingContextVersion.current += 1;
        setOpenedEntry(null);
        toast.info('当前文件夹已不存在', { description: '已返回收件箱。' });
        return { kind: 'inbox' };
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
    setEntriesVersion((current) => current + 1);
    return {
      feeds: feedResult.status === 'fulfilled',
      feedUnreadCounts: feedUnreadCountsReloaded,
      folders: folderResult.status === 'fulfilled',
      folderUnreadCounts: folderUnreadCountsReloaded,
      readingCounts: readingCountsReloaded || countsResult.status === 'fulfilled',
    };
  };

  const handleDropFeedIntoFolder = async (feedId: string, folderId: string | null): Promise<void> => {
    if (movingFeedId !== null) return;
    const feed = feedsRef.current.find((candidate) => candidate.id === feedId);
    if (feed === undefined || feed.folderId === folderId) return;
    setMovingFeedId(feedId);
    setNotice(null);
    try {
      await moveFeedToFolder({ feedId, folderId });
      const reloadResult = await reloadWorkspaceFacts();
      const targetName =
        folderId === null
          ? '未分类'
          : (foldersRef.current.find((folder) => folder.id === folderId)?.name ?? '目标文件夹');
      if (Object.values(reloadResult).every(Boolean)) {
        toast.success('来源已移动', { description: `${feed.title} 已移入“${targetName}”。` });
      } else {
        toast.info('来源已移动，部分数据刷新失败', {
          description: '移动已由本地服务确认；界面保留最后确认的数据，并显示刷新错误。',
        });
      }
    } catch (error) {
      setFolderDialog({ kind: 'move-feed', feed });
      setFolderDialogParentId(folderId ?? ROOT_FOLDER_VALUE);
      setFolderDialogNotice(toErrorNotice(error, '移动来源失败'));
      setFolderDeleteBlock(null);
    } finally {
      setMovingFeedId(null);
    }
  };

  const openFolderDialog = (state: FolderDialogState): void => {
    setFolderDialog(state);
    setFolderDialogNotice(null);
    setFolderDeleteBlock(null);
    setFolderDialogName(state.kind === 'rename' ? state.folder.name : '');
    setFolderDialogParentId(
      state.kind === 'move'
        ? (state.folder.parentId ?? ROOT_FOLDER_VALUE)
        : state.kind === 'move-feed'
          ? (state.feed.folderId ?? ROOT_FOLDER_VALUE)
          : ROOT_FOLDER_VALUE,
    );
  };

  const closeFolderDialog = (): void => {
    if (isFolderSubmitting) return;
    setFolderDialog(null);
    setFolderDialogNotice(null);
    setFolderDeleteBlock(null);
  };

  const handleFolderDialogSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (folderDialog === null || isFolderSubmitting) return;
    setIsFolderSubmitting(true);
    setFolderDialogNotice(null);
    setFolderDeleteBlock(null);
    try {
      switch (folderDialog.kind) {
        case 'create':
          await createFolder({ parentId: folderDialog.parentId, name: folderDialogName.trim() });
          break;
        case 'rename':
          await renameFolder({ folderId: folderDialog.folder.id, name: folderDialogName.trim() });
          break;
        case 'move':
          await moveFolder({
            folderId: folderDialog.folder.id,
            parentId: folderDialogParentId === ROOT_FOLDER_VALUE ? null : folderDialogParentId,
          });
          break;
        case 'delete':
          await deleteFolder({ folderId: folderDialog.folder.id });
          break;
        case 'move-feed':
          await moveFeedToFolder({
            feedId: folderDialog.feed.id,
            folderId: folderDialogParentId === ROOT_FOLDER_VALUE ? null : folderDialogParentId,
          });
          break;
      }
      const reloadResult = await reloadWorkspaceFacts();
      const successTitle =
        folderDialog.kind === 'create'
          ? '文件夹已创建'
          : folderDialog.kind === 'rename'
            ? '文件夹已重命名'
            : folderDialog.kind === 'move'
              ? '文件夹已移动'
              : folderDialog.kind === 'delete'
                ? '文件夹已删除'
                : '来源位置已更新';
      if (Object.values(reloadResult).every(Boolean)) {
        toast.success(successTitle, { description: '已从本地服务重新读取文件夹、来源和计数。' });
      } else {
        toast.info(`${successTitle}，部分数据刷新失败`, {
          description: '操作已由本地服务确认；界面保留最后确认的数据，并显示刷新错误。',
        });
      }
      setFolderDialog(null);
    } catch (error) {
      setFolderDialogNotice(toErrorNotice(error, '文件夹操作失败'));
      if (
        error instanceof FolderActionError &&
        error.code === 'FOLDER_NOT_EMPTY' &&
        error.directFeedCount !== undefined &&
        error.directChildFolderCount !== undefined
      ) {
        setFolderDeleteBlock({
          directFeeds: error.directFeedCount,
          directChildren: error.directChildFolderCount,
        });
      }
    } finally {
      setIsFolderSubmitting(false);
    }
  };

  const openScopeCommandDialog = async (scope: ReadingScopeCommandScope): Promise<void> => {
    setScopeCommandDialog({ candidateCount: null, isCommitting: false, notice: null, scope });
    try {
      const candidateCount = await previewReadingScopeCommand({ scope, command: 'mark-read' });
      setScopeCommandDialog((current) =>
        current === null || !readingScopesEqual(current.scope, scope) ? current : { ...current, candidateCount },
      );
    } catch (error) {
      setScopeCommandDialog((current) =>
        current === null || !readingScopesEqual(current.scope, scope)
          ? current
          : { ...current, notice: toErrorNotice(error, '预检全部已读失败') },
      );
    }
  };

  const commitScopeCommand = async (): Promise<void> => {
    if (scopeCommandDialog === null || scopeCommandDialog.isCommitting || scopeCommandDialog.candidateCount === null) {
      return;
    }
    const { scope } = scopeCommandDialog;
    const mutationVersion = ++readingMutationRequestVersion.current;
    setScopeCommandDialog((current) => (current === null ? null : { ...current, isCommitting: true, notice: null }));
    try {
      const result = await commandReadingScope({ scope, command: 'mark-read' });
      applyReadingMutationCounts(result.counts, mutationVersion);
      const [feedCountsReloaded, folderCountsReloaded] = await Promise.all([
        refreshFeedUnreadCounts(feedsRef.current),
        refreshFolderUnreadCounts(foldersRef.current),
      ]);
      setEntriesVersion((current) => current + 1);
      setScopeCommandDialog(null);
      if (feedCountsReloaded && folderCountsReloaded) {
        toast.success(`已标记 ${result.affectedCount} 篇为已读`, {
          description: '列表与未读计数已从本地服务刷新。',
        });
      } else {
        toast.info(`已标记 ${result.affectedCount} 篇为已读，部分计数刷新失败`, {
          description: '阅读状态已提交；界面保留最后确认的来源或文件夹计数，并显示刷新错误。',
        });
      }
    } catch (error) {
      setScopeCommandDialog((current) =>
        current === null ? null : { ...current, isCommitting: false, notice: toErrorNotice(error, '全部已读失败') },
      );
    }
  };

  const handleConfirmOpmlImport = async (): Promise<void> => {
    if (opmlDialog?.stage !== 'preview') return;
    const session = opmlDialog.session;
    setOpmlDialogNotice(null);
    setOpmlDialog({ stage: 'importing', session });
    try {
      const result = await confirmOpmlImport(session.sessionId);
      setOpmlDialog({ stage: 'result', fileName: session.fileName, result });
      const reloadResult = await reloadWorkspaceFacts();
      const toastOptions = {
        description: `新增 ${result.summary.createdCount}，重复 ${result.summary.duplicateCount}，失败 ${result.summary.failedCount}${
          Object.values(reloadResult).every(Boolean) ? '' : '；部分界面数据刷新失败'
        }`,
      };
      if (result.summary.failedCount === 0 && Object.values(reloadResult).every(Boolean)) {
        toast.success('OPML 导入完成', toastOptions);
      } else {
        toast.info(
          result.summary.failedCount === 0 ? 'OPML 导入完成，部分数据刷新失败' : 'OPML 导入完成，部分来源失败',
          toastOptions,
        );
      }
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

  const handleSelectReadingDataFile = async (): Promise<void> => {
    if (isSelectingReadingData) return;
    setIsSelectingReadingData(true);
    setReadingDataNotice(null);
    setReadingDataDialogNotice(null);
    try {
      const result = await selectReadingDataImportFile();
      if (result.status === 'selected') setReadingDataDialog({ stage: 'preview', session: result.session });
    } catch (error) {
      setReadingDataNotice(toErrorNotice(error, '选择阅读数据备份失败'));
    } finally {
      setIsSelectingReadingData(false);
    }
  };

  const handleCancelReadingDataImport = async (): Promise<void> => {
    if (readingDataDialog?.stage !== 'preview') return;
    setReadingDataDialogNotice(null);
    try {
      await cancelReadingDataImport(readingDataDialog.session.sessionId);
      setReadingDataDialog(null);
    } catch (error) {
      setReadingDataDialogNotice(toErrorNotice(error, '取消阅读数据恢复失败'));
    }
  };

  const handleConfirmReadingDataImport = async (): Promise<void> => {
    if (readingDataDialog?.stage !== 'preview') return;
    const session = readingDataDialog.session;
    setReadingDataDialogNotice(null);
    setReadingDataDialog({ stage: 'restoring', session });
    try {
      const result = await confirmReadingDataImport(session.sessionId);
      setReadingDataDialog({ stage: 'result', fileName: session.fileName, result });
      const reloadResult = await reloadWorkspaceFacts();
      const allReloaded = Object.values(reloadResult).every(Boolean);
      const title = result.summary.unmatchedCount === 0 ? '阅读数据恢复完成' : '阅读数据恢复完成，存在无法匹配项';
      const description = `改变 ${result.summary.changedCount}，不变 ${result.summary.unchangedCount}，无法匹配 ${result.summary.unmatchedCount}${
        allReloaded ? '' : '；部分界面数据刷新失败'
      }`;
      if (result.summary.unmatchedCount === 0 && allReloaded) toast.success(title, { description });
      else toast.info(title, { description });
    } catch (error) {
      setReadingDataDialog({ stage: 'preview', session });
      setReadingDataDialogNotice(toErrorNotice(error, '恢复阅读数据失败'));
    }
  };

  const handleExportReadingData = async (): Promise<void> => {
    if (isExportingReadingData) return;
    setIsExportingReadingData(true);
    setReadingDataNotice(null);
    try {
      const result = await exportReadingDataToFile();
      if (result.status === 'saved') {
        toast.success(`已导出阅读数据 ${result.fileName}`, { description: '阅读状态与位置备份已完整保存。' });
      }
    } catch (error) {
      setReadingDataNotice(toErrorNotice(error, '导出阅读数据失败'));
    } finally {
      setIsExportingReadingData(false);
    }
  };

  const handleReadingDataDialogOpenChange = (open: boolean): void => {
    if (open || readingDataDialog === null || readingDataDialog.stage === 'restoring') return;
    if (readingDataDialog.stage === 'preview') {
      void handleCancelReadingDataImport();
      return;
    }
    setReadingDataDialog(null);
  };

  const articlePane = (
    <ArticlePane
      commandFailure={readingCommandFailure?.entryId === openedEntry?.entry.id ? readingCommandFailure : null}
      entry={openedEntry}
      feed={openedEntry === null ? null : (feedsById.get(openedEntry.entry.feedId) ?? null)}
      hasNextEntry={(() => {
        if (!isReadingMode || openedEntry === null) return false;
        const index = entries.findIndex((item) => item.entry.id === openedEntry.entry.id);
        return index >= 0 && index < entries.length - 1;
      })()}
      isCommandPending={openedEntry !== null && pendingReadingEntryIds.has(openedEntry.entry.id)}
      key={openedEntry?.entry.id ?? 'empty-article'}
      onPositionFlushFailure={setBackgroundPositionFailure}
      onCommand={(command) => {
        if (openedEntry !== null) void runReadingCommand(openedEntry, command);
      }}
      onOpenNext={() => {
        if (isReadingMode) {
          void handleOpenNextEntry();
          return;
        }
        if (openedEntry !== null && !openedEntry.state.isRead) {
          void runReadingCommand(openedEntry, 'mark-read');
        }
      }}
      onTagsChanged={() => {
        toast.success('文章标签已更新');
        if (selection.kind === 'search' || selection.kind === 'saved-search' || activeTagIds.length > 0) {
          setEntriesVersion((current) => current + 1);
        }
      }}
    />
  );

  return (
    <>
      <Dialog onOpenChange={handleDialogOpenChange} open={addDialogOpen}>
        <div className="grid h-full min-h-0 min-w-[920px] grid-rows-[36px_minmax(0,1fr)] overflow-hidden bg-background">
          <AppTitlebar feedsById={feedsById} foldersById={foldersById} metadata={metadata} selection={selection} />
          <div className="reader-workspace grid min-h-0 grid-cols-[260px_400px_minmax(0,1fr)] overflow-hidden">
            <FeedSidebar
              attentionCount={attentionFeeds.length}
              canAddFeed={serviceStatus.status === 'ready'}
              readingCounts={readingCounts}
              feedUnreadCounts={feedUnreadCounts}
              folderUnreadCounts={folderUnreadCounts}
              feeds={feeds}
              folders={folders}
              metadata={metadata}
              movingFeedId={movingFeedId}
              onCreateRootFolder={() => openFolderDialog({ kind: 'create', parentId: null, parentName: null })}
              onFolderAction={openFolderDialog}
              onMoveFeed={(feedId, folderId) => void handleDropFeedIntoFolder(feedId, folderId)}
              onOpenSettings={onOpenSettings}
              onSelectSearchResult={handleSelectGlobalSearchResult}
              onSelectInbox={() => selectWorkspace({ kind: 'inbox' })}
              onSelectUnread={() => selectWorkspace({ kind: 'unread' })}
              onSelectFavorite={() => selectWorkspace({ kind: 'favorite' })}
              onSelectLater={() => selectWorkspace({ kind: 'later' })}
              onSelectArchive={() => selectWorkspace({ kind: 'archive' })}
              onSelectDuplicates={() => {
                setActiveTagIds([]);
                selectWorkspace({ kind: 'duplicates' });
              }}
              onSelectAllSources={() => selectWorkspace({ kind: 'all-sources', feedId: feeds[0]?.id ?? null })}
              onSelectFeed={(feedId) => selectWorkspace({ kind: 'feed', feedId })}
              onSelectFolder={(folderId) => selectWorkspace({ kind: 'folder', folderId })}
              onSelectNeedsAttention={() =>
                selectWorkspace({ kind: 'needs-attention', feedId: attentionFeeds[0]?.id ?? null })
              }
              selection={selection}
              serviceStatus={serviceStatus}
            />

            {serviceStatus.status === 'starting' ? (
              <StartingState />
            ) : serviceStatus.status === 'failed' || serviceStatus.status === 'interrupted' ? (
              <LifecycleFailure status={serviceStatus} />
            ) : selection.kind === 'duplicates' ? (
              <>
                <DuplicateGroupView
                  className="rounded-none border-0 border-r bg-background"
                  onOpenEntry={handleOpenEntry}
                  readingEntryOverrides={duplicateReadingEntriesById}
                  readingStateOverrides={businessEventStateOverrides}
                />
                {articlePane}
              </>
            ) : isReadingMode ? (
              <>
                <EntryListPane
                  allSelectedRead={selectionStateFlags.allRead}
                  allSelectedStarred={selectionStateFlags.allStarred}
                  allSelectedSaved={selectionStateFlags.allSaved}
                  allSelectedArchived={selectionStateFlags.allArchived}
                  activeTagCount={activeTagIds.length}
                  entries={entries}
                  searchHits={searchHits}
                  searchStatus={searchStatus}
                  searchStatusError={searchStatusError}
                  searchRebuildError={searchRebuildError}
                  batchCommandNotice={batchCommandNotice}
                  commandFailure={
                    readingCommandFailure?.entryId === openedEntry?.entry.id ? null : readingCommandFailure
                  }
                  error={entriesError}
                  feed={readingFeed}
                  folder={readingFolder}
                  folderUnreadCount={
                    selection.kind === 'folder'
                      ? (folderUnreadCounts.get(selection.folderId) ?? null)
                      : selection.kind === 'inbox' || selection.kind === 'unread'
                        ? (readingCounts?.unread ?? null)
                        : null
                  }
                  feedsById={feedsById}
                  isLoading={isLoadingEntries}
                  isLoadingMore={isLoadingMore}
                  isBatchCommandPending={isBatchCommandPending}
                  isRefreshing={readingFeed !== null && refreshingFeedId === readingFeed.id}
                  isRebuildingSearch={isRebuildingSearch}
                  nextCursor={nextCursor}
                  notice={backgroundPositionFailure ?? notice}
                  timelineHasNewerEntries={timelineHasNewerEntries}
                  timelineNotice={timelineNotice}
                  timelineSaveFailure={timelineSaveFailure}
                  scrollContainerRef={entriesScrollRef}
                  readingCountsError={readingCountsError}
                  onLoadMore={() => void handleLoadMore()}
                  onBatchCommand={(command) => void runReadingBatchCommand(command)}
                  tagAction={
                    <>
                      <BatchTagDialog
                        entryIds={[...selectedEntryIds]}
                        onConfirmed={(result) => {
                          toast.success('批量标签已更新', {
                            description: `已修改 ${result.affectedCount} 个文章标签关联。`,
                          });
                          setSelectedEntryIds(new Set());
                          if (
                            selection.kind === 'search' ||
                            selection.kind === 'saved-search' ||
                            activeTagIds.length > 0
                          ) {
                            setEntriesVersion((current) => current + 1);
                          }
                        }}
                        trigger={
                          <Button
                            aria-label="批量标签"
                            className="h-7 gap-1.5 whitespace-nowrap rounded-full px-2.5 text-xs"
                            disabled={isBatchCommandPending}
                            size="sm"
                            variant="ghost"
                          >
                            <TagsIcon />
                            标签
                          </Button>
                        }
                      />
                      <RuleEvaluationPreviewDialog
                        target={{ kind: 'entry-ids', entryIds: [...selectedEntryIds].sort() }}
                        triggerLabel="预览所选规则"
                      />
                    </>
                  }
                  onCommandEntry={(entry, command) => void runReadingCommand(entry, command)}
                  onMarkAllRead={
                    scopeCommandScope === null ? null : () => void openScopeCommandDialog(scopeCommandScope)
                  }
                  onRefresh={readingFeed === null ? null : () => void handleRefresh(readingFeed.id)}
                  onRebuildSearch={() => void handleRebuildSearch()}
                  onRetry={() => setEntriesVersion((current) => current + 1)}
                  onReturnToLatest={handleReturnToLatest}
                  onRetryTimelineSave={() => {
                    if (timelineSaveFailure !== null) {
                      void persistTimelineAnchor(timelineSaveFailure.scope, timelineSaveFailure.anchorEntryId);
                    }
                  }}
                  onSelectEntry={handleOpenEntry}
                  onToggleEntrySelection={toggleEntrySelection}
                  onToggleSelectionMode={toggleSelectionMode}
                  onExitSelectionMode={exitSelectionMode}
                  isSelectionMode={isSelectionMode}
                  selectedEntryId={openedEntry?.entry.id ?? null}
                  selectedEntryIds={selectedEntryIds}
                  pendingEntryIds={pendingReadingEntryIds}
                  selection={selection}
                  showAddFeed={selection.kind !== 'search' && selection.kind !== 'saved-search' && feeds.length === 0}
                />
                {articlePane}
              </>
            ) : (
              <>
                <SourceListPane
                  feeds={managementFeeds}
                  isExportingOpml={isExportingOpml}
                  isExportingReadingData={isExportingReadingData}
                  isSelectingOpml={isSelectingOpml}
                  isSelectingReadingData={isSelectingReadingData}
                  mode={selection.kind}
                  notice={readingDataNotice ?? opmlNotice}
                  onAddFeed={serviceStatus.status === 'ready' ? () => setAddDialogOpen(true) : undefined}
                  onExportOpml={() => void handleExportOpml()}
                  onExportReadingData={() => void handleExportReadingData()}
                  onSelectFeed={(feedId) => {
                    if (selection.kind === 'all-sources' || selection.kind === 'needs-attention') {
                      setSelection({ kind: selection.kind, feedId });
                    }
                  }}
                  onSelectOpml={() => void handleSelectOpmlFile()}
                  onSelectReadingData={() => void handleSelectReadingDataFile()}
                  selectedFeedId={selectedManagementFeed?.id ?? null}
                  title={managementTitle}
                />
                <SourceDetailPane
                  feed={selectedManagementFeed}
                  isRefreshing={selectedManagementFeed !== null && refreshingFeedId === selectedManagementFeed.id}
                  notice={notice}
                  onRead={(feedId) => selectWorkspace({ kind: 'feed', feedId })}
                  onRefresh={(feedId) => void handleRefresh(feedId)}
                  onMove={(feed) => openFolderDialog({ kind: 'move-feed', feed })}
                  onBackfillConfirmed={(result) => {
                    toast.success('历史文章标签已回填', {
                      description: `已更新 ${result.affectedEntryCount} 篇文章的 ${result.affectedAssignmentCount} 个标签关联。`,
                    });
                    setEntriesVersion((current) => current + 1);
                  }}
                />
              </>
            )}
          </div>

          {monitorError === null && feedUnreadCountsError === null && folderMonitorError === null ? null : (
            <div className="pointer-events-none absolute right-4 top-12 z-20 flex w-[360px] flex-col gap-2">
              {monitorError === null ? null : (
                <Alert variant="destructive">
                  <TriangleAlertIcon />
                  <AlertTitle>{monitorError.title}</AlertTitle>
                  <AlertDescription>{monitorError.message}</AlertDescription>
                </Alert>
              )}
              {feedUnreadCountsError === null ? null : <NoticeAlert notice={feedUnreadCountsError} />}
              {folderMonitorError === null ? null : (
                <Alert variant="destructive">
                  <TriangleAlertIcon />
                  <AlertTitle>无法刷新文件夹数据</AlertTitle>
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

      <Dialog onOpenChange={handleReadingDataDialogOpenChange} open={readingDataDialog !== null}>
        {readingDataDialog === null ? null : (
          <ReadingDataImportDialogContent
            notice={readingDataDialogNotice}
            onCancel={() => void handleCancelReadingDataImport()}
            onConfirm={() => void handleConfirmReadingDataImport()}
            onDone={() => setReadingDataDialog(null)}
            state={readingDataDialog}
          />
        )}
      </Dialog>

      <Dialog onOpenChange={(open) => (!open ? closeFolderDialog() : undefined)} open={folderDialog !== null}>
        {folderDialog === null ? null : (
          <FolderMutationDialogContent
            folders={folders}
            isSubmitting={isFolderSubmitting}
            name={folderDialogName}
            notice={folderDialogNotice}
            onCancel={closeFolderDialog}
            onNameChange={(value) => {
              setFolderDialogName(value);
              setFolderDialogNotice(null);
            }}
            onParentChange={(value) => {
              setFolderDialogParentId(value);
              setFolderDialogNotice(null);
            }}
            onSubmit={(event) => void handleFolderDialogSubmit(event)}
            parentId={folderDialogParentId}
            state={folderDialog}
            blockingCounts={folderDeleteBlock}
          />
        )}
      </Dialog>

      <Dialog
        onOpenChange={(open) => {
          if (!open && scopeCommandDialog?.isCommitting !== true) setScopeCommandDialog(null);
        }}
        open={scopeCommandDialog !== null}
      >
        {scopeCommandDialog === null ? null : (
          <ScopeCommandDialogContent
            state={scopeCommandDialog}
            onCancel={() => setScopeCommandDialog(null)}
            onConfirm={() => void commitScopeCommand()}
          />
        )}
      </Dialog>
    </>
  );
}

function readingScopeFor(
  selection: Extract<
    WorkspaceSelection,
    { kind: 'inbox' | 'unread' | 'favorite' | 'later' | 'archive' | 'feed' | 'folder' }
  >,
): ReadingScope {
  if (selection.kind === 'feed') return { kind: 'feed', feedId: selection.feedId };
  if (selection.kind === 'folder') return { kind: 'folder', folderId: selection.folderId };
  return { kind: selection.kind };
}

function readingScopesMatch(left: ReadingScope, right: ReadingScope): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === 'feed') return right.kind === 'feed' && left.feedId === right.feedId;
  if (left.kind === 'folder') return right.kind === 'folder' && left.folderId === right.folderId;
  return true;
}

export function readingProgress(scroller: Pick<HTMLElement, 'scrollTop' | 'scrollHeight' | 'clientHeight'>): number {
  const maximum = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  if (maximum === 0) return 0;
  return Math.min(1, Math.max(0, scroller.scrollTop / maximum));
}

function readingScopeCommandScopeFor(selection: WorkspaceSelection): ReadingScopeCommandScope | null {
  if (selection.kind === 'inbox' || selection.kind === 'unread') return { kind: selection.kind };
  if (selection.kind === 'feed') return { kind: 'feed', feedId: selection.feedId };
  if (selection.kind === 'folder') return { kind: 'folder', folderId: selection.folderId };
  return null;
}

function isReadingSelection(
  selection: WorkspaceSelection,
): selection is Extract<
  WorkspaceSelection,
  { kind: 'inbox' | 'unread' | 'favorite' | 'later' | 'archive' | 'feed' | 'folder' }
> {
  return (
    selection.kind === 'inbox' ||
    selection.kind === 'unread' ||
    selection.kind === 'favorite' ||
    selection.kind === 'later' ||
    selection.kind === 'archive' ||
    selection.kind === 'feed' ||
    selection.kind === 'folder'
  );
}

function isEntryListSelection(
  selection: WorkspaceSelection,
): selection is Extract<WorkspaceSelection, { kind: 'search' | 'saved-search' }> | ReturnTypeNarrowedReadingSelection {
  return selection.kind === 'search' || selection.kind === 'saved-search' || isReadingSelection(selection);
}

function searchRetrievalForSelection(selection: WorkspaceSelection): EntrySearchRetrieval | null {
  if (selection.kind === 'search') return selection.retrieval;
  if (selection.kind === 'saved-search') return selection.savedSearch.query.text?.retrieval ?? null;
  return null;
}

type ReturnTypeNarrowedReadingSelection = Extract<
  WorkspaceSelection,
  { kind: 'inbox' | 'unread' | 'favorite' | 'later' | 'archive' | 'feed' | 'folder' }
>;

function readingScopesEqual(left: ReadingScopeCommandScope, right: ReadingScopeCommandScope): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === 'feed') return right.kind === 'feed' && left.feedId === right.feedId;
  if (left.kind === 'folder') return right.kind === 'folder' && left.folderId === right.folderId;
  return true;
}

function workspaceSelectionsEqual(left: WorkspaceSelection, right: WorkspaceSelection): boolean {
  if (left.kind !== right.kind) return false;
  switch (left.kind) {
    case 'inbox':
    case 'unread':
    case 'favorite':
    case 'later':
    case 'archive':
    case 'duplicates':
      return true;
    case 'search':
      return right.kind === 'search' && left.query === right.query && left.retrieval === right.retrieval;
    case 'saved-search':
      return (
        right.kind === 'saved-search' &&
        left.savedSearch.id === right.savedSearch.id &&
        left.savedSearch.version === right.savedSearch.version
      );
    case 'feed':
      return right.kind === 'feed' && left.feedId === right.feedId;
    case 'all-sources':
    case 'needs-attention':
      return right.kind === left.kind && left.feedId === right.feedId;
    case 'folder':
      return right.kind === 'folder' && left.folderId === right.folderId;
  }
}

function upsertReadingEntry(
  entries: ReadingEntry[],
  entry: ReadingEntry,
  selection: WorkspaceSelection,
): ReadingEntry[] {
  if (selection.kind === 'search' || selection.kind === 'saved-search') {
    return entries.map((item) => (item.entry.id === entry.entry.id ? entry : item));
  }
  const next = entries.filter((item) => item.entry.id !== entry.entry.id);
  next.push(entry);
  return next.toSorted((left, right) => {
    const timeDifference = readingEntrySortAtMs(right, selection) - readingEntrySortAtMs(left, selection);
    if (timeDifference !== 0) return timeDifference;
    if (left.entry.id === right.entry.id) return 0;
    return left.entry.id < right.entry.id ? 1 : -1;
  });
}

function readingEntrySortAtMs(entry: ReadingEntry, selection: WorkspaceSelection): number {
  if (selection.kind === 'favorite') {
    if (entry.state.starredAtMs === null) throw new Error(`Favorite entry is missing starred time: ${entry.entry.id}`);
    return entry.state.starredAtMs;
  }
  if (selection.kind === 'later') {
    if (entry.state.savedForLaterAtMs === null) {
      throw new Error(`Later entry is missing saved-for-later time: ${entry.entry.id}`);
    }
    return entry.state.savedForLaterAtMs;
  }
  if (selection.kind === 'archive') {
    if (entry.state.archivedAtMs === null)
      throw new Error(`Archived entry is missing archived time: ${entry.entry.id}`);
    return entry.state.archivedAtMs;
  }
  return entry.entry.createdAtMs;
}

function entryMatchesReadingSelection(entry: ReadingEntry, selection: WorkspaceSelection): boolean {
  if (!isReadingSelection(selection)) return true;
  if (selection.kind === 'favorite') return entry.state.isStarred;
  if (selection.kind === 'later') return entry.state.isSavedForLater && !entry.state.isArchived;
  if (selection.kind === 'archive') return entry.state.isArchived;
  if (entry.state.isArchived) return false;
  return selection.kind !== 'unread' || !entry.state.isRead;
}

function entryWasAffectedByScopeCommand(
  entry: ReadingEntry,
  scope: ReadingScopeCommandScope,
  feeds: Feed[],
  folders: Folder[],
): boolean {
  if (entry.state.isRead || entry.state.isArchived) return false;
  if (scope.kind === 'inbox' || scope.kind === 'unread') return true;
  if (scope.kind === 'feed') return entry.entry.feedId === scope.feedId;

  const feed = feeds.find((candidate) => candidate.id === entry.entry.feedId);
  if (feed?.folderId === null || feed?.folderId === undefined) return false;
  const foldersById = new Map(folders.map((folder) => [folder.id, folder]));
  let folderId: string | null = feed.folderId;
  while (folderId !== null) {
    if (folderId === scope.folderId) return true;
    folderId = foldersById.get(folderId)?.parentId ?? null;
  }
  return false;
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
  let context = '收件箱';
  if (selection.kind === 'unread') context = '未读';
  if (selection.kind === 'favorite') context = '收藏';
  if (selection.kind === 'later') context = '稍后读';
  if (selection.kind === 'archive') context = '归档';
  if (selection.kind === 'duplicates') context = '近重复';
  if (selection.kind === 'all-sources') context = '全部来源';
  if (selection.kind === 'needs-attention') context = '需要处理';
  if (selection.kind === 'feed') context = feedsById.get(selection.feedId)?.title ?? '来源';
  if (selection.kind === 'folder') context = foldersById.get(selection.folderId)?.name ?? '文件夹';
  if (selection.kind === 'search') context = `搜索：${selection.query}`;
  if (selection.kind === 'saved-search') context = `保存搜索：${selection.savedSearch.name}`;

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
  feeds: Feed[];
  feedUnreadCounts: Map<string, number>;
  folderUnreadCounts: Map<string, number>;
  folders: Folder[];
  metadata: AppMetadata;
  movingFeedId: string | null;
  onCreateRootFolder: () => void;
  onFolderAction: (state: FolderDialogState) => void;
  onMoveFeed: (feedId: string, folderId: string | null) => void;
  onOpenSettings: () => void;
  onSelectSearchResult: (selection: EntrySearchSelection) => void;
  onSelectInbox: () => void;
  onSelectUnread: () => void;
  onSelectFavorite: () => void;
  onSelectLater: () => void;
  onSelectArchive: () => void;
  onSelectDuplicates: () => void;
  onSelectAllSources: () => void;
  onSelectFeed: (feedId: string) => void;
  onSelectFolder: (folderId: string) => void;
  onSelectNeedsAttention: () => void;
  readingCounts: ReadingCounts | null;
  selection: WorkspaceSelection;
  serviceStatus: LocalServiceStatus;
};

function FeedSidebar(props: FeedSidebarProps): ReactElement {
  const [isUncategorizedOpen, setIsUncategorizedOpen] = useState(true);
  const [draggedFeedId, setDraggedFeedId] = useState<string | null>(null);
  const [dropTargetFolderId, setDropTargetFolderId] = useState<string | null | undefined>(undefined);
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
  const rootFeeds = feedsByFolderId.get(null) ?? [];
  const canSearch = props.canAddFeed && props.feeds.length > 0;
  const draggedFeed = draggedFeedId === null ? null : props.feeds.find((feed) => feed.id === draggedFeedId);
  const canDropInto = (folderId: string | null): boolean =>
    draggedFeed !== undefined && draggedFeed !== null && draggedFeed.folderId !== folderId;
  const handleDragOverFolder = (event: DragEvent<HTMLElement>, folderId: string | null): void => {
    if (!canDropInto(folderId)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    setDropTargetFolderId(folderId);
  };
  const handleDropIntoFolder = (event: DragEvent<HTMLElement>, folderId: string | null): void => {
    if (!canDropInto(folderId) || draggedFeedId === null) return;
    event.preventDefault();
    props.onMoveFeed(draggedFeedId, folderId);
    setDraggedFeedId(null);
    setDropTargetFolderId(undefined);
  };
  const clearDragState = (): void => {
    setDraggedFeedId(null);
    setDropTargetFolderId(undefined);
  };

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

      <div className="px-3.5 pb-3 pt-1">
        <EntrySearchCommand disabled={!canSearch} feeds={props.feeds} onSelectResult={props.onSelectSearchResult} />
      </div>

      <ScrollArea className="min-h-0 flex-1">
        <div className="px-2 pb-3">
          <SidebarLabel>Library</SidebarLabel>
          <SidebarNavButton
            active={props.selection.kind === 'inbox'}
            count={props.readingCounts?.inbox ?? '—'}
            icon={InboxIcon}
            label="收件箱"
            onClick={props.onSelectInbox}
          />
          <SidebarNavButton
            active={props.selection.kind === 'unread'}
            count={props.readingCounts?.unread ?? '—'}
            icon={MailIcon}
            label="未读"
            onClick={props.onSelectUnread}
          />
          <SidebarNavButton
            active={props.selection.kind === 'favorite'}
            count={props.readingCounts?.favorite ?? '—'}
            icon={StarIcon}
            label="收藏"
            onClick={props.onSelectFavorite}
          />
          <SidebarNavButton
            active={props.selection.kind === 'later'}
            count={props.readingCounts?.later ?? '—'}
            icon={Clock3Icon}
            label="稍后读"
            onClick={props.onSelectLater}
          />
          <SidebarNavButton
            active={props.selection.kind === 'archive'}
            count={props.readingCounts?.archive ?? '—'}
            icon={ArchiveIcon}
            label="归档"
            onClick={props.onSelectArchive}
          />
          <SidebarNavButton
            active={props.selection.kind === 'duplicates'}
            icon={FileStackIcon}
            label="近重复"
            onClick={props.onSelectDuplicates}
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
          <div className="flex items-center px-2 pb-1 pt-3">
            <div className="min-w-0 flex-1">
              <div className="font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
                Folders
              </div>
            </div>
            {props.canAddFeed ? (
              <Button aria-label="新建根文件夹" onClick={props.onCreateRootFolder} size="icon-sm" variant="ghost">
                <FolderPlusIcon />
              </Button>
            ) : null}
          </div>
          <div className="flex flex-col gap-0.5" data-testid="source-tree">
            {props.feeds.length === 0 && folderTree.length === 0 ? (
              <p className="px-2 py-3 text-xs leading-5 text-muted-foreground">添加订阅后，来源会在这里持续更新。</p>
            ) : (
              <>
                <Collapsible onOpenChange={setIsUncategorizedOpen} open={isUncategorizedOpen}>
                  <div
                    className={cn(
                      'rounded-md transition-colors',
                      dropTargetFolderId === null && 'bg-primary/10 ring-1 ring-inset ring-primary',
                    )}
                    data-drop-target={dropTargetFolderId === null ? 'true' : undefined}
                    onDragOver={(event) => handleDragOverFolder(event, null)}
                    onDrop={(event) => handleDropIntoFolder(event, null)}
                  >
                    <CollapsibleTrigger asChild>
                      <button
                        aria-label={`${isUncategorizedOpen ? '收起' : '展开'}未分类来源`}
                        className="flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] text-muted-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-[-2px]"
                        type="button"
                      >
                        <ChevronRightIcon
                          aria-hidden="true"
                          className={cn('size-3 transition-transform', isUncategorizedOpen && 'rotate-90')}
                        />
                        <InboxIcon aria-hidden="true" className="size-3.5" />
                        <span className="min-w-0 flex-1 truncate italic">未分类</span>
                        <span className="font-mono text-[10px]">{rootFeeds.length}</span>
                      </button>
                    </CollapsibleTrigger>
                  </div>
                  <CollapsibleContent className="relative" data-testid="uncategorized-tree-children">
                    {rootFeeds.map((feed) => (
                      <SidebarFeedButton
                        active={props.selection.kind === 'feed' && props.selection.feedId === feed.id}
                        depth={1}
                        feed={feed}
                        isDragging={draggedFeedId === feed.id}
                        isMoving={props.movingFeedId === feed.id}
                        key={feed.id}
                        onDragEnd={clearDragState}
                        onDragStart={setDraggedFeedId}
                        onSelect={props.onSelectFeed}
                        unreadCount={props.feedUnreadCounts.get(feed.id) ?? null}
                      />
                    ))}
                    {rootFeeds.length === 0 ? <SidebarFolderEmpty depth={1} /> : null}
                  </CollapsibleContent>
                </Collapsible>
                {folderTree.map((folder) => (
                  <SidebarFolderNode
                    draggedFeedId={draggedFeedId}
                    dropTargetFolderId={dropTargetFolderId}
                    feedsByFolderId={feedsByFolderId}
                    feedUnreadCounts={props.feedUnreadCounts}
                    folderUnreadCounts={props.folderUnreadCounts}
                    folder={folder}
                    isMovingFeedId={props.movingFeedId}
                    key={folder.id}
                    onDragEnd={clearDragState}
                    onDragOverFolder={handleDragOverFolder}
                    onDragStart={setDraggedFeedId}
                    onDropIntoFolder={handleDropIntoFolder}
                    onFolderAction={props.onFolderAction}
                    onSelectFeed={props.onSelectFeed}
                    onSelectFolder={props.onSelectFolder}
                    selection={props.selection}
                  />
                ))}
              </>
            )}
          </div>
        </div>
      </ScrollArea>

      <div className="flex items-center gap-2.5 border-t bg-secondary px-3.5 py-3" data-testid="sidebar-footer">
        <span
          aria-hidden="true"
          className="flex size-[26px] shrink-0 items-center justify-center rounded-full bg-foreground font-sans text-[11px] font-semibold uppercase tracking-[0.04em] text-background"
          data-testid="sidebar-avatar"
        >
          {props.metadata.productName.trim().charAt(0).toUpperCase() || 'A'}
        </span>
        <span className="flex min-w-0 flex-1 flex-col leading-tight">
          <span className="truncate text-[13px] font-medium text-foreground">本地</span>
          <span className="truncate font-mono text-[10.5px] tracking-[0.02em] text-muted-foreground">
            rss.db · <span data-testid="app-version">v{props.metadata.version}</span> ·{' '}
            <span data-testid="app-platform">{platformLabels[props.metadata.platform]}</span>
          </span>
        </span>
        <ServiceStatusBadge status={props.serviceStatus} />
        <Button aria-label="设置" onClick={props.onOpenSettings} size="icon-sm" title="设置" variant="ghost">
          <SettingsIcon aria-hidden="true" />
        </Button>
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

function folderMoveTargets(folders: Folder[], state: FolderDialogState): Folder[] {
  if (state.kind !== 'move') return folders;
  const foldersById = new Map(folders.map((folder) => [folder.id, folder]));
  return folders.filter((candidate) => {
    let current: Folder | undefined = candidate;
    while (current !== undefined) {
      if (current.id === state.folder.id) return false;
      current = current.parentId === null ? undefined : foldersById.get(current.parentId);
    }
    return true;
  });
}

function folderPathLabel(folderId: string, folders: Folder[]): string {
  const foldersById = new Map(folders.map((folder) => [folder.id, folder]));
  const names: string[] = [];
  let current = foldersById.get(folderId);
  while (current !== undefined) {
    names.unshift(current.name);
    current = current.parentId === null ? undefined : foldersById.get(current.parentId);
  }
  return names.join(' / ');
}

function SidebarFolderNode({
  depth = 0,
  draggedFeedId,
  dropTargetFolderId,
  feedsByFolderId,
  feedUnreadCounts,
  folderUnreadCounts,
  folder,
  isMovingFeedId,
  onDragEnd,
  onDragOverFolder,
  onDragStart,
  onDropIntoFolder,
  onFolderAction,
  onSelectFeed,
  onSelectFolder,
  selection,
}: {
  depth?: number;
  draggedFeedId: string | null;
  dropTargetFolderId: string | null | undefined;
  feedsByFolderId: Map<string | null, Feed[]>;
  feedUnreadCounts: Map<string, number>;
  folderUnreadCounts: Map<string, number>;
  folder: FolderTreeNode;
  isMovingFeedId: string | null;
  onDragEnd: () => void;
  onDragOverFolder: (event: DragEvent<HTMLElement>, folderId: string | null) => void;
  onDragStart: (feedId: string) => void;
  onDropIntoFolder: (event: DragEvent<HTMLElement>, folderId: string | null) => void;
  onFolderAction: (state: FolderDialogState) => void;
  onSelectFeed: (feedId: string) => void;
  onSelectFolder: (folderId: string) => void;
  selection: WorkspaceSelection;
}): ReactElement {
  const [isOpen, setIsOpen] = useState(true);
  const directFeeds = feedsByFolderId.get(folder.id) ?? [];
  const isActive = selection.kind === 'folder' && selection.folderId === folder.id;
  const hasChildren = directFeeds.length > 0 || folder.children.length > 0;
  const unreadCount = folderUnreadCounts.get(folder.id) ?? '—';
  const indent = 8 + depth * 14;
  const isDropTarget = dropTargetFolderId === folder.id;
  return (
    <Collapsible onOpenChange={setIsOpen} open={isOpen}>
      <div
        className={cn(
          'group relative flex h-7 w-full items-center rounded-md pr-1 transition-colors',
          isActive ? 'bg-accent font-medium text-foreground' : 'hover:bg-muted',
          isDropTarget && 'bg-primary/10 ring-1 ring-inset ring-primary',
        )}
        data-drop-target={isDropTarget ? 'true' : undefined}
        data-testid={`folder-tree-row-${folder.id}`}
        onDragEnter={(event) => onDragOverFolder(event, folder.id)}
        onDragOver={(event) => onDragOverFolder(event, folder.id)}
        onDrop={(event) => onDropIntoFolder(event, folder.id)}
        style={{ paddingLeft: `${indent}px` }}
      >
        <SidebarTreeGuide depth={depth} indent={indent} />
        <CollapsibleTrigger asChild>
          <button
            aria-label={`${isOpen ? '收起' : '展开'}文件夹 ${folder.name}`}
            className="flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-40"
            disabled={!hasChildren}
            type="button"
          >
            <ChevronRightIcon aria-hidden="true" className={cn('size-3 transition-transform', isOpen && 'rotate-90')} />
          </button>
        </CollapsibleTrigger>
        <button
          aria-current={isActive ? 'true' : undefined}
          aria-label={`阅读文件夹 ${folder.name} ${unreadCount}`}
          className="flex h-7 min-w-0 flex-1 items-center gap-2 rounded px-1 text-left text-[13px] focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-[-2px]"
          onClick={() => onSelectFolder(folder.id)}
          type="button"
        >
          {isOpen ? (
            <FolderOpenIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
          ) : (
            <FolderIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
          )}
          <span className="min-w-0 flex-1 truncate">{folder.name}</span>
          <span className="font-mono text-[10px] text-muted-foreground">{unreadCount}</span>
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              aria-label={`文件夹 ${folder.name} 操作`}
              className="opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100 aria-expanded:opacity-100"
              size="icon-sm"
              variant="ghost"
            >
              <MoreHorizontalIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuGroup>
              <DropdownMenuItem
                onSelect={() => onFolderAction({ kind: 'create', parentId: folder.id, parentName: folder.name })}
              >
                <FolderPlusIcon />
                新建子文件夹
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onFolderAction({ kind: 'rename', folder })}>
                <PencilIcon />
                重命名文件夹
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onFolderAction({ kind: 'move', folder })}>
                <MoveIcon />
                移动文件夹
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => onFolderAction({ kind: 'delete', folder })} variant="destructive">
                <Trash2Icon />
                删除文件夹
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <CollapsibleContent className="relative" data-testid={`folder-tree-children-${folder.id}`}>
        {directFeeds.map((feed) => (
          <SidebarFeedButton
            active={selection.kind === 'feed' && selection.feedId === feed.id}
            depth={depth + 1}
            feed={feed}
            isDragging={draggedFeedId === feed.id}
            isMoving={isMovingFeedId === feed.id}
            key={feed.id}
            onDragEnd={onDragEnd}
            onDragStart={onDragStart}
            onSelect={onSelectFeed}
            unreadCount={feedUnreadCounts.get(feed.id) ?? null}
          />
        ))}
        {folder.children.map((child) => (
          <SidebarFolderNode
            depth={depth + 1}
            draggedFeedId={draggedFeedId}
            dropTargetFolderId={dropTargetFolderId}
            feedsByFolderId={feedsByFolderId}
            feedUnreadCounts={feedUnreadCounts}
            folderUnreadCounts={folderUnreadCounts}
            folder={child}
            isMovingFeedId={isMovingFeedId}
            key={child.id}
            onDragEnd={onDragEnd}
            onDragOverFolder={onDragOverFolder}
            onDragStart={onDragStart}
            onDropIntoFolder={onDropIntoFolder}
            onFolderAction={onFolderAction}
            onSelectFeed={onSelectFeed}
            onSelectFolder={onSelectFolder}
            selection={selection}
          />
        ))}
        {!hasChildren ? <SidebarFolderEmpty depth={depth + 1} /> : null}
      </CollapsibleContent>
    </Collapsible>
  );
}

function SidebarFeedButton({
  active,
  depth,
  feed,
  isDragging,
  isMoving,
  onDragEnd,
  onDragStart,
  onSelect,
  unreadCount,
}: {
  active: boolean;
  depth: number;
  feed: Feed;
  isDragging: boolean;
  isMoving: boolean;
  onDragEnd: () => void;
  onDragStart: (feedId: string) => void;
  onSelect: (feedId: string) => void;
  unreadCount: number | null;
}): ReactElement {
  const indent = 8 + depth * 14;
  return (
    <button
      aria-busy={isMoving || undefined}
      aria-current={active ? 'true' : undefined}
      aria-grabbed={isDragging}
      aria-label={`阅读来源 ${feed.title}`}
      className={cn(
        'group relative flex h-7 w-full items-center gap-2 rounded-md pr-2 text-left text-[13px] transition-colors focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-[-2px]',
        active ? 'bg-accent font-medium text-foreground' : 'hover:bg-muted',
        isDragging && 'bg-background opacity-40',
      )}
      draggable={!isMoving}
      onDragEnd={onDragEnd}
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', feed.id);
        onDragStart(feed.id);
      }}
      onClick={() => onSelect(feed.id)}
      style={{ paddingLeft: `${indent + 20}px` }}
      type="button"
    >
      <SidebarTreeGuide depth={depth} indent={indent} />
      <GripVerticalIcon
        aria-hidden="true"
        className={cn(
          'absolute size-3 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100',
          isDragging && 'opacity-100',
        )}
        style={{ left: `${indent + 2}px` }}
      />
      <span
        aria-hidden="true"
        className={cn('size-1.5 shrink-0 rounded-full', feed.lastError === null ? 'bg-signal' : 'bg-destructive')}
      />
      <span className="min-w-0 flex-1 truncate">{feed.title}</span>
      <span className={cn('font-mono text-[10px]', active ? 'text-foreground' : 'text-muted-foreground')}>
        {unreadCount ?? '—'}
      </span>
    </button>
  );
}

function SidebarTreeGuide({ depth, indent }: { depth: number; indent: number }): ReactElement | null {
  if (depth === 0) return null;
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute bottom-1 top-1 w-px bg-border"
      style={{ left: `${indent - 7}px` }}
    />
  );
}

function SidebarFolderEmpty({ depth }: { depth: number }): ReactElement {
  const indent = 8 + depth * 14;
  return (
    <div
      className="relative py-1 pr-2 text-[11px] italic leading-5 text-muted-foreground"
      style={{ paddingLeft: `${indent + 20}px` }}
    >
      <SidebarTreeGuide depth={depth} indent={indent} />
      拖拽订阅到此处
    </div>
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
  count?: number | string;
  icon: LucideIcon;
  label: string;
  onClick: () => void;
}): ReactElement {
  return (
    <button
      aria-current={active ? 'page' : undefined}
      aria-label={count === undefined ? label : `${label} ${count}`}
      className={cn(
        'flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-[13px] transition-colors',
        active ? 'bg-accent font-medium text-foreground' : 'text-secondary-foreground hover:bg-muted',
      )}
      onClick={onClick}
      type="button"
    >
      <Icon aria-hidden="true" className="size-3.5 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate text-left">{label}</span>
      {count === undefined ? null : <span className="font-mono text-[10px] text-muted-foreground">{count}</span>}
    </button>
  );
}

type EntryListPaneProps = {
  activeTagCount: number;
  allSelectedRead: boolean;
  allSelectedStarred: boolean;
  allSelectedSaved: boolean;
  allSelectedArchived: boolean;
  batchCommandNotice: Notice | null;
  commandFailure: ReadingCommandFailure | null;
  entries: ReadingEntry[];
  searchHits: Map<string, AdvancedSearchHit>;
  searchStatus: AdvancedSearchStatus | null;
  searchStatusError: Notice | null;
  searchRebuildError: Notice | null;
  error: Notice | null;
  feed: Feed | null;
  folder: Folder | null;
  folderUnreadCount: number | null;
  feedsById: Map<string, Feed>;
  isLoading: boolean;
  isLoadingMore: boolean;
  isBatchCommandPending: boolean;
  isRefreshing: boolean;
  isRebuildingSearch: boolean;
  nextCursor: string | null;
  notice: Notice | null;
  onLoadMore: () => void;
  onBatchCommand: (command: ReadingEntryCommand['command']) => void;
  tagAction: ReactNode;
  onCommandEntry: (entry: ReadingEntry, command: ReadingEntryCommand['command']) => void;
  onMarkAllRead: (() => void) | null;
  onRefresh: (() => void) | null;
  onRebuildSearch: () => void;
  onRetry: () => void;
  onSelectEntry: (entry: ReadingEntry) => void;
  onToggleEntrySelection: (entryId: string) => void;
  onToggleSelectionMode: () => void;
  onExitSelectionMode: () => void;
  isSelectionMode: boolean;
  readingCountsError: Notice | null;
  selectedEntryId: string | null;
  selectedEntryIds: Set<string>;
  scrollContainerRef: RefObject<HTMLDivElement | null>;
  pendingEntryIds: Set<string>;
  timelineHasNewerEntries: boolean;
  timelineNotice: Notice | null;
  timelineSaveFailure: (Notice & { scope: ReadingScope; anchorEntryId: string }) | null;
  onReturnToLatest: () => void;
  onRetryTimelineSave: () => void;
  selection: Extract<
    WorkspaceSelection,
    {
      kind: 'inbox' | 'unread' | 'favorite' | 'later' | 'archive' | 'feed' | 'folder' | 'search' | 'saved-search';
    }
  >;
  showAddFeed: boolean;
};

function EntryListPane(props: EntryListPaneProps): ReactElement {
  const retrieval = searchRetrievalForSelection(props.selection);
  const searchCapability = retrieval === null || props.searchStatus === null ? null : props.searchStatus[retrieval];
  const summaryCacheRef = useRef(new Map<string, { rawSummary: string | null; plainText: string | null }>());
  const summaryProjection = useMemo(() => {
    const nextCache = new Map<string, { rawSummary: string | null; plainText: string | null }>();
    const summariesByEntryId = new Map<string, string | null>();
    for (const { entry } of props.entries) {
      const cached = summaryCacheRef.current.get(entry.id);
      const plainText =
        cached !== undefined && cached.rawSummary === entry.summary
          ? cached.plainText
          : summaryToPlainText(entry.summary);
      nextCache.set(entry.id, { rawSummary: entry.summary, plainText });
      summariesByEntryId.set(entry.id, plainText);
    }
    return { nextCache, summariesByEntryId };
  }, [props.entries]);
  useEffect(() => {
    summaryCacheRef.current = summaryProjection.nextCache;
  }, [summaryProjection.nextCache]);
  const summariesByEntryId = summaryProjection.summariesByEntryId;
  const title =
    props.selection.kind === 'search'
      ? `搜索：${props.selection.query}`
      : props.selection.kind === 'saved-search'
        ? `保存搜索：${props.selection.savedSearch.name}`
        : props.selection.kind === 'inbox'
          ? '收件箱'
          : props.selection.kind === 'unread'
            ? '未读'
            : props.selection.kind === 'favorite'
              ? '收藏'
              : props.selection.kind === 'later'
                ? '稍后读'
                : props.selection.kind === 'archive'
                  ? '归档'
                  : props.selection.kind === 'folder'
                    ? (props.folder?.name ?? '文件夹')
                    : (props.feed?.title ?? '来源条目');

  return (
    <section className="relative flex min-h-0 min-w-0 flex-col border-r bg-background" data-testid="entries-pane">
      <header className="flex min-h-[66px] flex-wrap items-start gap-x-3 gap-y-2 border-b px-5 py-3.5">
        <div className="min-w-40 flex-1">
          <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted-foreground">Reading</div>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h1 className="min-w-0 break-words text-pretty font-serif text-xl font-semibold tracking-[-0.02em]">
              {title}
            </h1>
            {props.selection.kind === 'search' ? (
              <Badge variant="outline">{searchModeLabel(props.selection.retrieval)}</Badge>
            ) : props.selection.kind === 'saved-search' ? (
              <>
                <Badge variant="outline">v{props.selection.savedSearch.version}</Badge>
                {retrieval === null ? null : <Badge variant="outline">{searchModeLabel(retrieval)}</Badge>}
              </>
            ) : null}
            {props.activeTagCount === 0 ? null : <Badge variant="secondary">标签 × {props.activeTagCount}</Badge>}
          </div>
        </div>
        <div className="flex max-w-full shrink-0 flex-wrap gap-1">
          {props.timelineHasNewerEntries ? (
            <Button onClick={props.onReturnToLatest} size="sm" variant="outline">
              回到最新
            </Button>
          ) : null}
          {props.onMarkAllRead === null ? null : (
            <Button disabled={props.folderUnreadCount === 0} onClick={props.onMarkAllRead} size="sm" variant="outline">
              <CircleCheckIcon data-icon="inline-start" />
              全部标记已读
            </Button>
          )}
          <Button
            aria-label="选择"
            aria-pressed={props.isSelectionMode}
            data-testid="selection-mode-toggle"
            onClick={props.onToggleSelectionMode}
            size="sm"
            variant={props.isSelectionMode ? 'default' : 'outline'}
          >
            <CheckSquareIcon data-icon="inline-start" />
            选择
          </Button>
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
        </div>
      </header>

      {props.batchCommandNotice === null ? null : (
        <div className="border-b p-3">
          <NoticeAlert notice={props.batchCommandNotice} />
        </div>
      )}
      {props.commandFailure === null ? null : (
        <div className="border-b p-3">
          <NoticeAlert notice={props.commandFailure} />
        </div>
      )}

      {props.notice === null ? null : (
        <div className="border-b p-3">
          <NoticeAlert notice={props.notice} />
        </div>
      )}
      {props.timelineNotice === null ? null : (
        <div className="border-b p-3">
          <NoticeAlert notice={props.timelineNotice} />
        </div>
      )}
      {props.timelineSaveFailure === null ? null : (
        <div className="border-b p-3">
          <NoticeAlert notice={props.timelineSaveFailure} />
          <Button className="mt-2" onClick={props.onRetryTimelineSave} size="sm" variant="outline">
            <RefreshCwIcon data-icon="inline-start" />
            重试保存时间线位置
          </Button>
        </div>
      )}
      {props.readingCountsError === null ? null : (
        <div className="border-b p-3">
          <NoticeAlert notice={props.readingCountsError} />
        </div>
      )}
      {retrieval === null || searchCapability === null || searchCapability.status === 'ready' ? null : (
        <div className="border-b p-3">
          <SearchCapabilityAlert
            capability={searchCapability}
            dirtyEntryCount={props.searchStatus?.dirtyEntryCount ?? 0}
            isRebuilding={props.isRebuildingSearch}
            onRebuild={props.onRebuildSearch}
            retrieval={retrieval}
          />
        </div>
      )}
      {props.searchStatusError === null ? null : (
        <div className="border-b p-3">
          <NoticeAlert notice={props.searchStatusError} />
        </div>
      )}
      {props.searchRebuildError === null ? null : (
        <div className="border-b p-3">
          <NoticeAlert notice={props.searchRebuildError} />
        </div>
      )}
      {props.error === null ||
      (retrieval !== null && searchCapability !== null && searchCapability.status !== 'ready') ? null : (
        <div className="border-b p-3">
          <NoticeAlert notice={props.error} />
          <Button className="mt-2" onClick={props.onRetry} size="sm" variant="outline">
            <RefreshCwIcon />
            重试读取
          </Button>
        </div>
      )}

      <ScrollArea className="min-h-0 flex-1" viewportRef={props.scrollContainerRef}>
        {retrieval !== null && searchCapability !== null && searchCapability.status !== 'ready' ? (
          <div className="flex min-h-full flex-col items-center justify-center px-8 py-12 text-center text-muted-foreground">
            {searchCapability.status === 'building' ? (
              <Spinner className="size-6" />
            ) : (
              <TriangleAlertIcon aria-hidden="true" className="size-7" />
            )}
            <p className="mt-4 max-w-xs text-sm leading-6">
              {searchCapability.status === 'building'
                ? '当前 generation 完成发布后，结果会自动刷新。'
                : '当前模式没有可安全返回的索引结果。'}
            </p>
          </div>
        ) : props.isLoading ? (
          <EntryListSkeleton isSearch={props.selection.kind === 'search' || props.selection.kind === 'saved-search'} />
        ) : props.entries.length === 0 ? (
          <EntryListEmpty
            searchQuery={
              props.selection.kind === 'search'
                ? props.selection.query
                : props.selection.kind === 'saved-search'
                  ? props.selection.savedSearch.name
                  : null
            }
            showAddFeed={props.showAddFeed}
          />
        ) : (
          <ol>
            {props.entries.map((item) => {
              const { entry, state } = item;
              const summary = summariesByEntryId.get(entry.id) ?? null;
              const source = props.feedsById.get(entry.feedId);
              const isSelected = entry.id === props.selectedEntryId;
              const isChecked = props.selectedEntryIds.has(entry.id);
              const isPending = props.pendingEntryIds.has(entry.id);
              return (
                <li
                  className={cn(
                    'entry-list-item flex items-start border-b transition-colors',
                    isSelected ? 'bg-accent' : 'hover:bg-secondary/70',
                  )}
                  data-entry-id={entry.id}
                  key={entry.id}
                >
                  {props.isSelectionMode ? (
                    <Checkbox
                      aria-label={`选择 ${entry.title}`}
                      checked={isChecked}
                      className="entry-list-item-selection-control ml-4 size-4 border-foreground/45 bg-background shadow-sm"
                      onCheckedChange={() => props.onToggleEntrySelection(entry.id)}
                    />
                  ) : null}
                  <button
                    aria-current={isSelected ? 'true' : undefined}
                    aria-label={`阅读条目 ${entry.title}`}
                    className="entry-list-item-content min-w-0 flex-1 text-left"
                    onClick={() => props.onSelectEntry(item)}
                    type="button"
                  >
                    <div className="truncate font-mono text-[10px] uppercase tracking-[0.08em] text-primary">
                      {source?.title ?? domainForNullable(entry.url) ?? '未知来源'}
                    </div>
                    <h2 className="mt-1.5 break-words text-pretty font-serif text-[17px] font-semibold leading-[1.22] tracking-[-0.015em]">
                      {entry.title}
                    </h2>
                    {summary === null ? null : (
                      <p className="mt-1.5 whitespace-normal break-words text-xs leading-5 text-muted-foreground">
                        {summary}
                      </p>
                    )}
                    {props.selection.kind !== 'search' && props.selection.kind !== 'saved-search' ? null : (
                      <SearchHitExplanation hit={props.searchHits.get(entry.id) ?? null} />
                    )}
                    <div className="mt-2.5 flex items-center gap-2 font-mono text-[10px] text-muted-foreground">
                      <span>{state.isRead ? '已读' : '未读'}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatCompactTimestamp(entry.publishedAtMs ?? entry.createdAtMs)}</span>
                      {entry.author === null ? null : (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="truncate">{entry.author}</span>
                        </>
                      )}
                    </div>
                  </button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        aria-busy={isPending || undefined}
                        aria-label={`条目 ${entry.title} 操作`}
                        className="entry-list-item-action mr-2"
                        disabled={isPending}
                        size="icon-sm"
                        variant="ghost"
                      >
                        <MoreHorizontalIcon />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuGroup>
                        {readingEntryCommandsForState(state).map((command) => (
                          <DropdownMenuItem key={command} onSelect={() => props.onCommandEntry(item, command)}>
                            {readingCommandLabel(command)}
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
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
      </ScrollArea>
      {props.isSelectionMode && props.selectedEntryIds.size > 0 ? (
        <SelectionActionBar
          allArchived={props.allSelectedArchived}
          allRead={props.allSelectedRead}
          allSaved={props.allSelectedSaved}
          allStarred={props.allSelectedStarred}
          count={props.selectedEntryIds.size}
          isBatchCommandPending={props.isBatchCommandPending}
          onBatchCommand={props.onBatchCommand}
          onExitSelection={props.onExitSelectionMode}
          tagAction={props.tagAction}
        />
      ) : null}
    </section>
  );
}

function SearchCapabilityAlert({
  capability,
  dirtyEntryCount,
  isRebuilding,
  onRebuild,
  retrieval,
}: {
  capability: AdvancedSearchStatus['lexical'];
  dirtyEntryCount: number;
  isRebuilding: boolean;
  onRebuild: () => void;
  retrieval: EntrySearchRetrieval;
}): ReactElement {
  const mode = searchModeLabel(retrieval);
  if (capability.status === 'building') {
    return (
      <Alert>
        <Spinner />
        <AlertTitle>{isRebuilding ? `正在重建${mode}索引` : `${mode}索引构建中`}</AlertTitle>
        <AlertDescription>
          {dirtyEntryCount === 0
            ? '正在校验并发布当前索引 generation，完成前不会返回旧索引结果。'
            : `还有 ${dirtyEntryCount} 篇文章等待进入当前索引 generation。`}
        </AlertDescription>
      </Alert>
    );
  }

  const error = capability.error;
  return (
    <Alert variant="destructive">
      <TriangleAlertIcon aria-hidden="true" />
      <AlertTitle>{capability.status === 'failed' ? `${mode}索引构建失败` : `${mode}搜索不可用`}</AlertTitle>
      <AlertDescription>
        <p>{error?.message ?? `${mode}搜索没有可用的本地索引。`}</p>
        {error === null ? null : <p className="mt-2 font-mono text-[10px]">request {error.requestId}</p>}
        {capability.status !== 'failed' ? null : (
          <Button
            className="mt-3"
            disabled={isRebuilding}
            onClick={onRebuild}
            size="sm"
            type="button"
            variant="outline"
          >
            {isRebuilding ? <Spinner aria-hidden="true" /> : <RefreshCwIcon aria-hidden="true" />}
            {isRebuilding ? '正在重建…' : '重建搜索索引'}
          </Button>
        )}
      </AlertDescription>
    </Alert>
  );
}

function SearchHitExplanation({ hit }: { hit: AdvancedSearchHit | null }): ReactElement | null {
  if (hit === null) return null;
  const lexical = hit.ranking.lexical;
  const semantic = hit.ranking.semantic;
  const excerpt = lexical?.excerpt ?? semantic?.bestChunk.excerpt ?? null;
  return (
    <div
      aria-label={`搜索解释 排名 ${hit.ranking.overallRank}`}
      className="mt-2.5 rounded-md border bg-muted/35 px-2.5 py-2"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge className="tabular-nums" variant="secondary">
          排名 {hit.ranking.overallRank}
        </Badge>
        {lexical === null ? null : (
          <Badge className="tabular-nums" variant="outline">
            词法 {lexical.matchedFields.map(searchFieldLabel).join('、')} · #{lexical.rank}
          </Badge>
        )}
        {semantic === null ? null : (
          <Badge className="tabular-nums" variant="outline">
            语义 {searchSimilarityFormatter.format(semantic.cosineSimilarity)} · #{semantic.rank}
          </Badge>
        )}
        {hit.filterTrace === null ? null : <Badge variant="outline">筛选条件已匹配</Badge>}
      </div>
      {excerpt === null ? null : <p className="mt-1.5 line-clamp-2 text-xs leading-5 text-foreground/80">{excerpt}</p>}
    </div>
  );
}

function EntryListEmpty({
  searchQuery,
  showAddFeed,
}: {
  searchQuery: string | null;
  showAddFeed: boolean;
}): ReactElement {
  return (
    <div className="flex min-h-full flex-col items-center justify-center px-8 py-12 text-center">
      <BookOpenIcon aria-hidden="true" className="size-8 text-muted-foreground" />
      <h2 className="mt-5 font-serif text-2xl font-semibold tracking-[-0.025em]">
        {searchQuery === null ? '还没有可阅读的条目' : '没有匹配的本地文章'}
      </h2>
      <p className="mt-2 max-w-xs break-words text-sm leading-6 text-muted-foreground">
        {searchQuery !== null
          ? `没有找到符合“${searchQuery}”的本地文章。`
          : showAddFeed
            ? '添加一份公开 Feed，真实内容会保存在本地数据库中。'
            : '这个范围当前没有保存的条目。'}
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

function EntryListSkeleton({ isSearch }: { isSearch: boolean }): ReactElement {
  return (
    <div aria-label={isSearch ? '正在搜索本地文章' : '正在读取条目'} className="space-y-0" role="status">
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
  commandFailure: ReadingCommandFailure | null;
  entry: ReadingEntry | null;
  feed: Feed | null;
  hasNextEntry: boolean;
  isCommandPending: boolean;
  onCommand: (command: ReadingEntryCommand['command']) => void;
  onOpenNext: () => void;
  onPositionFlushFailure: (notice: Notice) => void;
  onTagsChanged: () => void;
};

function ArticlePane(props: ArticlePaneProps): ReactElement {
  const [linkError, setLinkError] = useState<string | null>(null);
  const [positionNotice, setPositionNotice] = useState<Notice | null>(null);
  const [contentDetail, setContentDetail] = useState<EntryContentDetail | null>(null);
  const [contentNotice, setContentNotice] = useState<Notice | null>(null);
  const [isLoadingContent, setIsLoadingContent] = useState(false);
  const [isExtractingContent, setIsExtractingContent] = useState(false);
  const [revisionHistoryEntryId, setRevisionHistoryEntryId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestProgressRef = useRef<number | null>(null);
  const userScrolledRef = useRef(false);
  const applyingRestoreRef = useRef(false);
  const restoredScrollTopRef = useRef<number | null>(null);
  const restoredProgressRef = useRef<number | null>(null);
  const imageReapplyUsedRef = useRef(false);
  const contentRequestVersionRef = useRef(0);
  const article = props.entry?.entry ?? null;
  const content = useMemo(() => {
    if (article === null) return null;
    const effectiveContent = contentDetail?.effectiveContent;
    const effectiveText = effectiveContent?.contentText ?? '';
    const effectivePlainText =
      effectiveContent?.source === 'feed-summary' ||
      (effectiveContent?.source === 'feed-text' && article.summary !== null && effectiveText === article.summary)
        ? (summaryToPlainText(effectiveText) ?? '')
        : effectiveText;
    const fallbackText =
      article.contentText !== null && (article.summary === null || article.contentText !== article.summary)
        ? article.contentText
        : (summaryToPlainText(article.summary) ?? '');
    const effectiveHtml =
      effectiveContent === undefined || effectiveContent.source === 'none'
        ? null
        : (effectiveContent.contentHtml ?? textAsHtml(effectivePlainText));
    return sanitizeEntryContent({
      html: contentDetail === null ? (article.contentHtml ?? textAsHtml(fallbackText)) : (effectiveHtml ?? ''),
      baseUrl: contentDetail?.sourceUrl ?? article.url,
      imageMode: 'automatic',
    });
  }, [article, contentDetail]);
  const summary = useMemo(() => summaryToPlainText(article?.summary ?? null), [article?.summary]);
  const sanitizedHtml = useMemo(() => ({ __html: content?.html ?? '' }), [content?.html]);

  useEffect(() => {
    const requestVersion = ++contentRequestVersionRef.current;
    setContentDetail(null);
    setContentNotice(null);
    setIsExtractingContent(false);
    if (article === null) {
      setIsLoadingContent(false);
      return;
    }
    setIsLoadingContent(true);
    void getEntryContent(article.id)
      .then((detail) => {
        if (contentRequestVersionRef.current !== requestVersion) return;
        setContentDetail(detail);
      })
      .catch((error: unknown) => {
        if (contentRequestVersionRef.current !== requestVersion) return;
        setContentNotice(toErrorNotice(error, '读取正文状态失败'));
      })
      .finally(() => {
        if (contentRequestVersionRef.current === requestVersion) setIsLoadingContent(false);
      });
    return () => {
      contentRequestVersionRef.current += 1;
    };
  }, [article?.id]);

  const applyRestoredProgress = (progress: number): void => {
    const scroller = scrollRef.current;
    if (scroller === null) return;
    applyingRestoreRef.current = true;
    const maximum = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    const restoredScrollTop = maximum === 0 ? 0 : progress * maximum;
    restoredScrollTopRef.current = restoredScrollTop;
    scroller.scrollTop = restoredScrollTop;
    queueMicrotask(() => {
      applyingRestoreRef.current = false;
    });
  };

  const persistProgress = async (entryId: string, progress: number): Promise<void> => {
    try {
      await saveEntryReadingPosition(entryId, progress);
      if (latestProgressRef.current === progress) latestProgressRef.current = null;
      setPositionNotice(null);
    } catch (error) {
      setPositionNotice(toErrorNotice(error, '保存阅读位置失败'));
    }
  };

  useEffect(() => {
    if (article === null) return;
    let cancelled = false;
    userScrolledRef.current = false;
    applyingRestoreRef.current = false;
    restoredScrollTopRef.current = null;
    restoredProgressRef.current = null;
    imageReapplyUsedRef.current = false;
    latestProgressRef.current = null;
    setPositionNotice(null);
    void getEntryReadingPosition(article.id)
      .then((position) => {
        if (cancelled || position === null || position.entryId !== article.id || userScrolledRef.current) return;
        restoredProgressRef.current = position.progress;
        applyRestoredProgress(position.progress);
      })
      .catch((error: unknown) => {
        if (!cancelled) setPositionNotice(toErrorNotice(error, '读取阅读位置失败'));
      });

    return () => {
      cancelled = true;
      if (saveTimerRef.current !== null) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
      const progress = latestProgressRef.current;
      latestProgressRef.current = null;
      if (progress !== null) {
        void saveEntryReadingPosition(article.id, progress).catch((error: unknown) => {
          props.onPositionFlushFailure(toErrorNotice(error, '保存阅读位置失败'));
        });
      }
    };
  }, [article?.id]);

  const handleArticleScroll = (): void => {
    if (article === null) return;
    const scroller = scrollRef.current;
    if (scroller === null) return;
    const restoredScrollTop = restoredScrollTopRef.current;
    if (restoredScrollTop !== null && Math.abs(scroller.scrollTop - restoredScrollTop) < 0.5) {
      restoredScrollTopRef.current = null;
      return;
    }
    if (applyingRestoreRef.current) return;
    restoredScrollTopRef.current = null;
    userScrolledRef.current = true;
    const progress = readingProgress(scroller);
    latestProgressRef.current = progress;
    if (saveTimerRef.current !== null) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      void persistProgress(article.id, progress);
    }, 180);
  };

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

  const handleArticleImageLoad = (event: SyntheticEvent<HTMLElement>): void => {
    if (!(event.target instanceof HTMLImageElement)) return;
    const progress = restoredProgressRef.current;
    if (progress === null || userScrolledRef.current || imageReapplyUsedRef.current) return;
    imageReapplyUsedRef.current = true;
    applyRestoredProgress(progress);
  };

  const handleExtractContent = async (): Promise<void> => {
    if (article === null || isExtractingContent || isLoadingContent) return;
    const requestVersion = ++contentRequestVersionRef.current;
    setIsExtractingContent(true);
    setContentNotice(null);
    try {
      const result = await extractEntryContent(article.id);
      if (contentRequestVersionRef.current !== requestVersion) return;
      setContentDetail(result.detail);
      toast.success(result.status === 'created' ? '网页正文已保存' : '网页正文未变化');
      const progress = restoredProgressRef.current;
      if (progress !== null && !userScrolledRef.current) {
        queueMicrotask(() => applyRestoredProgress(progress));
      }
    } catch (error) {
      if (contentRequestVersionRef.current !== requestVersion) return;
      const extractionNotice = toErrorNotice(error, '提取网页正文失败');
      try {
        const latestDetail = await getEntryContent(article.id);
        if (contentRequestVersionRef.current !== requestVersion) return;
        setContentDetail(latestDetail);
        setContentNotice(extractionNotice);
      } catch (refreshError) {
        if (contentRequestVersionRef.current !== requestVersion) return;
        const refreshNotice = toErrorNotice(refreshError, '重新读取正文状态失败');
        setContentNotice({
          ...extractionNotice,
          description: `${extractionNotice.description}；命令失败状态可能已持久化，但重新读取失败：${refreshNotice.description}`,
        });
      }
    } finally {
      if (contentRequestVersionRef.current === requestVersion) setIsExtractingContent(false);
    }
  };

  const revisionHistoryOpen = article !== null && revisionHistoryEntryId === article.id;

  return (
    <section className="flex min-h-0 min-w-0 flex-col bg-background" data-testid="article-pane">
      {article === null || props.entry === null || content === null ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-10 text-center">
          <FileTextIcon aria-hidden="true" className="size-8 text-muted-foreground" />
          <h2 className="mt-5 font-serif text-2xl font-semibold tracking-[-0.025em]">选择一篇文章开始阅读</h2>
          <p className="mt-2 max-w-sm text-sm leading-6 text-muted-foreground">
            正文会在这个阅读区展开，不会离开本地应用。
          </p>
        </div>
      ) : (
        <>
          <ArticleTopbar
            entry={props.entry}
            feed={props.feed}
            hasNextEntry={props.hasNextEntry}
            isCommandPending={props.isCommandPending}
            onCommand={props.onCommand}
            onOpenNext={props.onOpenNext}
            onOpenExternalLink={(url) => {
              setLinkError(null);
              void openExternalLink(url).catch((error: unknown) => {
                setLinkError(error instanceof Error ? error.message : String(error));
              });
            }}
            revisionHistory={{
              onOpenRevisionHistory: () => setRevisionHistoryEntryId(article.id),
            }}
          />
          <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2.5">
            <Badge variant="outline">
              {isLoadingContent
                ? '正文状态读取中…'
                : contentNotice !== null && contentDetail === null
                  ? 'Feed 本地回退'
                  : contentSourceLabel(contentDetail)}
            </Badge>
            {contentDetail === null ? null : (
              <span className="text-xs text-muted-foreground">{contentExtractionLabel(contentDetail)}</span>
            )}
            <Button
              className="ml-auto"
              disabled={
                isLoadingContent ||
                isExtractingContent ||
                (contentDetail !== null && contentDetail.sourceUrl === null) ||
                (contentDetail === null && article.url === null)
              }
              onClick={() => void handleExtractContent()}
              size="sm"
              variant="outline"
            >
              {isExtractingContent ? <Spinner /> : <FileTextIcon />}
              {isExtractingContent
                ? '正在提取…'
                : contentDetail?.extractionState.status === 'failed'
                  ? '重试网页正文'
                  : contentDetail === null || contentDetail.extractionState.latestSnapshot === null
                    ? '提取网页正文'
                    : '重新提取网页正文'}
            </Button>
          </div>
          {contentNotice === null ? null : (
            <div className="border-b p-3">
              <NoticeAlert notice={contentNotice} />
            </div>
          )}
          {contentNotice !== null || contentDetail?.extractionState.status !== 'failed' ? null : (
            <div className="border-b p-3">
              <Alert variant="destructive">
                <TriangleAlertIcon />
                <AlertTitle>{contentDetail.extractionState.lastError.code}</AlertTitle>
                <AlertDescription>
                  <p>{contentDetail.extractionState.lastError.message}</p>
                  <p className="mt-2 font-mono text-[10px]">
                    最近尝试于 {formatTimestamp(contentDetail.extractionState.lastAttemptedAtMs)}
                  </p>
                </AlertDescription>
              </Alert>
            </div>
          )}
          {positionNotice === null ? null : (
            <div className="border-b p-3">
              <NoticeAlert notice={positionNotice} />
              {latestProgressRef.current === null ? null : (
                <Button
                  className="mt-2"
                  onClick={() => {
                    const progress = latestProgressRef.current;
                    if (progress !== null) void persistProgress(article.id, progress);
                  }}
                  size="sm"
                  variant="outline"
                >
                  <RefreshCwIcon data-icon="inline-start" />
                  重试保存阅读位置
                </Button>
              )}
            </div>
          )}
          <ScrollArea
            className="min-h-0 flex-1"
            viewportRef={scrollRef}
            viewportProps={{ 'data-testid': 'article-scroll', onScroll: handleArticleScroll }}
          >
            <article
              className="reader-content-card mx-auto max-w-[640px]"
              onClick={handleArticleClick}
              onErrorCapture={handleArticleImageError}
              onLoadCapture={handleArticleImageLoad}
            >
              <div className="font-mono text-[10px] uppercase tracking-[0.14em] text-primary">
                {props.feed?.title ?? domainForNullable(article.url) ?? '订阅文章'}
              </div>
              <div className="mt-3">
                <h1 className="text-balance font-serif text-[42px] font-semibold leading-[1.1] tracking-[-0.02em]">
                  {article.title}
                </h1>
              </div>
              <div className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {article.author === null ? null : <span>{article.author}</span>}
                <span>{formatTimestamp(article.publishedAtMs ?? article.createdAtMs)}</span>
                {article.url === null ? null : (
                  <a className="inline-flex items-center gap-1 text-primary hover:underline" href={article.url}>
                    原文 <ExternalLinkIcon className="size-3" />
                  </a>
                )}
              </div>
              <div className="mt-6">
                <EntryTagPicker entryId={article.id} onConfirmed={props.onTagsChanged} />
              </div>
              <div className="mt-3">
                <EntryRuleDecision entryId={article.id} />
              </div>
              {props.commandFailure === null ? null : (
                <div className="mt-6">
                  <NoticeAlert notice={props.commandFailure} />
                  <Button
                    className="mt-2"
                    disabled={props.isCommandPending}
                    onClick={() => props.onCommand(props.commandFailure?.command ?? 'mark-read')}
                    size="sm"
                    variant="outline"
                  >
                    <RefreshCwIcon data-icon="inline-start" />
                    重试{readingCommandLabel(props.commandFailure.command)}
                  </Button>
                </div>
              )}
              {summary === null ? null : (
                <p className="mt-8 border-l-2 border-primary pl-5 font-serif text-xl leading-8 text-muted-foreground">
                  {summary}
                </p>
              )}
              {linkError === null ? null : (
                <Alert className="mt-6" variant="destructive">
                  <TriangleAlertIcon />
                  <AlertTitle>无法打开外部链接</AlertTitle>
                  <AlertDescription>{linkError}</AlertDescription>
                </Alert>
              )}
              {content.html.length === 0 ? (
                <div className="mt-10 rounded-md border border-dashed p-6 text-sm text-muted-foreground">
                  当前条目没有可显示的正文。
                </div>
              ) : (
                <div className="entry-article mt-10" dangerouslySetInnerHTML={sanitizedHtml} />
              )}
            </article>
          </ScrollArea>
        </>
      )}
      <RevisionHistoryDialog
        entryId={article?.id ?? null}
        onOpenChange={(open) => setRevisionHistoryEntryId(open && article !== null ? article.id : null)}
        open={revisionHistoryOpen}
      />
    </section>
  );
}

function contentSourceLabel(detail: EntryContentDetail | null): string {
  if (detail === null) return 'Feed 正文';
  switch (detail.effectiveContent.source) {
    case 'web-snapshot':
      return '网页正文';
    case 'feed-html':
      return 'Feed HTML';
    case 'feed-text':
      return 'Feed 文本';
    case 'feed-summary':
      return 'Feed 摘要';
    case 'none':
      return '无正文';
  }
}

function contentExtractionLabel(detail: EntryContentDetail): string {
  const state = detail.extractionState;
  if (state.status === 'not-requested') return `尚未提取 · ${state.currentExtractorVersion}`;
  if (state.status === 'failed') return `最近提取失败 · ${state.lastExtractorVersion}`;
  return `提取于 ${formatTimestamp(state.lastAttemptedAtMs)} · ${state.lastExtractorVersion}`;
}

function readingCommandLabel(command: ReadingEntryCommand['command']): string {
  switch (command) {
    case 'mark-read':
      return '标记已读';
    case 'mark-unread':
      return '标记未读';
    case 'star':
      return '收藏';
    case 'unstar':
      return '取消收藏';
    case 'save-for-later':
      return '稍后读';
    case 'remove-from-later':
      return '移出稍后读';
    case 'archive':
      return '归档';
    case 'unarchive':
      return '取消归档';
  }
}

function readingEntryCommandsForState(state: ReadingEntry['state']): ReadingEntryCommand['command'][] {
  if (state.isArchived) return [state.isStarred ? 'unstar' : 'star', 'unarchive'];
  return [
    state.isRead ? 'mark-unread' : 'mark-read',
    state.isStarred ? 'unstar' : 'star',
    state.isSavedForLater ? 'remove-from-later' : 'save-for-later',
    state.isArchived ? 'unarchive' : 'archive',
  ];
}

function SourceListPane({
  feeds,
  isExportingOpml,
  isExportingReadingData,
  isSelectingOpml,
  isSelectingReadingData,
  mode,
  notice,
  onAddFeed,
  onExportOpml,
  onExportReadingData,
  onSelectFeed,
  onSelectOpml,
  onSelectReadingData,
  selectedFeedId,
  title,
}: {
  feeds: Feed[];
  isExportingOpml: boolean;
  isExportingReadingData: boolean;
  isSelectingOpml: boolean;
  isSelectingReadingData: boolean;
  mode: 'all-sources' | 'needs-attention';
  notice: Notice | null;
  onAddFeed?: () => void;
  onExportOpml: () => void;
  onExportReadingData: () => void;
  onSelectFeed: (feedId: string) => void;
  onSelectOpml: () => void;
  onSelectReadingData: () => void;
  selectedFeedId: string | null;
  title: string;
}): ReactElement {
  return (
    <section className="flex min-h-0 min-w-0 flex-col border-r bg-background" data-testid="sources-pane">
      <SourcesHeader
        isExportingOpml={isExportingOpml}
        isExportingReadingData={isExportingReadingData}
        isSelectingOpml={isSelectingOpml}
        isSelectingReadingData={isSelectingReadingData}
        onAddFeed={onAddFeed}
        onExportOpml={onExportOpml}
        onExportReadingData={onExportReadingData}
        onSelectOpml={onSelectOpml}
        onSelectReadingData={onSelectReadingData}
        title={title}
      />
      {notice === null ? null : (
        <div className="border-b p-3">
          <NoticeAlert notice={notice} />
        </div>
      )}
      <ScrollArea className="min-h-0 flex-1">
        {feeds.length === 0 ? (
          <div className="flex min-h-full flex-col items-center justify-center px-8 text-center">
            {mode === 'needs-attention' ? (
              <CircleCheckIcon aria-hidden="true" className="size-8 text-signal" />
            ) : (
              <RssIcon aria-hidden="true" className="size-8 text-muted-foreground" />
            )}
            <h2 className="mt-5 font-serif text-2xl font-semibold">
              {mode === 'needs-attention' ? '当前没有需要处理的来源' : '还没有订阅来源'}
            </h2>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              {mode === 'needs-attention'
                ? '所有来源最近一次检查都没有记录错误。'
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
                  'source-list-item flex w-full items-start gap-3 border-b text-left transition-colors',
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
      </ScrollArea>
    </section>
  );
}

function SourceDetailPane({
  feed,
  isRefreshing,
  notice,
  onBackfillConfirmed,
  onMove,
  onRead,
  onRefresh,
}: {
  feed: Feed | null;
  isRefreshing: boolean;
  notice: Notice | null;
  onBackfillConfirmed: (result: { affectedEntryCount: number; affectedAssignmentCount: number }) => void;
  onMove: (feed: Feed) => void;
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
    <ScrollArea className="min-h-0 min-w-0" data-testid="source-detail-pane">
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
          <Button onClick={() => onMove(feed)} variant="outline">
            <MoveIcon data-icon="inline-start" />
            移动来源
          </Button>
        </div>
        {notice === null ? null : (
          <div className="mt-6 max-w-xl">
            <NoticeAlert notice={notice} />
          </div>
        )}

        <Separator className="my-8" />
        <div className="max-w-2xl text-sm">
          <FeedDefaultTagPanel feedId={feed.id} onBackfillConfirmed={onBackfillConfirmed} />
        </div>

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
    </ScrollArea>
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
            // Native overflow retained: <fieldset>/<legend> semantics preclude wrapping in ScrollArea;
            // small max-h dialog list without scroll persistence.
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

function FolderMutationDialogContent({
  blockingCounts,
  folders,
  isSubmitting,
  name,
  notice,
  onCancel,
  onNameChange,
  onParentChange,
  onSubmit,
  parentId,
  state,
}: {
  blockingCounts: { directFeeds: number; directChildren: number } | null;
  folders: Folder[];
  isSubmitting: boolean;
  name: string;
  notice: Notice | null;
  onCancel: () => void;
  onNameChange: (value: string) => void;
  onParentChange: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  parentId: string;
  state: FolderDialogState;
}): ReactElement {
  const title =
    state.kind === 'create'
      ? '新建文件夹'
      : state.kind === 'rename'
        ? `重命名文件夹 ${state.folder.name}`
        : state.kind === 'move'
          ? `移动文件夹 ${state.folder.name}`
          : state.kind === 'delete'
            ? `删除文件夹 ${state.folder.name}`
            : `移动来源 ${state.feed.title}`;
  const submitLabel =
    state.kind === 'create'
      ? '创建文件夹'
      : state.kind === 'rename'
        ? '保存名称'
        : state.kind === 'move'
          ? '移动文件夹'
          : state.kind === 'delete'
            ? '删除文件夹'
            : '移动来源';
  const needsName = state.kind === 'create' || state.kind === 'rename';
  const needsParent = state.kind === 'move' || state.kind === 'move-feed';
  const targetFolders = folderMoveTargets(folders, state);

  return (
    <DialogContent className="sm:max-w-md" showCloseButton={!isSubmitting}>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          {state.kind === 'create'
            ? state.parentName === null
              ? '在根级创建一个新的来源文件夹。'
              : `在“${state.parentName}”下创建子文件夹。`
            : state.kind === 'rename'
              ? '文件夹及其后代会保留原有来源归属。'
              : state.kind === 'move'
                ? '选择新的父级；循环或同级重名会被服务端明确拒绝。'
                : state.kind === 'delete'
                  ? '只允许删除没有直接来源且没有直接子文件夹的空文件夹。'
                  : '将这个来源移动到指定文件夹，或移回根级。'}
        </DialogDescription>
      </DialogHeader>
      <form onSubmit={onSubmit}>
        <FieldGroup>
          {needsName ? (
            <Field>
              <FieldLabel htmlFor="folder-name">文件夹名称</FieldLabel>
              <Input
                autoFocus
                disabled={isSubmitting}
                id="folder-name"
                onChange={(event) => onNameChange(event.target.value)}
                required
                value={name}
              />
            </Field>
          ) : null}
          {needsParent ? (
            <Field>
              <FieldLabel htmlFor="folder-parent">目标文件夹</FieldLabel>
              <Select disabled={isSubmitting} onValueChange={onParentChange} value={parentId}>
                <SelectTrigger aria-label="目标文件夹" className="w-full" id="folder-parent">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value={ROOT_FOLDER_VALUE}>根级</SelectItem>
                    {targetFolders.map((folder) => (
                      <SelectItem key={folder.id} value={folder.id}>
                        {folderPathLabel(folder.id, folders)}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </Field>
          ) : null}
          {state.kind === 'delete' ? (
            <Alert variant="destructive">
              <TriangleAlertIcon />
              <AlertTitle>安全删除</AlertTitle>
              <AlertDescription>不会级联删除来源或子文件夹，也不会静默搬移内容。</AlertDescription>
            </Alert>
          ) : null}
          {blockingCounts === null ? null : (
            <p className="text-sm text-destructive">
              直接来源 {blockingCounts.directFeeds} 个，直接子文件夹 {blockingCounts.directChildren} 个
            </p>
          )}
          {notice === null ? null : <NoticeAlert notice={notice} />}
        </FieldGroup>
        <DialogFooter className="mt-5">
          <Button disabled={isSubmitting} onClick={onCancel} type="button" variant="outline">
            取消
          </Button>
          <Button
            disabled={isSubmitting || (needsName && name.trim().length === 0)}
            type="submit"
            variant={state.kind === 'delete' ? 'destructive' : 'default'}
          >
            {isSubmitting ? <Spinner data-icon="inline-start" /> : null}
            {isSubmitting ? '正在提交' : submitLabel}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

function ScopeCommandDialogContent({
  onCancel,
  onConfirm,
  state,
}: {
  onCancel: () => void;
  onConfirm: () => void;
  state: ScopeCommandDialogState;
}): ReactElement {
  return (
    <DialogContent
      className="sm:max-w-md"
      onEscapeKeyDown={(event) => {
        if (state.isCommitting) event.preventDefault();
      }}
      onPointerDownOutside={(event) => {
        if (state.isCommitting) event.preventDefault();
      }}
      showCloseButton={!state.isCommitting}
    >
      <DialogHeader>
        <DialogTitle>确认全部标记已读</DialogTitle>
        <DialogDescription>
          {state.scope.kind === 'folder'
            ? '该操作使用当前文件夹及全部后代来源的同一递归范围。'
            : state.scope.kind === 'feed'
              ? '该操作只影响当前来源中的未读文章。'
              : '该操作只影响当前阅读范围中的未读文章。'}
        </DialogDescription>
      </DialogHeader>
      {state.candidateCount === null && state.notice === null ? (
        <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
          <Spinner /> 正在预检未读文章数量
        </div>
      ) : state.candidateCount === null ? null : state.candidateCount === 0 ? (
        <p className="py-4 text-sm text-muted-foreground">当前范围内没有未读文章,无需标记。</p>
      ) : (
        <p className="py-4 text-sm">将标记 {state.candidateCount} 篇未读文章</p>
      )}
      {state.notice === null ? null : <NoticeAlert notice={state.notice} />}
      <DialogFooter>
        <Button disabled={state.isCommitting} onClick={onCancel} type="button" variant="outline">
          {state.candidateCount === 0 ? '关闭' : '取消'}
        </Button>
        {state.candidateCount === 0 ? null : (
          <Button disabled={state.candidateCount === null || state.isCommitting} onClick={onConfirm} type="button">
            {state.isCommitting ? <Spinner data-icon="inline-start" /> : null}
            {state.candidateCount === null ? '等待预检' : `确认标记 ${state.candidateCount} 篇`}
          </Button>
        )}
      </DialogFooter>
    </DialogContent>
  );
}

function ReadingDataImportDialogContent({
  notice,
  onCancel,
  onConfirm,
  onDone,
  state,
}: {
  notice: Notice | null;
  onCancel: () => void;
  onConfirm: () => void;
  onDone: () => void;
  state: ReadingDataDialogState;
}): ReactElement {
  if (state.stage === 'restoring') {
    return (
      <DialogContent
        className="sm:max-w-md"
        onEscapeKeyDown={(event) => event.preventDefault()}
        onPointerDownOutside={(event) => event.preventDefault()}
        showCloseButton={false}
      >
        <DialogHeader>
          <DialogTitle>正在恢复阅读数据</DialogTitle>
          <DialogDescription>{state.session.fileName}</DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-3 py-6 text-sm">
          <Spinner />
          <span>正在当前数据库中重新匹配，并以单一事务恢复状态与位置。</span>
        </div>
      </DialogContent>
    );
  }

  if (state.stage === 'result') {
    return (
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>阅读数据恢复结果</DialogTitle>
          <DialogDescription>{state.fileName}</DialogDescription>
        </DialogHeader>
        <ReadingDataSummaryBadges preview={state.result} />
        <ReadingDataPreviewDetails preview={state.result} />
        <DialogFooter>
          <Button onClick={onDone} type="button">
            完成
          </Button>
        </DialogFooter>
      </DialogContent>
    );
  }

  return (
    <DialogContent className="sm:max-w-xl">
      <DialogHeader>
        <DialogTitle>恢复阅读数据预览</DialogTitle>
        <DialogDescription>{state.session.fileName}</DialogDescription>
      </DialogHeader>
      <ReadingDataSummaryBadges preview={state.session.preview} />
      <p className="text-xs leading-5 text-muted-foreground">
        确认时会基于当前数据库重新匹配；只覆盖备份中成功匹配的状态与位置，不会订阅来源或访问网络。
      </p>
      <ReadingDataPreviewDetails preview={state.session.preview} />
      {notice === null ? null : <NoticeAlert notice={notice} />}
      <DialogFooter>
        <Button onClick={onCancel} type="button" variant="outline">
          取消恢复
        </Button>
        <Button onClick={onConfirm} type="button">
          确认恢复
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

function ReadingDataSummaryBadges({ preview }: { preview: ReadingDataPreview }): ReactElement {
  return (
    <div className="flex flex-wrap gap-2">
      <Badge variant="outline">匹配 {preview.summary.matchedCount}</Badge>
      <Badge variant={preview.summary.changedCount > 0 ? 'secondary' : 'outline'}>
        将改变 {preview.summary.changedCount}
      </Badge>
      <Badge variant="outline">不变 {preview.summary.unchangedCount}</Badge>
      <Badge variant={preview.summary.unmatchedCount > 0 ? 'destructive' : 'outline'}>
        无法匹配 {preview.summary.unmatchedCount}
      </Badge>
    </div>
  );
}

function ReadingDataPreviewDetails({ preview }: { preview: ReadingDataPreview }): ReactElement {
  const entryDetails = preview.entries.filter((item) => item.status !== 'unchanged');
  const scopeDetails = preview.scopePositions.filter((item) => item.status !== 'unchanged');
  if (entryDetails.length === 0 && scopeDetails.length === 0) {
    return (
      <Alert>
        <CircleCheckIcon />
        <AlertTitle>无需改变</AlertTitle>
        <AlertDescription>匹配项与当前数据库事实一致。</AlertDescription>
      </Alert>
    );
  }
  return (
    // Native overflow retained: small max-h dialog preview list without scroll persistence.
    <div aria-label="阅读数据预检明细" className="flex max-h-64 flex-col gap-2 overflow-y-auto">
      {entryDetails.map((item) => (
        <div
          className="rounded-md border px-3 py-2 text-xs"
          key={`entry:${item.identity.feedUrl}:${item.identity.sourceKey}`}
        >
          <div className="flex items-center gap-2">
            <Badge variant={item.status === 'unmatched' ? 'destructive' : 'secondary'}>
              {item.status === 'unmatched' ? '无法匹配文章' : '将改变文章'}
            </Badge>
            <span className="font-mono">{item.identity.sourceKey}</span>
          </div>
          <p className="mt-1 truncate font-mono text-[10px] text-muted-foreground">{item.identity.feedUrl}</p>
        </div>
      ))}
      {scopeDetails.map((item) => (
        <div className="rounded-md border px-3 py-2 text-xs" key={`scope:${readingDataScopeLabel(item.scope)}`}>
          <div className="flex items-center gap-2">
            <Badge variant={item.status.startsWith('unmatched') ? 'destructive' : 'secondary'}>
              {item.status === 'unmatched-scope'
                ? '无法匹配范围'
                : item.status === 'unmatched-anchor'
                  ? '无法匹配锚点'
                  : '将改变范围'}
            </Badge>
            <span>{readingDataScopeLabel(item.scope)}</span>
          </div>
          {item.anchorIdentity === null ? null : (
            <p className="mt-1 font-mono text-[10px] text-muted-foreground">锚点 {item.anchorIdentity.sourceKey}</p>
          )}
        </div>
      ))}
    </div>
  );
}

function readingDataScopeLabel(scope: ReadingDataPreview['scopePositions'][number]['scope']): string {
  if (scope.kind === 'feed') return `来源 ${scope.feedUrl}`;
  if (scope.kind === 'folder') return `文件夹 ${formatFolderPath(scope.folderPath)}`;
  const labels = {
    inbox: '收件箱',
    unread: '未读',
    favorite: '收藏',
    later: '稍后读',
    archive: '归档',
  } as const;
  return labels[scope.kind];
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
          // Native overflow retained: small max-h dialog failed-items list without scroll persistence.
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
      {preview.folderPaths.length === 0 ? null : (
        // Native overflow retained: small max-h dialog folder-path list without scroll persistence.
        <div aria-label="文件夹层级" className="flex max-h-28 flex-col gap-1 overflow-y-auto rounded-md border p-2">
          <p className="px-1 font-mono text-[10px] uppercase tracking-[0.12em] text-muted-foreground">文件夹层级</p>
          {preview.folderPaths.map((folderPath) => (
            <div className="flex items-center gap-2 px-1 text-xs" key={JSON.stringify(folderPath)}>
              <FolderIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
              <span>{formatFolderPath(folderPath)}</span>
            </div>
          ))}
        </div>
      )}
      {/* Native overflow retained: small max-h dialog preview items list without scroll persistence. */}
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
  if (
    error instanceof ContentActionError ||
    error instanceof FeedActionError ||
    error instanceof FolderActionError ||
    error instanceof OpmlActionError ||
    error instanceof ReadingActionError ||
    error instanceof ReadingDataActionError
  ) {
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

function refreshResultTitle(result: RefreshFeedResponse['data']): string {
  if (result.insertedEntryCount > 0 && result.revisedEntryCount > 0) {
    return `新增 ${result.insertedEntryCount} 篇条目，修订 ${result.revisedEntryCount} 篇条目`;
  }
  if (result.insertedEntryCount > 0) {
    return `新增 ${result.insertedEntryCount} 篇条目`;
  }
  if (result.revisedEntryCount > 0) {
    return `修订 ${result.revisedEntryCount} 篇条目`;
  }
  return result.status === 'not-modified' ? '服务器确认没有更新' : '完成检查，没有内容变化';
}

function appendRuleEvaluationStatus(description: string, result: RefreshFeedResponse['data']): string {
  if (result.ruleEvaluationStatus === 'pending') return `${description}；规则等待当前索引发布后评估`;
  if (result.ruleEvaluationStatus === 'failed-to-enqueue') return `${description}；规则评估未入队`;
  return description;
}

function ruleEvaluationPartialNotice(result: RefreshFeedResponse['data']): Notice | null {
  if (result.ruleEvaluationStatus !== 'failed-to-enqueue') return null;
  return {
    kind: 'error',
    title: '内容已保存，但规则评估未入队',
    description: '文章内容已经提交；规则决策尚未产生，请在规则管理中预览、应用或查看失败历史。',
  };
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
