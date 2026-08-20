import {
  DEFAULT_FEED_REFRESH_INTERVAL_MS,
  type AdvancedSearchHit,
  type AdvancedSearchResponse,
  type AdvancedSearchStatus,
  type BusinessEvent,
  type CanonicalEntryQueryV1,
  type DuplicateGroupPage,
  type DuplicateGroupStatus,
  type Entry,
  type EntryContentDetail,
  type EntrySearchRetrieval,
  type Feed,
  type Folder,
  type ReadingCounts,
  type ReadingEntry,
  type ReadingEntryCommand,
  type ReadingScope,
  type RuleDecisionStatus,
  type SavedSearch,
  type Tag,
} from '@agent-collab/contracts';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps, ReactElement } from 'react';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const feedActions = vi.hoisted(() => ({
  createFeed: vi.fn(),
  discoverFeed: vi.fn(),
  getLocalServiceStatus: vi.fn(),
  listAllEntries: vi.fn(),
  listEntries: vi.fn(),
  listFeeds: vi.fn(),
  refreshFeed: vi.fn(),
}));
const shellActions = vi.hoisted(() => ({ openExternalLink: vi.fn() }));
const businessEventActions = vi.hoisted(() => ({ subscribeBusinessEvents: vi.fn() }));
const readingActions = vi.hoisted(() => ({
  commandReadingBatch: vi.fn(),
  commandReadingEntry: vi.fn(),
  commandReadingScope: vi.fn(),
  getReadingCounts: vi.fn(),
  getEntryReadingPosition: vi.fn(),
  getReadingAnchorWindow: vi.fn(),
  getReadingScopePosition: vi.fn(),
  getReadingScopeUnreadCount: vi.fn(),
  getSearchStatus: vi.fn(),
  listReadingEntries: vi.fn(),
  previewReadingScopeCommand: vi.fn(),
  queryEntries: vi.fn(),
  rebuildSearchIndex: vi.fn(),
  saveEntryReadingPosition: vi.fn(),
  saveReadingScopePosition: vi.fn(),
  searchEntries: vi.fn(),
}));
const folderActions = vi.hoisted(() => ({
  createFolder: vi.fn(),
  deleteFolder: vi.fn(),
  listFolders: vi.fn(),
  moveFeedToFolder: vi.fn(),
  moveFolder: vi.fn(),
  renameFolder: vi.fn(),
}));
const opmlActions = vi.hoisted(() => ({
  cancelOpmlImport: vi.fn(),
  confirmOpmlImport: vi.fn(),
  exportOpmlToFile: vi.fn(),
  listFolders: vi.fn(),
  selectOpmlImportFile: vi.fn(),
}));
const readingDataActions = vi.hoisted(() => ({
  cancelReadingDataImport: vi.fn(),
  confirmReadingDataImport: vi.fn(),
  exportReadingDataToFile: vi.fn(),
  selectReadingDataImportFile: vi.fn(),
}));
const revisionActions = vi.hoisted(() => ({
  getEntryRevision: vi.fn(),
  listEntryRevisions: vi.fn(),
}));
const contentActions = vi.hoisted(() => ({
  extractEntryContent: vi.fn(),
  getEntryContent: vi.fn(),
}));
const duplicateGroupActions = vi.hoisted(() => ({
  getDuplicateGroupStatus: vi.fn(),
  listDuplicateGroups: vi.fn(),
  rebuildDuplicateGroups: vi.fn(),
}));
const tagActions = vi.hoisted(() => ({
  commandEntryTags: vi.fn(),
  commandEntryTagsBatch: vi.fn(),
  commandFeedDefaultTags: vi.fn(),
  confirmFeedDefaultTagBackfill: vi.fn(),
  createTag: vi.fn(),
  deleteTag: vi.fn(),
  listEntryTags: vi.fn(),
  listFeedDefaultTags: vi.fn(),
  listTags: vi.fn(),
  previewFeedDefaultTagBackfill: vi.fn(),
  renameTag: vi.fn(),
}));
const savedSearchActions = vi.hoisted(() => ({
  createSavedSearch: vi.fn(),
  deleteSavedSearch: vi.fn(),
  executeSavedSearch: vi.fn(),
  listSavedSearches: vi.fn(),
  updateSavedSearch: vi.fn(),
}));
const ruleActions = vi.hoisted(() => ({
  applyRuleEvaluation: vi.fn(),
  createRule: vi.fn(),
  deleteRule: vi.fn(),
  getEntryRuleDecision: vi.fn(),
  getRuleEvaluationRun: vi.fn(),
  listRuleEvaluationRuns: vi.fn(),
  listRules: vi.fn(),
  previewRuleEvaluation: vi.fn(),
  reorderRules: vi.fn(),
  updateRule: vi.fn(),
}));
const toastActions = vi.hoisted(() => ({ info: vi.fn(), success: vi.fn() }));

vi.mock('@/actions/feed', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/actions/feed')>();
  return { ...original, ...feedActions };
});
vi.mock('@/actions/shell', () => shellActions);
vi.mock('@/actions/business-events', () => businessEventActions);
vi.mock('@/actions/reading', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/actions/reading')>();
  return { ...original, ...readingActions };
});
vi.mock('@/actions/folder', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/actions/folder')>();
  return { ...original, ...folderActions };
});
vi.mock('@/actions/opml', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/actions/opml')>();
  return { ...original, ...opmlActions };
});
vi.mock('@/actions/reading-data', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/actions/reading-data')>();
  return { ...original, ...readingDataActions };
});
vi.mock('@/actions/revision', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/actions/revision')>();
  return { ...original, ...revisionActions };
});
vi.mock('@/actions/content', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/actions/content')>();
  return { ...original, ...contentActions };
});
vi.mock('@/actions/duplicate-group', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/actions/duplicate-group')>();
  return { ...original, ...duplicateGroupActions };
});
vi.mock('@/actions/tag', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/actions/tag')>();
  return { ...original, ...tagActions };
});
vi.mock('@/actions/saved-search', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/actions/saved-search')>();
  return { ...original, ...savedSearchActions };
});
vi.mock('@/actions/rule', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/actions/rule')>();
  return { ...original, ...ruleActions };
});
vi.mock('sonner', () => ({ toast: toastActions }));

import { ContentActionError } from '@/actions/content';
import { FeedActionError } from '@/actions/feed';
import { FolderActionError } from '@/actions/folder';
import { OpmlActionError } from '@/actions/opml';
import { ReadingActionError } from '@/actions/reading';
import { ReadingDataActionError } from '@/actions/reading-data';
import FeedWorkspaceView, { readingProgress } from '@/components/feed-workspace';
import { TooltipProvider } from '@/components/ui/tooltip';

const defaultOpenSettings = vi.fn();

function FeedWorkspace(
  props: Omit<ComponentProps<typeof FeedWorkspaceView>, 'onOpenSettings'> & {
    onOpenSettings?: () => void;
  },
): ReactElement {
  return (
    <TooltipProvider>
      <FeedWorkspaceView {...props} onOpenSettings={props.onOpenSettings ?? defaultOpenSettings} />
    </TooltipProvider>
  );
}

const FEED: Feed = {
  id: 'feed-1',
  url: 'https://example.com/feed.xml',
  siteUrl: 'https://example.com/',
  title: 'Example Feed',
  description: 'Example description',
  format: 'rss',
  folderId: null,
  lastCheckedAtMs: 1_752_566_400_000,
  lastSuccessfulAtMs: 1_752_566_400_000,
  lastHttpStatus: 200,
  consecutiveFailureCount: 0,
  lastError: null,
  entryCount: 1,
  createdAtMs: 1_752_566_400_000,
};

const ERROR_FEED: Feed = {
  ...FEED,
  id: 'feed-2',
  url: 'https://broken.example/feed.xml',
  siteUrl: 'https://broken.example/',
  title: 'Broken Feed',
  description: 'A source that needs attention',
  lastHttpStatus: 503,
  consecutiveFailureCount: 2,
  lastError: {
    code: 'FEED_HTTP_ERROR',
    message: 'Upstream returned 503',
    atMs: FEED.lastCheckedAtMs,
  },
};

const ROOT_FOLDER: Folder = { id: 'folder-tech', parentId: null, name: 'Tech', createdAtMs: 1 };
const CHILD_FOLDER: Folder = { id: 'folder-news', parentId: ROOT_FOLDER.id, name: 'News', createdAtMs: 2 };
const ROOT_FEED: Feed = { ...FEED, id: 'feed-root', title: 'Root Feed', folderId: null };
const TECH_FEED: Feed = { ...FEED, id: 'feed-tech', title: 'Tech Feed', folderId: ROOT_FOLDER.id };
const NEWS_FEED: Feed = { ...FEED, id: 'feed-news', title: 'News Feed', folderId: CHILD_FOLDER.id };

const OPML_PREVIEW = {
  summary: {
    folderCount: 2,
    subscriptionCount: 3,
    candidateCount: 1,
    duplicateCount: 1,
    invalidCount: 1,
  },
  folderPaths: [['Tech'], ['Tech', 'News']],
  items: [
    {
      index: 0,
      title: 'New Feed',
      xmlUrl: 'https://example.com/new.xml',
      siteUrl: null,
      folderPath: ['Tech'],
      status: 'candidate' as const,
      existingFeedId: null,
      error: null,
    },
    {
      index: 1,
      title: 'Existing Feed',
      xmlUrl: FEED.url,
      siteUrl: FEED.siteUrl,
      folderPath: [],
      status: 'duplicate' as const,
      existingFeedId: FEED.id,
      error: null,
    },
    {
      index: 2,
      title: 'Invalid Feed',
      xmlUrl: 'file:///private/feed.xml',
      siteUrl: null,
      folderPath: ['Tech', 'News'],
      status: 'invalid' as const,
      existingFeedId: null,
      error: { code: 'INVALID_FEED_URL', message: 'Only HTTP(S) URLs are supported' },
    },
  ],
};

const ENTRY: Entry = {
  id: 'entry-1',
  feedId: FEED.id,
  sourceKey: 'entry-1',
  url: 'https://example.com/posts/1',
  title: 'A real article',
  author: 'Reader Author',
  summary: 'A real summary from the feed.',
  contentHtml:
    '<p>Article body with <a href="/original">an external link</a>.</p><img src="https://cdn.example.com/photo.png" alt="Article photo">',
  contentText: null,
  publishedAtMs: 1_752_560_000_000,
  updatedAtMs: null,
  createdAtMs: 1_752_566_400_000,
};

const SECOND_ENTRY: Entry = {
  ...ENTRY,
  id: 'entry-2',
  sourceKey: 'entry-2',
  title: 'A second real article',
  publishedAtMs: 1_752_559_999_000,
};

const DUPLICATE_FEED: Feed = {
  ...FEED,
  id: 'feed-duplicate',
  url: 'https://duplicate.example/feed.xml',
  siteUrl: 'https://duplicate.example/',
  title: 'Duplicate Feed',
};

const DUPLICATE_ENTRY: Entry = {
  ...SECOND_ENTRY,
  feedId: DUPLICATE_FEED.id,
  url: 'https://duplicate.example/posts/2',
  title: 'A duplicate source article',
};

const TAG: Tag = {
  id: 'tag-focus',
  name: '重点',
  version: 1,
  createdAtMs: 1,
  updatedAtMs: 1,
};

const SAVED_QUERY: CanonicalEntryQueryV1 = {
  queryVersion: 1,
  text: { value: 'article', retrieval: 'hybrid' },
  filter: { type: 'tags-all', tagIds: [TAG.id] },
  sort: { kind: 'relevance' },
  limit: 50,
};

const SAVED_SEARCH: SavedSearch = {
  id: 'saved-focus',
  name: '重点订阅',
  version: 1,
  query: SAVED_QUERY,
  createdAtMs: 1,
  updatedAtMs: 1,
};

function feedContentDetail(entry: Entry): EntryContentDetail {
  return {
    entryId: entry.id,
    baseRevisionId: `${entry.id}:revision`,
    currentExtractorVersion: 'readability-v1',
    sourceUrl: entry.url,
    extractionState: {
      status: 'not-requested',
      baseRevisionId: `${entry.id}:revision`,
      currentExtractorVersion: 'readability-v1',
      latestSnapshot: null,
    },
    effectiveContent:
      entry.contentHtml !== null
        ? {
            source: 'feed-html',
            contentHtml: entry.contentHtml,
            contentText: entry.contentText,
            snapshotId: null,
          }
        : entry.contentText !== null
          ? { source: 'feed-text', contentHtml: null, contentText: entry.contentText, snapshotId: null }
          : entry.summary !== null
            ? { source: 'feed-summary', contentHtml: null, contentText: entry.summary, snapshotId: null }
            : { source: 'none', contentHtml: null, contentText: null, snapshotId: null },
  };
}

function webContentDetail(entry: Entry): EntryContentDetail {
  const baseRevisionId = `${entry.id}:revision`;
  const snapshot = {
    id: `${entry.id}:snapshot`,
    entryId: entry.id,
    baseRevisionId,
    extractorVersion: 'readability-v1',
    sourceUrl: entry.url!,
    finalUrl: entry.url!,
    title: entry.title,
    byline: entry.author,
    excerpt: entry.summary,
    contentHtml: '<p>网页提取后的完整正文。</p>',
    contentText: '网页提取后的完整正文。',
    contentHash: 'c'.repeat(64),
    extractedAtMs: 2,
  };
  return {
    entryId: entry.id,
    baseRevisionId,
    currentExtractorVersion: 'readability-v1',
    sourceUrl: entry.url,
    extractionState: {
      status: 'succeeded',
      baseRevisionId,
      lastExtractorVersion: 'readability-v1',
      lastAttemptedAtMs: 2,
      lastHttpStatus: 200,
      latestSnapshot: snapshot,
    },
    effectiveContent: {
      source: 'web-snapshot',
      contentHtml: snapshot.contentHtml,
      contentText: snapshot.contentText,
      snapshotId: snapshot.id,
    },
  };
}

function failedWebContentDetail(entry: Entry): EntryContentDetail {
  const succeeded = webContentDetail(entry);
  if (succeeded.extractionState.status !== 'succeeded') throw new Error('Expected succeeded content fixture');
  return {
    ...succeeded,
    extractionState: {
      status: 'failed',
      baseRevisionId: succeeded.baseRevisionId,
      lastExtractorVersion: 'readability-v1',
      lastAttemptedAtMs: 3,
      lastHttpStatus: 502,
      lastError: { code: 'CONTENT_FETCH_FAILED', message: '网页正文获取失败' },
      latestSnapshot: succeeded.extractionState.latestSnapshot,
    },
  };
}

function readingEntry(entry: Entry, isRead = false, readAtMs: number | null = isRead ? 1 : null): ReadingEntry {
  return { entry, state: readingState(entry.id, { isRead, readAtMs }) };
}

function readingState(entryId: string, overrides: Partial<ReadingEntry['state']> = {}): ReadingEntry['state'] {
  return {
    entryId,
    isRead: false,
    readAtMs: null,
    isStarred: false,
    starredAtMs: null,
    isSavedForLater: false,
    savedForLaterAtMs: null,
    isArchived: false,
    archivedAtMs: null,
    ...overrides,
  };
}

function readingCounts(overrides: Partial<ReadingCounts> = {}): ReadingCounts {
  return { inbox: 0, unread: 0, favorite: 0, later: 0, archive: 0, ...overrides };
}

const READY_SEARCH_STATUS: AdvancedSearchStatus = {
  indexGeneration: 'generation-1',
  dirtyEntryCount: 0,
  lexical: { status: 'ready', generation: 'generation-1', error: null },
  semantic: { status: 'ready', generation: 'generation-1', error: null },
  hybrid: { status: 'ready', generation: 'generation-1', error: null },
};

function advancedSearchHit(item: ReadingEntry, rank = 1, generation = 'generation-1'): AdvancedSearchHit {
  return {
    entry: item,
    ranking: {
      overallRank: rank,
      score: 1 / (60 + rank) + 1 / (60 + rank),
      lexical: {
        rank,
        bm25: -2.5,
        matchedFields: ['title', 'body'],
        excerpt: `词法命中：${item.entry.title}`,
      },
      semantic: {
        rank,
        cosineSimilarity: 0.82,
        bestChunk: {
          chunkId: `${item.entry.id}:chunk:0`,
          ordinal: 0,
          excerpt: `语义命中：${item.entry.summary ?? item.entry.title}`,
        },
      },
    },
    indexedSource: {
      baseRevisionId: `${item.entry.id}:revision`,
      contentSnapshotId: null,
      contentKind: 'feed-text',
      tagIds: [],
      indexGeneration: generation,
    },
    filterTrace: null,
  };
}

function advancedSearchPage(
  entries: ReadingEntry[],
  nextCursor: string | null = null,
  retrieval: EntrySearchRetrieval = 'hybrid',
  generation = 'generation-1',
): AdvancedSearchResponse['data'] {
  return {
    query: {
      queryVersion: 1,
      text: { value: 'article', retrieval },
      filter: null,
      sort: { kind: 'relevance' },
      limit: 50,
    },
    queryHash: 'a'.repeat(64),
    filterHash: 'b'.repeat(64),
    indexGeneration: generation,
    hits: entries.map((entry, index) => advancedSearchHit(entry, index + 1, generation)),
    nextCursor,
  };
}

function savedSearchPage(entries: ReadingEntry[], nextCursor: string | null = null) {
  return {
    savedSearchId: SAVED_SEARCH.id,
    savedSearchVersion: SAVED_SEARCH.version,
    queryVersion: 1 as const,
    queryHash: 'a'.repeat(64),
    filterHash: 'b'.repeat(64),
    indexGeneration: 'generation-1',
    hits: entries.map((entry, index) => advancedSearchHit(entry, index + 1)),
    nextCursor,
  };
}

function duplicateGroupStatus(): DuplicateGroupStatus {
  return {
    availability: 'available',
    generationId: 'duplicate-generation-1',
    algorithmVersion: 'complete-link-v1',
    freshness: 'fresh',
    recentFailure: null,
    groupCount: 1,
    completedAtMs: 3,
  };
}

function duplicateGroupPage(): DuplicateGroupPage {
  const representativeEntry = readingEntry(ENTRY);
  const duplicateEntry = readingEntry(DUPLICATE_ENTRY);
  const representativeSource = {
    feedId: FEED.id,
    feedTitle: FEED.title,
    feedUrl: FEED.url,
    entryId: ENTRY.id,
    sourceKey: ENTRY.sourceKey,
    entryUrl: ENTRY.url,
  };
  const duplicateSource = {
    feedId: DUPLICATE_FEED.id,
    feedTitle: DUPLICATE_FEED.title,
    feedUrl: DUPLICATE_FEED.url,
    entryId: DUPLICATE_ENTRY.id,
    sourceKey: DUPLICATE_ENTRY.sourceKey,
    entryUrl: DUPLICATE_ENTRY.url,
  };
  const reason = { kind: 'exact-content' as const, digest: 'd'.repeat(64) };
  const representative = {
    readingEntry: representativeEntry,
    revisionId: 'revision-representative',
    source: representativeSource,
    score: 1,
    reasons: [reason],
  };
  return {
    generationId: 'duplicate-generation-1',
    algorithmVersion: 'complete-link-v1',
    freshness: 'fresh',
    recentFailure: null,
    groups: [
      {
        groupId: 'duplicate-group-1',
        generationId: 'duplicate-generation-1',
        algorithmVersion: 'complete-link-v1',
        kind: 'exact',
        score: 1,
        representativeTimeMs: ENTRY.createdAtMs,
        representative,
        members: [
          representative,
          {
            readingEntry: duplicateEntry,
            revisionId: 'revision-duplicate',
            source: duplicateSource,
            score: 1,
            reasons: [reason],
          },
        ],
        sources: [representativeSource, duplicateSource],
        freshness: 'fresh',
        recentFailure: null,
      },
    ],
    nextCursor: null,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, reject, resolve };
}

const metadata = { productName: 'Agent Collab', version: '0.1.0', platform: 'darwin' } as const;
let businessEventListener: ((event: BusinessEvent) => void) | undefined;

function emitBusinessEvent(event: BusinessEvent): void {
  if (businessEventListener === undefined) throw new Error('FeedWorkspace did not subscribe to business events');
  act(() => businessEventListener?.(event));
}

function entryBusinessEvent(
  sequence: number,
  state: ReadingEntry['state'],
  counts: ReadingCounts,
  changeType: 'entry' | 'batch' = 'entry',
  command: ReadingEntryCommand['command'] = state.isRead ? 'mark-read' : 'mark-unread',
): BusinessEvent {
  const common = {
    version: 1 as const,
    kind: 'reading.entries-changed' as const,
    eventId: `event-${sequence}`,
    sequence,
    occurredAtMs: 1_000 + sequence,
    requestId: `external-${sequence}`,
  };
  if (changeType === 'batch') {
    return {
      ...common,
      change: {
        type: 'batch',
        entryIds: [state.entryId],
        command,
        result: { items: [state], affectedCount: 1, counts },
      },
    };
  }
  return {
    ...common,
    change: {
      type: 'entry',
      entryId: state.entryId,
      command,
      result: { state, counts },
    },
  };
}

function scopeBusinessEvent(sequence: number, counts: ReadingCounts): BusinessEvent {
  return {
    version: 1,
    kind: 'reading.scope-changed',
    eventId: `event-${sequence}`,
    sequence,
    occurredAtMs: 1_000 + sequence,
    requestId: `external-${sequence}`,
    change: {
      scope: { kind: 'unread' },
      command: 'mark-read',
      committedAtMs: 1_000 + sequence,
      result: { affectedCount: 1, counts },
    },
  };
}

async function selectDataMenuItem(user: ReturnType<typeof userEvent.setup>, name: string): Promise<void> {
  await user.click(screen.getByRole('button', { name: '数据菜单' }));
  await user.click(await screen.findByRole('menuitem', { name }));
}

async function openEntrySearchCommand(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  const openInput = screen.queryByRole('combobox', { name: '搜索全部文章' });
  if (openInput !== null) return openInput;
  await user.click(screen.getByRole('button', { name: '搜索全部文章' }));
  return screen.findByRole('combobox', { name: '搜索全部文章' });
}

beforeEach(() => {
  vi.clearAllMocks();
  businessEventListener = undefined;
  businessEventActions.subscribeBusinessEvents.mockReset();
  businessEventActions.subscribeBusinessEvents.mockImplementation((listener: (event: BusinessEvent) => void) => {
    businessEventListener = listener;
    return vi.fn();
  });
  readingActions.commandReadingEntry.mockReset();
  readingActions.commandReadingBatch.mockReset();
  readingActions.getReadingCounts.mockReset();
  readingActions.getEntryReadingPosition.mockReset();
  readingActions.getReadingAnchorWindow.mockReset();
  readingActions.getReadingScopePosition.mockReset();
  readingActions.getSearchStatus.mockReset();
  readingActions.listReadingEntries.mockReset();
  readingActions.queryEntries.mockReset();
  readingActions.rebuildSearchIndex.mockReset();
  readingActions.saveEntryReadingPosition.mockReset();
  readingActions.saveReadingScopePosition.mockReset();
  readingActions.searchEntries.mockReset();
  folderActions.createFolder.mockReset();
  folderActions.deleteFolder.mockReset();
  folderActions.listFolders.mockReset();
  folderActions.moveFeedToFolder.mockReset();
  folderActions.moveFolder.mockReset();
  folderActions.renameFolder.mockReset();
  contentActions.extractEntryContent.mockReset();
  contentActions.getEntryContent.mockReset();
  duplicateGroupActions.getDuplicateGroupStatus.mockReset();
  duplicateGroupActions.listDuplicateGroups.mockReset();
  duplicateGroupActions.rebuildDuplicateGroups.mockReset();
  tagActions.commandEntryTags.mockReset();
  tagActions.commandEntryTagsBatch.mockReset();
  tagActions.commandFeedDefaultTags.mockReset();
  tagActions.confirmFeedDefaultTagBackfill.mockReset();
  tagActions.createTag.mockReset();
  tagActions.deleteTag.mockReset();
  tagActions.listEntryTags.mockReset();
  tagActions.listFeedDefaultTags.mockReset();
  tagActions.listTags.mockReset();
  tagActions.previewFeedDefaultTagBackfill.mockReset();
  tagActions.renameTag.mockReset();
  savedSearchActions.createSavedSearch.mockReset();
  savedSearchActions.deleteSavedSearch.mockReset();
  savedSearchActions.executeSavedSearch.mockReset();
  savedSearchActions.listSavedSearches.mockReset();
  savedSearchActions.updateSavedSearch.mockReset();
  ruleActions.applyRuleEvaluation.mockReset();
  ruleActions.createRule.mockReset();
  ruleActions.deleteRule.mockReset();
  ruleActions.getEntryRuleDecision.mockReset();
  ruleActions.getRuleEvaluationRun.mockReset();
  ruleActions.listRuleEvaluationRuns.mockReset();
  ruleActions.listRules.mockReset();
  ruleActions.previewRuleEvaluation.mockReset();
  ruleActions.reorderRules.mockReset();
  ruleActions.updateRule.mockReset();
  localStorage.clear();
  feedActions.getLocalServiceStatus.mockResolvedValue({ status: 'ready' });
  feedActions.discoverFeed.mockResolvedValue({
    candidates: [{ url: FEED.url, title: FEED.title, format: FEED.format }],
  });
  feedActions.listFeeds.mockResolvedValue([]);
  feedActions.listAllEntries.mockResolvedValue({ entries: [], nextCursor: null });
  feedActions.listEntries.mockResolvedValue({ entries: [], nextCursor: null });
  readingActions.getReadingCounts.mockResolvedValue(readingCounts());
  readingActions.getEntryReadingPosition.mockResolvedValue(null);
  readingActions.getReadingAnchorWindow.mockResolvedValue({ status: 'unavailable', anchorEntryId: 'unused' });
  readingActions.getReadingScopePosition.mockResolvedValue(null);
  readingActions.getReadingScopeUnreadCount.mockResolvedValue(0);
  readingActions.getSearchStatus.mockResolvedValue(READY_SEARCH_STATUS);
  readingActions.listReadingEntries.mockResolvedValue({ entries: [], nextCursor: null });
  readingActions.queryEntries.mockResolvedValue(advancedSearchPage([]));
  readingActions.rebuildSearchIndex.mockResolvedValue(READY_SEARCH_STATUS);
  readingActions.searchEntries.mockResolvedValue({ entries: [], nextCursor: null });
  readingActions.previewReadingScopeCommand.mockResolvedValue(0);
  readingActions.saveEntryReadingPosition.mockImplementation(async (entryId: string, progress: number) => ({
    entryId,
    progress,
    updatedAtMs: 1,
  }));
  readingActions.saveReadingScopePosition.mockImplementation(async (scope: ReadingScope, anchorEntryId: string) => ({
    scope,
    anchorEntryId,
    updatedAtMs: 1,
  }));
  readingActions.commandReadingScope.mockResolvedValue({ affectedCount: 0, counts: readingCounts() });
  readingActions.commandReadingEntry.mockImplementation(async (entryId: string, request: { command: string }) => ({
    state: readingState(entryId, {
      isRead: request.command === 'mark-read',
      readAtMs: request.command === 'mark-read' ? 1 : null,
    }),
    counts: readingCounts({ inbox: 1, unread: request.command === 'mark-read' ? 0 : 1 }),
  }));
  opmlActions.listFolders.mockResolvedValue([]);
  folderActions.listFolders.mockResolvedValue([]);
  opmlActions.exportOpmlToFile.mockResolvedValue({ status: 'canceled' });
  readingDataActions.exportReadingDataToFile.mockResolvedValue({ status: 'canceled' });
  contentActions.getEntryContent.mockImplementation(async (entryId: string) =>
    feedContentDetail(
      entryId === DUPLICATE_ENTRY.id ? DUPLICATE_ENTRY : entryId === SECOND_ENTRY.id ? SECOND_ENTRY : ENTRY,
    ),
  );
  duplicateGroupActions.getDuplicateGroupStatus.mockResolvedValue(duplicateGroupStatus());
  duplicateGroupActions.listDuplicateGroups.mockResolvedValue(duplicateGroupPage());
  duplicateGroupActions.rebuildDuplicateGroups.mockResolvedValue(duplicateGroupStatus());
  tagActions.listTags.mockResolvedValue([]);
  tagActions.listEntryTags.mockResolvedValue([]);
  tagActions.listFeedDefaultTags.mockResolvedValue([]);
  savedSearchActions.listSavedSearches.mockResolvedValue([SAVED_SEARCH]);
  savedSearchActions.executeSavedSearch.mockResolvedValue(savedSearchPage([]));
  ruleActions.listRules.mockResolvedValue({ rules: [], ruleSet: { version: 1, updatedAtMs: 1 } });
  ruleActions.previewRuleEvaluation.mockResolvedValue({
    target: { kind: 'all-entries' },
    candidateCount: 0,
    matchedCount: 0,
    keepCount: 0,
    excludeCount: 0,
    unmatchedCount: 0,
    ruleSetVersion: 1,
    queryVersions: [1],
    indexGeneration: 'generation-1',
    inputSnapshotHash: 'c'.repeat(64),
    items: [],
    nextCursor: null,
  });
  ruleActions.listRuleEvaluationRuns.mockResolvedValue({ runs: [], nextCursor: null });
  ruleActions.getEntryRuleDecision.mockImplementation(async (entryId: string): Promise<RuleDecisionStatus> => ({
    status: 'unevaluated',
    entryId,
  }));
  shellActions.openExternalLink.mockResolvedValue(undefined);
});

describe('FeedWorkspace', () => {
  test('clamps article progress and reports zero for non-scrollable content', () => {
    expect(readingProgress({ scrollTop: 50, scrollHeight: 200, clientHeight: 200 })).toBe(0);
    expect(readingProgress({ scrollTop: 0, scrollHeight: 1_000, clientHeight: 200 })).toBe(0);
    expect(readingProgress({ scrollTop: 800, scrollHeight: 1_000, clientHeight: 200 })).toBe(1);
    expect(readingProgress({ scrollTop: 1_000, scrollHeight: 1_000, clientHeight: 200 })).toBe(1);
  });

  test('renders the real titlebar and three-pane empty reader, then opens the shared add dialog', async () => {
    const user = userEvent.setup();
    render(<FeedWorkspace initialFeeds={[]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    expect(screen.getByTestId('app-titlebar')).toBeInTheDocument();
    expect(screen.getByTestId('titlebar-content')).toHaveClass('translate-y-px');
    const sidebar = screen.getByTestId('app-sidebar');
    expect(sidebar).toBeInTheDocument();
    expect(sidebar.querySelector('[data-radix-scroll-area-viewport]')).not.toHaveClass('[scrollbar-gutter:stable]');
    const searchTrigger = screen.getByRole('button', { name: '搜索全部文章' });
    expect(searchTrigger.closest('[data-radix-scroll-area-viewport]')).toBeNull();
    expect(searchTrigger).toBeDisabled();
    expect(within(searchTrigger).getByText('⌘K')).toBeInTheDocument();
    expect(screen.getByTestId('entries-pane')).toBeInTheDocument();
    expect(screen.getByTestId('article-pane')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: '还没有可阅读的条目' })).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: '搜索全部文章' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '未读 0' })).toBeInTheDocument();
    expect(within(sidebar).getByTestId('sidebar-avatar')).toHaveTextContent('A');
    expect(within(sidebar).getByTestId('sidebar-avatar')).toHaveClass('size-[26px]');
    expect(within(sidebar).getByText('本地')).toBeInTheDocument();
    expect(within(sidebar).getByTestId('app-version')).toHaveTextContent('v0.1.0');
    expect(within(sidebar).getByTestId('app-platform')).toHaveTextContent('macOS');
    expect(within(sidebar).getByText('rss.db', { exact: false })).toBeInTheDocument();
    expect(within(sidebar).getByText('就绪')).toBeInTheDocument();
    const settingsButton = within(sidebar).getByRole('button', { name: '设置' });
    expect(settingsButton).toBeEnabled();
    await user.click(settingsButton);
    expect(defaultOpenSettings).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId('empty-add-feed'));
    expect(screen.getByRole('dialog', { name: '添加订阅' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '网站或 Feed URL' })).toHaveFocus();
  });

  test('shows complete source and article titles with plain-text summaries in the list and article header', async () => {
    const user = userEvent.setup();
    const longFeed = {
      ...FEED,
      title: 'Blog - Hackaday：A Very Long Source Title That Must Stay Fully Readable',
    };
    const longTitle =
      'A deliberately long article title that must wrap naturally without a hidden two-line display limit';
    const readableSummary = 'Build logs & field notes… Read more';
    const rawSummary = `
      <div><img src="https://cdn.example.com/cover.jpg" srcset="https://cdn.example.com/cover-2x.jpg 2x" data-lazy-src="https://tracker.example.com/lazy.jpg"></div>
      <p>Build logs &amp; field notes&#8230; <a href="https://example.com/read-more">Read more</a></p>
      <script>window.summaryScriptExecuted = true</script>
    `;
    const displayEntry: Entry = {
      ...ENTRY,
      feedId: longFeed.id,
      title: longTitle,
      summary: rawSummary,
      contentHtml: null,
      contentText: rawSummary,
    };
    readingActions.listReadingEntries.mockResolvedValue({ entries: [readingEntry(displayEntry)], nextCursor: null });
    contentActions.getEntryContent.mockResolvedValue(feedContentDetail(displayEntry));
    render(<FeedWorkspace initialFeeds={[longFeed]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(screen.getByRole('button', { name: `阅读来源 ${longFeed.title}` }));

    const entriesPane = screen.getByTestId('entries-pane');
    expect(await within(entriesPane).findByRole('heading', { level: 1, name: longFeed.title })).toBeInTheDocument();
    const selectionButton = within(entriesPane).getByRole('button', { name: '选择' });
    expect(selectionButton).toBeEnabled();
    expect(within(entriesPane).getByRole('button', { name: '刷新来源' })).toBeEnabled();

    const entryButton = within(entriesPane).getByRole('button', { name: `阅读条目 ${longTitle}` });
    expect(within(entryButton).getByRole('heading', { level: 2, name: longTitle })).toBeInTheDocument();
    expect(within(entryButton).getByText(readableSummary, { exact: true })).toBeInTheDocument();
    expect(entryButton).not.toHaveTextContent(/<img|srcset|data-lazy-src|https:\/\/cdn\.example\.com/);
    expect(entryButton.querySelector('iframe, img, script, style, svg')).toBeNull();

    await user.click(entryButton);

    const articlePane = screen.getByTestId('article-pane');
    expect(within(articlePane).getByRole('heading', { level: 1, name: longTitle })).toBeInTheDocument();
    const articleSummaries = within(articlePane).getAllByText(readableSummary, { exact: true });
    expect(articleSummaries).toHaveLength(2);
    expect(articlePane).not.toHaveTextContent(/<img|srcset|data-lazy-src|https:\/\/cdn\.example\.com/);
    expect(articleSummaries.every((summary) => summary.querySelector('iframe, img, script, style, svg') === null)).toBe(
      true,
    );
    expect('summaryScriptExecuted' in window).toBe(false);
  });

  test('does not reparse unchanged summaries when selection or Reading state arrays change', async () => {
    const user = userEvent.setup();
    const parser = vi.spyOn(DOMParser.prototype, 'parseFromString');
    const entries = Array.from({ length: 100 }, (_, index) => {
      const entry: Entry = {
        ...ENTRY,
        id: `cache-entry-${index}`,
        sourceKey: `cache-entry-${index}`,
        title: `Cache entry ${index}`,
        summary: `<p>Summary ${index} &amp; details</p>`,
      };
      return readingEntry(entry);
    });
    const firstEntry = entries[0]!;
    readingActions.listReadingEntries.mockResolvedValue({ entries, nextCursor: null });
    readingActions.commandReadingBatch.mockResolvedValue({
      items: [readingState(firstEntry.entry.id, { isRead: true, readAtMs: 700 })],
      affectedCount: 1,
      counts: readingCounts({ inbox: 100, unread: 99 }),
    });

    try {
      render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

      await screen.findByRole('button', { name: '阅读条目 Cache entry 99' });
      expect(parser).toHaveBeenCalledTimes(100);

      await user.click(screen.getByRole('button', { name: '选择' }));
      await user.click(screen.getByRole('checkbox', { name: '选择 Cache entry 0' }));
      expect(parser).toHaveBeenCalledTimes(100);

      await user.click(screen.getByRole('button', { name: '标记已读' }));
      await waitFor(() =>
        expect(
          within(screen.getByRole('button', { name: '阅读条目 Cache entry 0' })).getByText('已读'),
        ).toBeInTheDocument(),
      );
      expect(parser).toHaveBeenCalledTimes(100);
    } finally {
      parser.mockRestore();
    }
  });

  test('exposes an accessible tooltip for the theme action', async () => {
    const user = userEvent.setup();
    render(<FeedWorkspace initialFeeds={[]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    const themeButton = screen.getByRole('button', { name: '切换主题' });
    expect(themeButton.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    await user.hover(themeButton);

    const tooltip = await screen.findByRole('tooltip');
    expect(tooltip).toHaveTextContent('切换主题');
    expect(themeButton).toHaveAttribute('aria-describedby', tooltip.id);
  });

  test('mounts near duplicates in the existing workspace and keeps member reading facts independent', async () => {
    const user = userEvent.setup();
    const command = deferred<Awaited<ReturnType<typeof readingActions.commandReadingEntry>>>();
    readingActions.commandReadingEntry.mockReturnValueOnce(command.promise);
    render(
      <FeedWorkspace initialFeeds={[FEED, DUPLICATE_FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />,
    );

    await user.click(screen.getByRole('button', { name: '近重复' }));

    expect(screen.getAllByTestId('app-sidebar')).toHaveLength(1);
    expect(await screen.findByRole('region', { name: '重复文章聚合' })).toBeInTheDocument();
    expect(screen.getByTestId('article-pane')).toHaveTextContent('选择一篇文章开始阅读');
    await user.click(screen.getByRole('button', { name: `展开或收起重复组：${ENTRY.title}` }));
    const members = screen.getByRole('list', { name: `${ENTRY.title} 的全部成员` });
    expect(within(members).getAllByText('未读')).toHaveLength(2);

    await user.click(within(members).getAllByRole('button', { name: '打开文章' })[1]!);

    expect(await screen.findByRole('heading', { level: 1, name: DUPLICATE_ENTRY.title })).toBeInTheDocument();
    expect(readingActions.commandReadingEntry).toHaveBeenCalledWith(DUPLICATE_ENTRY.id, { command: 'mark-read' });
    expect(screen.getByRole('button', { name: '收藏' })).toBeDisabled();
    readingActions.getReadingScopeUnreadCount.mockRejectedValueOnce(new Error('成员已更新，但来源计数重读失败'));
    emitBusinessEvent(
      entryBusinessEvent(
        2,
        readingState(DUPLICATE_ENTRY.id, { isRead: true, readAtMs: 4 }),
        readingCounts({ inbox: 2, unread: 1 }),
      ),
    );

    await waitFor(() => expect(within(members).getAllByText('未读')).toHaveLength(1));
    expect(within(members).getAllByText('已读')).toHaveLength(1);

    await act(async () => {
      command.resolve({
        state: readingState(DUPLICATE_ENTRY.id, { isRead: true, readAtMs: 4 }),
        counts: readingCounts({ inbox: 2, unread: 1 }),
      });
    });

    expect(within(members).getAllByText('未读')).toHaveLength(1);
    expect(within(members).getAllByText('已读')).toHaveLength(1);
    expect(await screen.findByText('无法刷新来源未读数')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '重复文章聚合' })).toBeInTheDocument();

    await user.click(screen.getByTestId('article-topbar-origin'));
    expect(shellActions.openExternalLink).toHaveBeenCalledWith(DUPLICATE_ENTRY.url);
  });

  test.each([
    { context: 'Inbox', heading: '收件箱', interaction: 'click' as const },
    { context: 'Feed', heading: FEED.title, interaction: 'enter' as const },
    { context: 'Folder', heading: ROOT_FOLDER.name, interaction: 'click' as const },
  ])(
    'opens a global result directly from $context without replacing the current middle pane',
    async ({ context, heading, interaction }) => {
      const user = userEvent.setup();
      const currentEntry =
        context === 'Folder' ? readingEntry({ ...ENTRY, feedId: TECH_FEED.id }) : readingEntry(ENTRY);
      readingActions.getReadingCounts.mockResolvedValue(readingCounts({ inbox: 1, unread: 1 }));
      readingActions.getReadingScopeUnreadCount.mockResolvedValue(1);
      readingActions.listReadingEntries.mockImplementation(async ({ scope }: { scope: ReadingScope }) => ({
        entries:
          (context === 'Inbox' && scope.kind === 'inbox') ||
          (context === 'Feed' && scope.kind === 'feed' && scope.feedId === FEED.id) ||
          (context === 'Folder' && scope.kind === 'folder' && scope.folderId === ROOT_FOLDER.id)
            ? [currentEntry]
            : [],
        nextCursor: null,
      }));
      readingActions.queryEntries.mockResolvedValue(advancedSearchPage([readingEntry(SECOND_ENTRY)]));

      render(
        <FeedWorkspace
          initialFeeds={context === 'Folder' ? [TECH_FEED, FEED] : [FEED]}
          initialFolders={context === 'Folder' ? [ROOT_FOLDER] : []}
          initialStatus={{ status: 'ready' }}
          metadata={metadata}
        />,
      );

      let activeNavigation: HTMLElement;
      if (context === 'Feed') {
        activeNavigation = screen.getByRole('button', { name: `阅读来源 ${FEED.title}` });
        await user.click(activeNavigation);
      } else if (context === 'Folder') {
        activeNavigation = await screen.findByRole('button', { name: /^阅读文件夹 Tech 1$/ });
        await user.click(activeNavigation);
      } else {
        activeNavigation = await screen.findByRole('button', { name: /^收件箱 1$/ });
      }

      const entriesPane = screen.getByTestId('entries-pane');
      expect(await within(entriesPane).findByRole('heading', { name: heading })).toBeInTheDocument();
      expect(
        await within(entriesPane).findByRole('button', { name: `阅读条目 ${currentEntry.entry.title}` }),
      ).toBeInTheDocument();
      expect(activeNavigation).toHaveAttribute('aria-current');
      const middleScroller = entriesPane.querySelector<HTMLElement>('[data-radix-scroll-area-viewport]');
      if (middleScroller === null) throw new Error('Expected the current middle pane scroll viewport');
      middleScroller.scrollTop = 137;
      await user.click(within(entriesPane).getByRole('button', { name: '选择' }));
      const currentSelection = within(entriesPane).getByRole('checkbox', {
        name: `选择 ${currentEntry.entry.title}`,
      });
      await user.click(currentSelection);
      expect(currentSelection).toBeChecked();

      const searchbox = await openEntrySearchCommand(user);
      await user.type(searchbox, SECOND_ENTRY.title);
      const commandResult = await screen.findByRole('option', { name: new RegExp(SECOND_ENTRY.title) });
      if (interaction === 'enter') {
        await user.keyboard('{Enter}');
      } else {
        await user.click(commandResult);
      }

      expect(screen.queryByRole('dialog', { name: '搜索全部文章' })).not.toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: '搜索全部文章' })).not.toBeInTheDocument();
      await waitFor(() => expect(screen.getByRole('button', { name: '搜索全部文章' })).toHaveFocus());
      expect(within(entriesPane).getByRole('heading', { name: heading })).toBeInTheDocument();
      expect(
        within(entriesPane).getByRole('button', { name: `阅读条目 ${currentEntry.entry.title}` }),
      ).toBeInTheDocument();
      expect(
        within(entriesPane).queryByRole('button', { name: `阅读条目 ${SECOND_ENTRY.title}` }),
      ).not.toBeInTheDocument();
      expect(within(entriesPane).getByRole('checkbox', { name: `选择 ${currentEntry.entry.title}` })).toBeChecked();
      expect(activeNavigation).toHaveAttribute('aria-current');
      expect(middleScroller.scrollTop).toBe(137);
      expect(screen.queryByRole('heading', { name: /^搜索：/ })).not.toBeInTheDocument();
      expect(screen.queryByLabelText(/搜索解释 排名/)).not.toBeInTheDocument();
      const articlePane = await screen.findByTestId('article-pane');
      expect(within(articlePane).getByRole('heading', { level: 1, name: SECOND_ENTRY.title })).toBeInTheDocument();
      expect(articlePane).toHaveTextContent('Article body with an external link.');
      expect(readingActions.commandReadingEntry).toHaveBeenCalledWith(SECOND_ENTRY.id, { command: 'mark-read' });
    },
  );

  test('does not let a delayed global result mutation leak into a newly selected workspace', async () => {
    const user = userEvent.setup();
    const globalMarkRead = deferred<{ state: ReadingEntry['state']; counts: ReadingCounts }>();
    readingActions.getReadingCounts.mockResolvedValue(readingCounts({ inbox: 1, unread: 1 }));
    readingActions.getReadingScopeUnreadCount.mockResolvedValue(1);
    readingActions.listReadingEntries.mockImplementation(async ({ scope }: { scope: ReadingScope }) => ({
      entries:
        scope.kind === 'inbox' || (scope.kind === 'feed' && scope.feedId === FEED.id) ? [readingEntry(ENTRY)] : [],
      nextCursor: null,
    }));
    readingActions.queryEntries.mockResolvedValue(advancedSearchPage([readingEntry(SECOND_ENTRY)]));
    readingActions.commandReadingEntry.mockReturnValue(globalMarkRead.promise);
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    expect(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` })).toBeInTheDocument();
    const searchbox = await openEntrySearchCommand(user);
    await user.type(searchbox, SECOND_ENTRY.title);
    await user.click(await screen.findByRole('option', { name: new RegExp(SECOND_ENTRY.title) }));
    expect(within(screen.getByTestId('article-pane')).getByRole('heading', { name: SECOND_ENTRY.title })).toBeVisible();

    await user.click(screen.getByRole('button', { name: `阅读来源 ${FEED.title}` }));
    const entriesPane = screen.getByTestId('entries-pane');
    expect(await within(entriesPane).findByRole('heading', { name: FEED.title })).toBeInTheDocument();
    expect(await within(entriesPane).findByRole('button', { name: `阅读条目 ${ENTRY.title}` })).toBeInTheDocument();
    expect(
      within(entriesPane).queryByRole('button', { name: `阅读条目 ${SECOND_ENTRY.title}` }),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId('article-pane')).toHaveTextContent('选择一篇文章开始阅读');

    await act(async () => {
      globalMarkRead.resolve({
        state: readingState(SECOND_ENTRY.id, { isRead: true, readAtMs: 20 }),
        counts: readingCounts({ inbox: 1, unread: 0 }),
      });
      await globalMarkRead.promise;
    });

    await waitFor(() =>
      expect(
        within(entriesPane).queryByRole('button', { name: `阅读条目 ${SECOND_ENTRY.title}` }),
      ).not.toBeInTheDocument(),
    );
    expect(within(entriesPane).getByRole('button', { name: `阅读条目 ${ENTRY.title}` })).toBeInTheDocument();
    expect(screen.getByTestId('article-pane')).toHaveTextContent('选择一篇文章开始阅读');
  });

  test('keeps Saved Search, tags, rules, and retrieval modes out of the global article command', async () => {
    const user = userEvent.setup();
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await openEntrySearchCommand(user);
    expect(screen.queryByText(SAVED_SEARCH.name)).not.toBeInTheDocument();
    expect(screen.queryByText(TAG.name)).not.toBeInTheDocument();
    expect(screen.queryByText('规则')).not.toBeInTheDocument();
    expect(screen.queryByText('词法')).not.toBeInTheDocument();
    expect(screen.queryByText('语义')).not.toBeInTheDocument();
    expect(savedSearchActions.executeSavedSearch).not.toHaveBeenCalled();
    expect(readingActions.queryEntries).not.toHaveBeenCalled();
  });

  test('keeps the unified search command unavailable for an empty library', async () => {
    render(<FeedWorkspace initialFeeds={[]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await screen.findByRole('heading', { name: '还没有可阅读的条目' });
    expect(screen.getByRole('button', { name: '搜索全部文章' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: '管理保存搜索' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '管理规则' })).not.toBeInTheDocument();
  });

  test('previews selected Entries, exposes Rule history, and keeps a stale decision visible without hiding the article', async () => {
    const user = userEvent.setup();
    const staleDecision: RuleDecisionStatus = {
      status: 'stale',
      entryId: ENTRY.id,
      decision: {
        entryId: ENTRY.id,
        evaluatedRevisionId: 'revision-old',
        evaluatedIndexGeneration: 'generation-old',
        evaluatedRuleSetVersion: 1,
        ruleId: 'rule-keep',
        ruleVersion: 1,
        queryVersion: 1,
        decision: 'exclude',
        runId: 'run-old',
        decidedAtMs: 1,
      },
    };
    ruleActions.getEntryRuleDecision.mockResolvedValue(staleDecision);
    ruleActions.previewRuleEvaluation.mockImplementation(async (request: { target: { kind: string } }) => ({
      target: request.target,
      candidateCount: request.target.kind === 'entry-ids' ? 1 : 0,
      matchedCount: 0,
      keepCount: 0,
      excludeCount: 0,
      unmatchedCount: request.target.kind === 'entry-ids' ? 1 : 0,
      ruleSetVersion: 1,
      queryVersions: [1],
      indexGeneration: 'generation-1',
      inputSnapshotHash: 'c'.repeat(64),
      items: [],
      nextCursor: null,
    }));
    readingActions.listReadingEntries.mockResolvedValue({ entries: [readingEntry(ENTRY)], nextCursor: null });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` }));
    expect(await screen.findByRole('button', { name: '查看规则状态：规则结论已过期' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: ENTRY.title })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '选择' }));
    await user.click(screen.getByRole('checkbox', { name: `选择 ${ENTRY.title}` }));
    await user.click(screen.getByRole('button', { name: '预览所选规则' }));
    const previewDialog = await screen.findByRole('dialog', { name: '规则评估预览' });
    expect(previewDialog).toHaveTextContent('候选 1');
    expect(ruleActions.previewRuleEvaluation).toHaveBeenCalledWith({
      target: { kind: 'entry-ids', entryIds: [ENTRY.id] },
      limit: 20,
    });
    await user.click(
      within(previewDialog)
        .getAllByRole('button', { name: '关闭' })
        .find((button) => button.textContent === '关闭')!,
    );

    expect(screen.queryByRole('button', { name: '管理规则' })).not.toBeInTheDocument();
  });

  test('shows distinct global command loading and empty states without leaving the inbox', async () => {
    const user = userEvent.setup();
    const search = deferred<AdvancedSearchResponse['data']>();
    readingActions.queryEntries.mockReturnValue(search.promise);
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.type(await openEntrySearchCommand(user), '无');
    expect(await screen.findByText('正在搜索全部文章…')).toBeInTheDocument();

    await act(async () => search.resolve(advancedSearchPage([])));
    expect(await screen.findByText('没有匹配的文章。')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('heading', { name: '收件箱' })).toBeInTheDocument();
  });

  test('discards an older global command response after a faster query switch', async () => {
    const user = userEvent.setup();
    const firstSearch = deferred<AdvancedSearchResponse['data']>();
    const secondSearch = deferred<AdvancedSearchResponse['data']>();
    readingActions.queryEntries.mockReturnValueOnce(firstSearch.promise).mockReturnValueOnce(secondSearch.promise);
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    const searchbox = await openEntrySearchCommand(user);
    await user.type(searchbox, '甲');
    await waitFor(() => expect(readingActions.queryEntries).toHaveBeenCalledTimes(1));
    await user.clear(searchbox);
    await user.type(searchbox, '乙');
    await waitFor(() => expect(readingActions.queryEntries).toHaveBeenCalledTimes(2));

    await act(async () => secondSearch.resolve(advancedSearchPage([readingEntry(SECOND_ENTRY)])));
    expect(await screen.findByRole('option', { name: new RegExp(SECOND_ENTRY.title) })).toBeInTheDocument();
    await act(async () => firstSearch.resolve(advancedSearchPage([readingEntry(ENTRY)])));
    expect(screen.queryByRole('option', { name: new RegExp(ENTRY.title) })).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('heading', { name: '收件箱' })).toBeInTheDocument();
  });

  test('keeps an initial global search failure visible with a real retry', async () => {
    const user = userEvent.setup();
    readingActions.queryEntries
      .mockRejectedValueOnce(new ReadingActionError('INTERNAL_SERVER_ERROR', 'Projection broken', 'search-first'))
      .mockResolvedValueOnce(advancedSearchPage([readingEntry(ENTRY)]));
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.type(await openEntrySearchCommand(user), 'article');
    expect(await screen.findByText('搜索全部文章失败')).toBeInTheDocument();
    expect(screen.getByText(/Projection broken/)).toBeInTheDocument();

    await user.click(screen.getByRole('option', { name: /搜索全部文章失败/ }));
    expect(await screen.findByRole('option', { name: new RegExp(ENTRY.title) })).toBeInTheDocument();
    expect(readingActions.queryEntries).toHaveBeenCalledTimes(2);
  });

  test('always issues a fixed hybrid global query without exposing retrieval mode controls', async () => {
    const user = userEvent.setup();
    readingActions.queryEntries.mockResolvedValue(advancedSearchPage([readingEntry(ENTRY)]));
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.type(await openEntrySearchCommand(user), 'article');
    expect(await screen.findByRole('option', { name: new RegExp(ENTRY.title) })).toBeInTheDocument();
    expect(readingActions.queryEntries).toHaveBeenCalledWith({
      queryVersion: 1,
      text: { value: 'article', retrieval: 'hybrid' },
      filter: null,
      sort: { kind: 'relevance' },
      limit: 50,
    });
    expect(screen.queryByRole('option', { name: '词法' })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: '语义' })).not.toBeInTheDocument();
  });

  test('shows building state inside the global article command without returning old results', async () => {
    const user = userEvent.setup();
    readingActions.queryEntries.mockRejectedValue(
      new ReadingActionError('SEARCH_INDEX_BUILDING', 'Index is building', 'building-query'),
    );
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.type(await openEntrySearchCommand(user), 'article');

    expect(await screen.findByText('混合索引构建中')).toBeInTheDocument();
    expect(screen.getByText('Index is building。重试')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '重建搜索索引' })).not.toBeInTheDocument();
    expect(screen.queryByRole('option', { name: new RegExp(ENTRY.title) })).not.toBeInTheDocument();
  });

  test('shows failed search indexes explicitly inside the global article command', async () => {
    const user = userEvent.setup();
    readingActions.queryEntries
      .mockRejectedValueOnce(new ReadingActionError('SEARCH_INDEX_FAILED', 'Index failed', 'failed-query'))
      .mockResolvedValueOnce(advancedSearchPage([readingEntry(ENTRY)]));
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.type(await openEntrySearchCommand(user), 'article');
    expect(await screen.findByText('混合索引构建失败')).toBeInTheDocument();
    expect(screen.getByText('Index failed。重试')).toBeInTheDocument();
    await user.click(screen.getByRole('option', { name: /混合索引构建失败/ }));
    expect(await screen.findByRole('option', { name: new RegExp(ENTRY.title) })).toBeInTheDocument();
  });

  test('shows unavailable state in the global article command without a misleading rebuild control', async () => {
    const user = userEvent.setup();
    readingActions.queryEntries.mockRejectedValue(
      new ReadingActionError('SEARCH_HYBRID_UNAVAILABLE', 'Search unavailable', 'unavailable-query'),
    );
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.type(await openEntrySearchCommand(user), 'article');

    expect(await screen.findByText('混合搜索不可用')).toBeInTheDocument();
    expect(screen.getByText('Search unavailable。重试')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '重建搜索索引' })).not.toBeInTheDocument();
  });

  test('loads the inbox without auto-selecting and opens an entry only after an explicit click', async () => {
    const user = userEvent.setup();
    readingActions.getReadingCounts.mockResolvedValue(readingCounts({ inbox: 1, unread: 1 }));
    readingActions.listReadingEntries.mockResolvedValue({ entries: [readingEntry(ENTRY)], nextCursor: null });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    const selectedEntry = await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` });
    expect(selectedEntry).not.toHaveAttribute('aria-current');
    expect(screen.getByRole('heading', { name: '选择一篇文章开始阅读' })).toBeInTheDocument();
    expect(readingActions.commandReadingEntry).not.toHaveBeenCalled();

    await user.click(selectedEntry);
    expect(selectedEntry.closest('li')).toHaveClass('bg-accent');
    expect(selectedEntry).not.toHaveClass('bg-accent');
    expect(selectedEntry.closest('[data-radix-scroll-area-viewport]')).not.toHaveClass('[scrollbar-gutter:stable]');
    expect(screen.getByRole('heading', { level: 1, name: ENTRY.title })).toBeInTheDocument();
    expect(screen.getByTestId('article-pane')).toHaveTextContent('Article body with an external link.');
    expect(screen.getByRole('img', { name: 'Article photo' })).toHaveAttribute(
      'src',
      expect.stringContaining('agent-collab-media://image/'),
    );
    expect(screen.queryByText('远程图片')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '清空图片缓存' })).not.toBeInTheDocument();
    expect(readingActions.listReadingEntries).toHaveBeenCalledWith({ scope: { kind: 'inbox' }, limit: 50 });
    expect(readingActions.commandReadingEntry).toHaveBeenCalledWith(ENTRY.id, { command: 'mark-read' });
  });

  test('reads the effective content state and replaces Feed HTML only after confirmed web extraction', async () => {
    const user = userEvent.setup();
    readingActions.listReadingEntries.mockResolvedValue({ entries: [readingEntry(ENTRY)], nextCursor: null });
    contentActions.extractEntryContent.mockResolvedValue({
      status: 'created',
      detail: webContentDetail(ENTRY),
    });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` }));
    await waitFor(() => expect(contentActions.getEntryContent).toHaveBeenCalledWith(ENTRY.id));
    expect(await screen.findByText('Feed HTML')).toBeInTheDocument();
    expect(screen.getByTestId('article-pane')).toHaveTextContent('Article body with an external link.');

    await user.click(screen.getByRole('button', { name: '提取网页正文' }));

    expect(contentActions.extractEntryContent).toHaveBeenCalledWith(ENTRY.id);
    expect(await screen.findByText('网页正文')).toBeInTheDocument();
    expect(screen.getByTestId('article-pane')).toHaveTextContent('网页提取后的完整正文。');
    expect(screen.getByTestId('article-pane')).not.toHaveTextContent('Article body with an external link.');
    expect(toastActions.success).toHaveBeenCalledWith('网页正文已保存');
  });

  test('re-reads persisted extraction failure while retaining the latest successful snapshot', async () => {
    const user = userEvent.setup();
    readingActions.listReadingEntries.mockResolvedValue({ entries: [readingEntry(ENTRY)], nextCursor: null });
    contentActions.getEntryContent
      .mockResolvedValueOnce(webContentDetail(ENTRY))
      .mockResolvedValueOnce(failedWebContentDetail(ENTRY));
    contentActions.extractEntryContent.mockRejectedValue(
      new ContentActionError('CONTENT_FETCH_FAILED', '网页正文获取失败', 'request-content-failure'),
    );
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` }));
    expect(await screen.findByText('网页正文')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '重新提取网页正文' }));

    expect(await screen.findByRole('button', { name: '重试网页正文' })).toBeInTheDocument();
    expect(contentActions.getEntryContent).toHaveBeenCalledTimes(2);
    expect(screen.getByText('CONTENT_FETCH_FAILED')).toBeInTheDocument();
    expect(screen.getAllByText('网页正文获取失败')).toHaveLength(1);
    expect(screen.getByText('request request-content-failure')).toBeInTheDocument();
    expect(screen.getByTestId('article-pane')).toHaveTextContent('网页提取后的完整正文。');
  });

  test('keeps global article search independent from tag management and always sends a null filter', async () => {
    const user = userEvent.setup();
    tagActions.listTags.mockResolvedValue([TAG]);
    readingActions.listReadingEntries.mockResolvedValue({ entries: [readingEntry(ENTRY)], nextCursor: null });
    readingActions.queryEntries.mockResolvedValue(advancedSearchPage([readingEntry(ENTRY)]));
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` });
    await user.type(await openEntrySearchCommand(user), 'article');
    expect(await screen.findByRole('option', { name: new RegExp(ENTRY.title) })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: TAG.name })).not.toBeInTheDocument();
    expect(readingActions.queryEntries).toHaveBeenLastCalledWith({
      queryVersion: 1,
      text: { value: 'article', retrieval: 'hybrid' },
      filter: null,
      sort: { kind: 'relevance' },
      limit: 50,
    });
  });

  test('mounts article, batch, and Feed-default tag workflows in their production surfaces', async () => {
    const user = userEvent.setup();
    tagActions.listTags.mockResolvedValue([TAG]);
    tagActions.commandEntryTagsBatch.mockResolvedValue({
      entryIds: [ENTRY.id],
      tagIds: [TAG.id],
      command: 'add',
      affectedCount: 1,
    });
    readingActions.listReadingEntries.mockResolvedValue({ entries: [readingEntry(ENTRY)], nextCursor: null });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` }));
    expect(await screen.findByRole('button', { name: '管理文章标签' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '选择' }));
    await user.click(await screen.findByRole('checkbox', { name: `选择 ${ENTRY.title}` }));
    await user.click(screen.getByRole('button', { name: '批量标签' }));
    const batchDialog = await screen.findByRole('dialog', { name: '批量整理标签' });
    await user.click(await within(batchDialog).findByRole('checkbox', { name: `选择标签 ${TAG.name}` }));
    await user.click(within(batchDialog).getByRole('button', { name: '批量添加' }));
    await waitFor(() =>
      expect(tagActions.commandEntryTagsBatch).toHaveBeenCalledWith({
        entryIds: [ENTRY.id],
        tagIds: [TAG.id],
        command: 'add',
      }),
    );

    await user.click(screen.getByRole('button', { name: '全部来源 1' }));
    expect(await screen.findByRole('heading', { name: 'Feed 默认标签' })).toBeInTheDocument();
    expect(tagActions.listFeedDefaultTags).toHaveBeenCalledWith(FEED.id);
  });

  test('keeps the row action icon stable while opening an unread entry marks it read', async () => {
    const user = userEvent.setup();
    const command = deferred<Awaited<ReturnType<typeof readingActions.commandReadingEntry>>>();
    readingActions.getReadingCounts.mockResolvedValue(readingCounts({ inbox: 1, unread: 1 }));
    readingActions.listReadingEntries.mockResolvedValue({ entries: [readingEntry(ENTRY)], nextCursor: null });
    readingActions.commandReadingEntry.mockReturnValue(command.promise);
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    const rowAction = await screen.findByRole('button', { name: `条目 ${ENTRY.title} 操作` });
    await user.click(screen.getByRole('button', { name: `阅读条目 ${ENTRY.title}` }));

    expect(rowAction).toBeDisabled();
    expect(rowAction).toHaveAttribute('aria-busy', 'true');
    expect(rowAction.querySelector('[data-slot="spinner"]')).not.toBeInTheDocument();

    await act(async () =>
      command.resolve({
        state: readingState(ENTRY.id, { isRead: true, readAtMs: 1 }),
        counts: readingCounts({ inbox: 1, unread: 0 }),
      }),
    );
    await waitFor(() => expect(rowAction).toBeEnabled());
    expect(rowAction).not.toHaveAttribute('aria-busy');
  });

  test('removes a confirmed read item from unread while keeping the article open and supports marking it unread again', async () => {
    const user = userEvent.setup();
    readingActions.getReadingCounts.mockResolvedValue(readingCounts({ inbox: 1, unread: 1 }));
    readingActions.listReadingEntries
      .mockResolvedValueOnce({ entries: [], nextCursor: null })
      .mockResolvedValueOnce({ entries: [readingEntry(ENTRY)], nextCursor: null });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: '未读 1' }));
    await user.click(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` }));

    expect(await screen.findByRole('heading', { level: 1, name: ENTRY.title })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: `阅读条目 ${ENTRY.title}` })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '未读 0' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '标记未读' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '标记未读' }));
    expect(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '未读 1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '标记已读' })).toBeInTheDocument();
  });

  test('keeps the article open while archive removes the inbox row and unarchive restores it', async () => {
    const user = userEvent.setup();
    readingActions.listReadingEntries.mockResolvedValue({ entries: [readingEntry(ENTRY)], nextCursor: null });
    readingActions.commandReadingEntry.mockImplementation(
      async (_entryId: string, request: { command: ReadingEntryCommand['command'] }) => {
        if (request.command === 'archive') {
          return {
            state: readingState(ENTRY.id, { isRead: true, readAtMs: 700, isArchived: true, archivedAtMs: 700 }),
            counts: readingCounts({ archive: 1 }),
          };
        }
        if (request.command === 'unarchive') {
          return {
            state: readingState(ENTRY.id, { isRead: true, readAtMs: 700 }),
            counts: readingCounts({ inbox: 1 }),
          };
        }
        return {
          state: readingState(ENTRY.id, { isRead: true, readAtMs: 700 }),
          counts: readingCounts({ inbox: 1 }),
        };
      },
    );
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` }));
    await user.click(await screen.findByRole('button', { name: '归档' }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: `阅读条目 ${ENTRY.title}` })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole('heading', { level: 1, name: ENTRY.title })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '取消归档' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '取消归档' }));
    expect(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: ENTRY.title })).toBeInTheDocument();
    expect(readingActions.commandReadingEntry).toHaveBeenCalledWith(ENTRY.id, { command: 'archive' });
    expect(readingActions.commandReadingEntry).toHaveBeenCalledWith(ENTRY.id, { command: 'unarchive' });
  });

  test('runs a single collection command from the row menu without opening the article', async () => {
    const user = userEvent.setup();
    readingActions.listReadingEntries.mockResolvedValue({ entries: [readingEntry(ENTRY)], nextCursor: null });
    readingActions.commandReadingEntry.mockResolvedValue({
      state: readingState(ENTRY.id, { isStarred: true, starredAtMs: 700 }),
      counts: readingCounts({ inbox: 1, favorite: 1 }),
    });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: `条目 ${ENTRY.title} 操作` }));
    await user.click(screen.getByRole('menuitem', { name: '收藏' }));

    expect(readingActions.commandReadingEntry).toHaveBeenCalledWith(ENTRY.id, { command: 'star' });
    expect(screen.getByText('选择一篇文章开始阅读')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: `条目 ${ENTRY.title} 操作` }));
    expect(screen.getByRole('menuitem', { name: '取消收藏' })).toBeInTheDocument();
  });

  test('keeps favorite rows ordered by starred time after another single state command', async () => {
    const user = userEvent.setup();
    const olderEntry = { ...SECOND_ENTRY, createdAtMs: ENTRY.createdAtMs - 1 };
    const newerFavorite = readingEntry(ENTRY);
    newerFavorite.state = readingState(ENTRY.id, { isStarred: true, starredAtMs: 700 });
    const olderFavorite = readingEntry(olderEntry);
    olderFavorite.state = readingState(olderEntry.id, { isStarred: true, starredAtMs: 800 });
    readingActions.getReadingCounts.mockResolvedValue(readingCounts({ inbox: 2, unread: 2, favorite: 2 }));
    readingActions.listReadingEntries.mockImplementation(async ({ scope }: { scope: ReadingScope }) => ({
      entries: scope.kind === 'favorite' ? [olderFavorite, newerFavorite] : [],
      nextCursor: null,
    }));
    readingActions.commandReadingEntry.mockResolvedValue({
      state: readingState(ENTRY.id, { isRead: true, readAtMs: 900, isStarred: true, starredAtMs: 700 }),
      counts: readingCounts({ inbox: 2, unread: 1, favorite: 2 }),
    });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: '收藏 2' }));
    const entryButtons = () =>
      within(screen.getByTestId('entries-pane')).getAllByRole('button', { name: /^阅读条目 / });
    expect(entryButtons().map((button) => button.getAttribute('aria-label'))).toEqual([
      `阅读条目 ${olderEntry.title}`,
      `阅读条目 ${ENTRY.title}`,
    ]);

    await user.click(screen.getByRole('button', { name: `条目 ${ENTRY.title} 操作` }));
    await user.click(screen.getByRole('menuitem', { name: '标记已读' }));

    await waitFor(() =>
      expect(screen.getByRole('button', { name: `阅读条目 ${ENTRY.title}` })).toHaveTextContent('已读'),
    );
    expect(entryButtons().map((button) => button.getAttribute('aria-label'))).toEqual([
      `阅读条目 ${olderEntry.title}`,
      `阅读条目 ${ENTRY.title}`,
    ]);
  });

  test('keeps a row command failure visible without removing the confirmed row', async () => {
    const user = userEvent.setup();
    readingActions.listReadingEntries.mockResolvedValue({ entries: [readingEntry(ENTRY)], nextCursor: null });
    readingActions.commandReadingEntry.mockRejectedValue(
      new ReadingActionError('ENTRY_COMMAND_FAILED', 'star failed', 'row-command-failure'),
    );
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: `条目 ${ENTRY.title} 操作` }));
    await user.click(screen.getByRole('menuitem', { name: '收藏' }));

    expect(await screen.findByText('request row-command-failure')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `阅读条目 ${ENTRY.title}` })).toBeInTheDocument();
    expect(screen.getByText('选择一篇文章开始阅读')).toBeInTheDocument();
  });

  test('keeps the article and unread fact on mark-read failure, then retries the exact command', async () => {
    const user = userEvent.setup();
    readingActions.getReadingCounts.mockResolvedValue(readingCounts({ inbox: 1, unread: 1 }));
    readingActions.listReadingEntries.mockResolvedValue({ entries: [readingEntry(ENTRY)], nextCursor: null });
    readingActions.commandReadingEntry
      .mockRejectedValueOnce(new ReadingActionError('READING_WRITE_FAILED', 'database busy', 'request-reading'))
      .mockResolvedValueOnce({
        state: readingState(ENTRY.id, { isRead: true, readAtMs: 10 }),
        counts: readingCounts({ inbox: 1, unread: 0 }),
      });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` }));
    expect(screen.getByRole('heading', { level: 1, name: ENTRY.title })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `阅读条目 ${ENTRY.title}` })).toHaveTextContent('未读');
    expect(await screen.findByText('READING_WRITE_FAILED')).toBeInTheDocument();
    expect(screen.getByText('request request-reading')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '重试标记已读' }));
    expect(readingActions.commandReadingEntry).toHaveBeenLastCalledWith(ENTRY.id, { command: 'mark-read' });
    expect(await screen.findByRole('button', { name: '标记未读' })).toBeInTheDocument();
    expect(screen.queryByText('READING_WRITE_FAILED')).not.toBeInTheDocument();
  });

  test('marks an unread current entry before opening the next entry', async () => {
    const user = userEvent.setup();
    const currentMark = deferred<{ state: ReadingEntry['state']; counts: ReadingCounts }>();
    const nextEntry = { ...SECOND_ENTRY, createdAtMs: ENTRY.createdAtMs - 1 };
    readingActions.listReadingEntries.mockResolvedValue({
      entries: [readingEntry(ENTRY), readingEntry(nextEntry)],
      nextCursor: null,
    });
    readingActions.commandReadingEntry
      .mockRejectedValueOnce(new ReadingActionError('READING_WRITE_FAILED', 'open failed', 'open-current'))
      .mockReturnValueOnce(currentMark.promise)
      .mockResolvedValueOnce({
        state: readingState(nextEntry.id, { isRead: true, readAtMs: 12 }),
        counts: readingCounts({ inbox: 2, unread: 0 }),
      });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` }));
    expect(await screen.findByText('request open-current')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '下一篇' }));

    expect(readingActions.commandReadingEntry).toHaveBeenNthCalledWith(2, ENTRY.id, { command: 'mark-read' });
    expect(screen.getByRole('heading', { level: 1, name: ENTRY.title })).toBeInTheDocument();

    await act(async () => {
      currentMark.resolve({
        state: readingState(ENTRY.id, { isRead: true, readAtMs: 11 }),
        counts: readingCounts({ inbox: 2, unread: 1 }),
      });
      await currentMark.promise;
    });

    expect(await screen.findByRole('heading', { level: 1, name: nextEntry.title })).toBeInTheDocument();
    await waitFor(() =>
      expect(readingActions.commandReadingEntry).toHaveBeenNthCalledWith(3, nextEntry.id, { command: 'mark-read' }),
    );
  });

  test('does not open next when a newer event keeps the current entry unread', async () => {
    const user = userEvent.setup();
    const currentMark = deferred<{ state: ReadingEntry['state']; counts: ReadingCounts }>();
    const nextEntry = { ...SECOND_ENTRY, createdAtMs: ENTRY.createdAtMs - 1 };
    readingActions.listReadingEntries.mockResolvedValue({
      entries: [readingEntry(ENTRY), readingEntry(nextEntry)],
      nextCursor: null,
    });
    readingActions.commandReadingEntry
      .mockRejectedValueOnce(new ReadingActionError('READING_WRITE_FAILED', 'open failed', 'open-current'))
      .mockReturnValueOnce(currentMark.promise);
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` }));
    expect(await screen.findByText('request open-current')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '下一篇' }));
    emitBusinessEvent(
      entryBusinessEvent(
        10,
        readingState(ENTRY.id, { isRead: false, readAtMs: null }),
        readingCounts({ inbox: 2, unread: 2 }),
      ),
    );
    await act(async () => {
      currentMark.resolve({
        state: readingState(ENTRY.id, { isRead: true, readAtMs: 11 }),
        counts: readingCounts({ inbox: 2, unread: 1 }),
      });
      await currentMark.promise;
    });

    expect(screen.getByRole('heading', { level: 1, name: ENTRY.title })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1, name: nextEntry.title })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '标记已读' })).toBeInTheDocument();
  });

  test('does not let a delayed next-entry command replace an article opened later', async () => {
    const user = userEvent.setup();
    const currentMark = deferred<{ state: ReadingEntry['state']; counts: ReadingCounts }>();
    const nextEntry = { ...SECOND_ENTRY, createdAtMs: ENTRY.createdAtMs - 1 };
    const laterEntry = {
      ...SECOND_ENTRY,
      id: 'entry-3',
      sourceKey: 'entry-3',
      title: 'A later opened article',
      createdAtMs: ENTRY.createdAtMs - 2,
    };
    readingActions.listReadingEntries.mockResolvedValue({
      entries: [readingEntry(ENTRY), readingEntry(nextEntry), readingEntry(laterEntry)],
      nextCursor: null,
    });
    readingActions.commandReadingEntry
      .mockRejectedValueOnce(new ReadingActionError('READING_WRITE_FAILED', 'open failed', 'open-current'))
      .mockReturnValueOnce(currentMark.promise)
      .mockResolvedValueOnce({
        state: readingState(laterEntry.id, { isRead: true, readAtMs: 12 }),
        counts: readingCounts({ inbox: 3, unread: 1 }),
      });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` }));
    expect(await screen.findByText('request open-current')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '下一篇' }));
    await user.click(screen.getByRole('button', { name: `阅读条目 ${laterEntry.title}` }));
    expect(await screen.findByRole('heading', { level: 1, name: laterEntry.title })).toBeInTheDocument();

    await act(async () => {
      currentMark.resolve({
        state: readingState(ENTRY.id, { isRead: true, readAtMs: 11 }),
        counts: readingCounts({ inbox: 3, unread: 2 }),
      });
      await currentMark.promise;
    });

    expect(screen.getByRole('heading', { level: 1, name: laterEntry.title })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1, name: nextEntry.title })).not.toBeInTheDocument();
  });

  test('keeps the unread current entry and visible error when next-entry mark-read fails', async () => {
    const user = userEvent.setup();
    readingActions.listReadingEntries.mockResolvedValue({
      entries: [readingEntry(ENTRY), readingEntry(SECOND_ENTRY)],
      nextCursor: null,
    });
    readingActions.commandReadingEntry
      .mockRejectedValueOnce(new ReadingActionError('READING_WRITE_FAILED', 'open failed', 'open-current'))
      .mockRejectedValueOnce(new ReadingActionError('READING_WRITE_FAILED', 'next failed', 'next-current'));
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` }));
    expect(await screen.findByText('request open-current')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '下一篇' }));

    expect(await screen.findByText('request next-current')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: ENTRY.title })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1, name: SECOND_ENTRY.title })).not.toBeInTheDocument();
    expect(readingActions.commandReadingEntry).toHaveBeenCalledTimes(2);
    expect(readingActions.commandReadingEntry).toHaveBeenLastCalledWith(ENTRY.id, { command: 'mark-read' });
  });

  test('opens the next entry directly when the current entry is already read', async () => {
    const user = userEvent.setup();
    const nextEntry = { ...SECOND_ENTRY, createdAtMs: ENTRY.createdAtMs - 1 };
    readingActions.listReadingEntries.mockResolvedValue({
      entries: [readingEntry(ENTRY, true), readingEntry(nextEntry)],
      nextCursor: null,
    });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` }));
    await waitFor(() => expect(screen.getByRole('button', { name: '下一篇' })).toBeEnabled());
    readingActions.commandReadingEntry.mockClear();
    await user.click(screen.getByRole('button', { name: '下一篇' }));

    expect(await screen.findByRole('heading', { level: 1, name: nextEntry.title })).toBeInTheDocument();
    expect(readingActions.commandReadingEntry).toHaveBeenCalledTimes(1);
    expect(readingActions.commandReadingEntry).toHaveBeenCalledWith(nextEntry.id, { command: 'mark-read' });
  });

  test('only marks the unread current entry when it is the last entry', async () => {
    const user = userEvent.setup();
    readingActions.listReadingEntries.mockResolvedValue({ entries: [readingEntry(ENTRY)], nextCursor: null });
    readingActions.commandReadingEntry
      .mockRejectedValueOnce(new ReadingActionError('READING_WRITE_FAILED', 'open failed', 'open-last'))
      .mockResolvedValueOnce({
        state: readingState(ENTRY.id, { isRead: true, readAtMs: 10 }),
        counts: readingCounts({ inbox: 1, unread: 0 }),
      });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` }));
    expect(await screen.findByText('request open-last')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '下一篇' }));

    await waitFor(() => expect(screen.getByRole('button', { name: '下一篇' })).toBeDisabled());
    expect(screen.getByRole('heading', { level: 1, name: ENTRY.title })).toBeInTheDocument();
    expect(readingActions.commandReadingEntry).toHaveBeenCalledTimes(2);
    expect(readingActions.commandReadingEntry).toHaveBeenLastCalledWith(ENTRY.id, { command: 'mark-read' });
  });

  test('keeps readable entries and the last confirmed count when an independent count refresh fails', async () => {
    const user = userEvent.setup();
    readingActions.listReadingEntries.mockResolvedValue({ entries: [readingEntry(ENTRY)], nextCursor: null });
    readingActions.getReadingCounts
      .mockResolvedValueOnce(readingCounts({ inbox: 1, unread: 1 }))
      .mockRejectedValueOnce(new ReadingActionError('COUNTS_FAILED', 'count query failed', 'request-counts'));
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    expect(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '收件箱 1' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: `阅读来源 ${FEED.title}` }));
    expect(screen.getByText('COUNTS_FAILED')).toBeInTheDocument();
    expect(screen.getByText('request request-counts')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '收件箱 1' })).toBeInTheDocument();
  });

  test('clears a stale count error when a reading command returns confirmed counts', async () => {
    const user = userEvent.setup();
    readingActions.listReadingEntries.mockResolvedValue({ entries: [readingEntry(ENTRY)], nextCursor: null });
    readingActions.getReadingCounts.mockRejectedValue(
      new ReadingActionError('COUNTS_FAILED', 'count query failed', 'request-counts'),
    );
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    expect(await screen.findByText('COUNTS_FAILED')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: `阅读条目 ${ENTRY.title}` }));

    expect(await screen.findByRole('button', { name: '收件箱 1' })).toBeInTheDocument();
    expect(screen.queryByText('COUNTS_FAILED')).not.toBeInTheDocument();
  });

  test('treats selecting the active reading scope as a no-op and preserves the open article', async () => {
    const user = userEvent.setup();
    readingActions.getReadingCounts.mockResolvedValue(readingCounts({ inbox: 1, unread: 1 }));
    readingActions.listReadingEntries.mockResolvedValue({ entries: [readingEntry(ENTRY)], nextCursor: null });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` }));
    expect(await screen.findByRole('heading', { level: 1, name: ENTRY.title })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '收件箱 1' }));

    expect(screen.getByRole('button', { name: `阅读条目 ${ENTRY.title}` })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: ENTRY.title })).toBeInTheDocument();
    expect(readingActions.listReadingEntries).toHaveBeenCalledTimes(1);
  });

  test('clears the opened article when switching reading scopes without auto-selecting the next range', async () => {
    const user = userEvent.setup();
    readingActions.getReadingCounts.mockResolvedValue(readingCounts({ inbox: 1, unread: 1 }));
    readingActions.listReadingEntries.mockResolvedValue({ entries: [readingEntry(ENTRY)], nextCursor: null });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` }));
    expect(screen.getByRole('heading', { level: 1, name: ENTRY.title })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '未读 0' }));

    expect(await screen.findByRole('heading', { name: '选择一篇文章开始阅读' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `阅读条目 ${ENTRY.title}` })).not.toHaveAttribute('aria-current');
  });

  test('keeps the second article pending when the first quick-open command finishes', async () => {
    const user = userEvent.setup();
    const first = deferred<{
      state: ReadingEntry['state'];
      counts: ReadingCounts;
    }>();
    const second = deferred<{
      state: ReadingEntry['state'];
      counts: ReadingCounts;
    }>();
    readingActions.listReadingEntries.mockResolvedValue({
      entries: [readingEntry(ENTRY), readingEntry(SECOND_ENTRY)],
      nextCursor: null,
    });
    readingActions.commandReadingEntry.mockImplementation((entryId: string) =>
      entryId === ENTRY.id ? first.promise : second.promise,
    );
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` }));
    await user.click(screen.getByRole('button', { name: `阅读条目 ${SECOND_ENTRY.title}` }));
    expect(screen.getByRole('heading', { level: 1, name: SECOND_ENTRY.title })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '标记已读' })).toBeDisabled();

    await act(async () => {
      first.resolve({
        state: readingState(ENTRY.id, { isRead: true, readAtMs: 10 }),
        counts: readingCounts({ inbox: 2, unread: 1 }),
      });
      await first.promise;
    });
    expect(screen.getByRole('button', { name: '标记已读' })).toBeDisabled();

    await act(async () => {
      second.resolve({
        state: readingState(SECOND_ENTRY.id, { isRead: true, readAtMs: 11 }),
        counts: readingCounts({ inbox: 2, unread: 0 }),
      });
      await second.promise;
    });
    expect(screen.getByRole('button', { name: '标记未读' })).toBeEnabled();
  });

  test('does not let an older command response overwrite newer reading counts', async () => {
    const user = userEvent.setup();
    const first = deferred<{ state: ReadingEntry['state']; counts: ReadingCounts }>();
    const second = deferred<{ state: ReadingEntry['state']; counts: ReadingCounts }>();
    readingActions.getReadingCounts
      .mockResolvedValueOnce(readingCounts({ inbox: 2, unread: 2 }))
      .mockResolvedValue(readingCounts({ inbox: 2, unread: 0 }));
    readingActions.listReadingEntries.mockResolvedValue({
      entries: [readingEntry(ENTRY), readingEntry(SECOND_ENTRY)],
      nextCursor: null,
    });
    readingActions.commandReadingEntry.mockImplementation((entryId: string) =>
      entryId === ENTRY.id ? first.promise : second.promise,
    );
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` }));
    await user.click(screen.getByRole('button', { name: `阅读条目 ${SECOND_ENTRY.title}` }));
    await act(async () => {
      second.resolve({
        state: readingState(SECOND_ENTRY.id, { isRead: true, readAtMs: 20 }),
        counts: readingCounts({ inbox: 2, unread: 0 }),
      });
      await second.promise;
    });
    expect(screen.getByRole('button', { name: '未读 0' })).toBeInTheDocument();

    await act(async () => {
      first.resolve({
        state: readingState(ENTRY.id, { isRead: true, readAtMs: 10 }),
        counts: readingCounts({ inbox: 2, unread: 1 }),
      });
      await first.promise;
    });

    await waitFor(() => expect(screen.getByRole('button', { name: '未读 0' })).toBeInTheDocument());
  });

  test('reloads the new scope after an in-flight reading command commits', async () => {
    const user = userEvent.setup();
    const command = deferred<{
      state: ReadingEntry['state'];
      counts: ReadingCounts;
    }>();
    let unreadLoads = 0;
    readingActions.getReadingCounts
      .mockResolvedValueOnce(readingCounts({ inbox: 1, unread: 1 }))
      .mockResolvedValueOnce(readingCounts({ inbox: 1, unread: 1 }))
      .mockResolvedValue(readingCounts({ inbox: 1, unread: 0 }));
    readingActions.listReadingEntries.mockImplementation((query: { scope: ReadingScope }) => {
      if (query.scope.kind !== 'unread') {
        return Promise.resolve({ entries: [readingEntry(ENTRY)], nextCursor: null });
      }
      unreadLoads += 1;
      return Promise.resolve({ entries: unreadLoads === 1 ? [readingEntry(ENTRY)] : [], nextCursor: null });
    });
    readingActions.commandReadingEntry.mockReturnValue(command.promise);
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` }));
    await user.click(await screen.findByRole('button', { name: '未读 1' }));
    expect(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` })).toBeInTheDocument();

    await act(async () => {
      command.resolve({
        state: readingState(ENTRY.id, { isRead: true, readAtMs: 10 }),
        counts: readingCounts({ inbox: 1, unread: 0 }),
      });
      await command.promise;
    });

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: `阅读条目 ${ENTRY.title}` })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole('button', { name: '未读 0' })).toBeInTheDocument();
    expect(unreadLoads).toBe(2);
  });

  test('switches a sidebar source to per-feed entries and opens article links externally', async () => {
    const user = userEvent.setup();
    readingActions.listReadingEntries.mockResolvedValue({ entries: [readingEntry(ENTRY)], nextCursor: null });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    const sourceButton = screen.getByRole('button', { name: `阅读来源 ${FEED.title}` });
    await user.click(sourceButton);
    expect(sourceButton).toHaveClass('bg-accent', 'font-medium');
    expect(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` })).toBeInTheDocument();
    expect(readingActions.listReadingEntries).toHaveBeenCalledWith({
      scope: { kind: 'feed', feedId: FEED.id },
      limit: 50,
    });

    await user.click(screen.getByRole('button', { name: `阅读条目 ${ENTRY.title}` }));
    await user.click(screen.getByRole('link', { name: 'an external link' }));
    expect(shellActions.openExternalLink).toHaveBeenCalledWith('https://example.com/original');
  });

  test('paginates global entries without replacing the current page', async () => {
    const user = userEvent.setup();
    readingActions.listReadingEntries
      .mockResolvedValueOnce({ entries: [readingEntry(ENTRY)], nextCursor: 'cursor-next' })
      .mockResolvedValueOnce({ entries: [readingEntry(SECOND_ENTRY)], nextCursor: null });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` });
    await user.click(screen.getByRole('button', { name: '加载更多' }));

    expect(await screen.findByRole('button', { name: `阅读条目 ${SECOND_ENTRY.title}` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `阅读条目 ${ENTRY.title}` })).toBeInTheDocument();
    expect(readingActions.listReadingEntries).toHaveBeenLastCalledWith({
      scope: { kind: 'inbox' },
      cursor: 'cursor-next',
      limit: 50,
    });
  });

  test('keeps an explicit row selection when loading another page', async () => {
    const user = userEvent.setup();
    readingActions.listReadingEntries
      .mockResolvedValueOnce({ entries: [readingEntry(ENTRY)], nextCursor: 'cursor-next' })
      .mockResolvedValueOnce({ entries: [readingEntry(SECOND_ENTRY)], nextCursor: null });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: '选择' }));
    const firstSelection = await screen.findByRole('checkbox', { name: `选择 ${ENTRY.title}` });
    await user.click(firstSelection);
    expect(firstSelection).toBeChecked();
    expect(screen.getByTestId('selection-action-bar-count')).toHaveTextContent('已选 1 篇');
    await user.click(firstSelection);
    expect(firstSelection).not.toBeChecked();
    expect(screen.queryByTestId('selection-action-bar-count')).not.toBeInTheDocument();
    await user.click(firstSelection);

    await user.click(screen.getByRole('button', { name: '加载更多' }));
    expect(await screen.findByRole('checkbox', { name: `选择 ${SECOND_ENTRY.title}` })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: `选择 ${ENTRY.title}` })).toBeChecked();
    expect(screen.getByTestId('selection-action-bar-count')).toHaveTextContent('已选 1 篇');
  });

  test('keeps selection and rows on batch failure, then removes only server-confirmed archived rows', async () => {
    const user = userEvent.setup();
    readingActions.listReadingEntries.mockResolvedValue({
      entries: [readingEntry(ENTRY), readingEntry(SECOND_ENTRY)],
      nextCursor: null,
    });
    readingActions.commandReadingBatch
      .mockRejectedValueOnce(new ReadingActionError('ENTRY_NOT_FOUND', 'missing entry', 'batch-failure'))
      .mockResolvedValueOnce({
        items: [
          readingState(ENTRY.id, { isRead: true, readAtMs: 700, isArchived: true, archivedAtMs: 700 }),
          readingState(SECOND_ENTRY.id, { isRead: true, readAtMs: 700, isArchived: true, archivedAtMs: 700 }),
        ],
        affectedCount: 2,
        counts: readingCounts({ archive: 2 }),
      });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: '选择' }));
    await user.click(await screen.findByRole('checkbox', { name: `选择 ${ENTRY.title}` }));
    await user.click(screen.getByRole('checkbox', { name: `选择 ${SECOND_ENTRY.title}` }));
    await user.click(screen.getByRole('button', { name: '归档' }));

    expect(await screen.findByText('request batch-failure')).toBeInTheDocument();
    expect(screen.getByTestId('selection-action-bar-count')).toHaveTextContent('已选 2 篇');
    expect(screen.getByRole('button', { name: `阅读条目 ${ENTRY.title}` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `阅读条目 ${SECOND_ENTRY.title}` })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '归档' }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: `阅读条目 ${ENTRY.title}` })).not.toBeInTheDocument(),
    );
    expect(screen.queryByRole('button', { name: `阅读条目 ${SECOND_ENTRY.title}` })).not.toBeInTheDocument();
    expect(screen.queryByTestId('selection-action-bar-count')).not.toBeInTheDocument();
    expect(readingActions.commandReadingBatch).toHaveBeenNthCalledWith(2, {
      entryIds: [ENTRY.id, SECOND_ENTRY.id],
      command: 'archive',
    });
  });

  test('drops a selected id when a confirmed single command removes that row from the current scope', async () => {
    const user = userEvent.setup();
    readingActions.listReadingEntries.mockResolvedValue({ entries: [readingEntry(ENTRY)], nextCursor: null });
    readingActions.commandReadingEntry.mockResolvedValue({
      state: readingState(ENTRY.id, { isRead: true, readAtMs: 700, isArchived: true, archivedAtMs: 700 }),
      counts: readingCounts({ archive: 1 }),
    });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: '选择' }));
    await user.click(await screen.findByRole('checkbox', { name: `选择 ${ENTRY.title}` }));
    expect(screen.getByTestId('selection-action-bar-count')).toHaveTextContent('已选 1 篇');
    await user.click(screen.getByRole('button', { name: `条目 ${ENTRY.title} 操作` }));
    await user.click(screen.getByRole('menuitem', { name: '归档' }));

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: `阅读条目 ${ENTRY.title}` })).not.toBeInTheDocument(),
    );
    expect(screen.queryByTestId('selection-action-bar-count')).not.toBeInTheDocument();
  });

  test('opens favorite, later, and archive from their real sidebar counts without exposing cross-page mark-read', async () => {
    const user = userEvent.setup();
    readingActions.getReadingCounts.mockResolvedValue(
      readingCounts({ inbox: 5, unread: 4, favorite: 3, later: 2, archive: 1 }),
    );
    readingActions.listReadingEntries.mockResolvedValue({ entries: [], nextCursor: null });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: '收藏 3' }));
    await waitFor(() =>
      expect(readingActions.listReadingEntries).toHaveBeenLastCalledWith({ scope: { kind: 'favorite' }, limit: 50 }),
    );
    expect(screen.queryByRole('button', { name: '全部标记已读' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '稍后读 2' }));
    await waitFor(() =>
      expect(readingActions.listReadingEntries).toHaveBeenLastCalledWith({ scope: { kind: 'later' }, limit: 50 }),
    );

    await user.click(screen.getByRole('button', { name: '归档 1' }));
    await waitFor(() =>
      expect(readingActions.listReadingEntries).toHaveBeenLastCalledWith({ scope: { kind: 'archive' }, limit: 50 }),
    );
    expect(screen.queryByRole('button', { name: '全部标记已读' })).not.toBeInTheDocument();
  });

  test('discards an in-flight load-more page after switching reading scopes', async () => {
    const user = userEvent.setup();
    const loadMore = deferred<{ entries: ReadingEntry[]; nextCursor: string | null }>();
    readingActions.getReadingCounts.mockResolvedValue(readingCounts({ inbox: 2, unread: 1 }));
    readingActions.listReadingEntries.mockImplementation((query: { scope: ReadingScope; cursor?: string }) => {
      if (query.cursor !== undefined) return loadMore.promise;
      if (query.scope.kind === 'unread') {
        return Promise.resolve({ entries: [readingEntry(SECOND_ENTRY)], nextCursor: null });
      }
      return Promise.resolve({ entries: [readingEntry(ENTRY)], nextCursor: 'inbox-next' });
    });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` });
    await user.click(screen.getByRole('button', { name: '加载更多' }));
    await user.click(screen.getByRole('button', { name: '未读 1' }));
    expect(await screen.findByRole('button', { name: `阅读条目 ${SECOND_ENTRY.title}` })).toBeInTheDocument();

    await act(async () => {
      loadMore.resolve({ entries: [readingEntry(ENTRY)], nextCursor: null });
      await loadMore.promise;
    });

    expect(screen.queryByRole('button', { name: `阅读条目 ${ENTRY.title}` })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: `阅读条目 ${SECOND_ENTRY.title}` })).toBeInTheDocument();
  });

  test('discards an in-flight load-more page when refresh reloads the current scope', async () => {
    const user = userEvent.setup();
    const loadMore = deferred<{ entries: ReadingEntry[]; nextCursor: string | null }>();
    let feedLoads = 0;
    readingActions.listReadingEntries.mockImplementation((query: { scope: ReadingScope; cursor?: string }) => {
      if (query.cursor !== undefined) return loadMore.promise;
      if (query.scope.kind !== 'feed') return Promise.resolve({ entries: [], nextCursor: null });
      feedLoads += 1;
      return Promise.resolve({
        entries: [readingEntry(feedLoads === 1 ? ENTRY : SECOND_ENTRY)],
        nextCursor: feedLoads === 1 ? 'feed-next' : 'refreshed-next',
      });
    });
    feedActions.refreshFeed.mockResolvedValue({
      feed: FEED,
      status: 'updated',
      checkedAtMs: FEED.lastCheckedAtMs,
      insertedEntryCount: 1,
      revisedEntryCount: 0,
      unchangedEntryCount: 0,
    });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(screen.getByRole('button', { name: `阅读来源 ${FEED.title}` }));
    await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` });
    await user.click(screen.getByRole('button', { name: '加载更多' }));
    await user.click(screen.getByRole('button', { name: '刷新来源' }));
    expect(await screen.findByRole('button', { name: `阅读条目 ${SECOND_ENTRY.title}` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '加载更多' })).toBeEnabled();

    await act(async () => {
      loadMore.resolve({ entries: [readingEntry(ENTRY)], nextCursor: null });
      await loadMore.promise;
    });

    expect(screen.queryByRole('button', { name: `阅读条目 ${ENTRY.title}` })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: `阅读条目 ${SECOND_ENTRY.title}` })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '加载更多' })).toBeEnabled();
    expect(feedLoads).toBe(2);
  });

  test('exposes entry request context and retries the real action', async () => {
    const user = userEvent.setup();
    readingActions.listReadingEntries
      .mockRejectedValueOnce(new ReadingActionError('ENTRIES_FAILED', 'database is busy', 'request-entries'))
      .mockResolvedValueOnce({ entries: [readingEntry(ENTRY)], nextCursor: null });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    expect(await screen.findByText('ENTRIES_FAILED')).toBeInTheDocument();
    expect(screen.getByText('request request-entries')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '重试读取' }));

    expect(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` })).toBeInTheDocument();
    expect(readingActions.listReadingEntries).toHaveBeenCalledTimes(2);
  });

  test('keeps all sources and needs-attention as source-management modes', async () => {
    const user = userEvent.setup();
    render(<FeedWorkspace initialFeeds={[FEED, ERROR_FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(screen.getByRole('button', { name: '全部来源 2' }));
    expect(screen.getByTestId('sources-pane')).toBeInTheDocument();
    expect(screen.getByTestId('source-detail-pane')).toHaveTextContent(FEED.url);
    expect(screen.getByTestId('source-detail-pane')).toHaveTextContent(
      `下次检查${new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(
        FEED.lastCheckedAtMs + DEFAULT_FEED_REFRESH_INTERVAL_MS,
      )}`,
    );
    expect(screen.getByRole('button', { name: `管理来源 ${FEED.title}` })).toHaveClass('bg-accent');

    await user.click(screen.getByRole('button', { name: '需要处理 1' }));
    const sourcesPane = screen.getByTestId('sources-pane');
    expect(within(sourcesPane).queryByRole('button', { name: `管理来源 ${FEED.title}` })).not.toBeInTheDocument();
    expect(within(sourcesPane).getByRole('button', { name: `管理来源 ${ERROR_FEED.title}` })).toBeInTheDocument();
    const detailPane = screen.getByTestId('source-detail-pane');
    expect(detailPane).toHaveTextContent('FEED_HTTP_ERROR');
    expect(detailPane).toHaveTextContent('最近 HTTP503');
    expect(detailPane).toHaveTextContent('连续失败2');
  });

  test('renders a missing HTTP response explicitly instead of displaying zero', async () => {
    const user = userEvent.setup();
    const noResponseFeed: Feed = { ...ERROR_FEED, lastHttpStatus: null };
    render(<FeedWorkspace initialFeeds={[noResponseFeed]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(screen.getByRole('button', { name: '全部来源 1' }));
    const detailPane = screen.getByTestId('source-detail-pane');
    expect(detailPane).toHaveTextContent('最近 HTTP无响应');
    expect(detailPane).not.toHaveTextContent('最近 HTTP0');
  });

  test('creates a subscription and loads its entries without automatically opening the first article', async () => {
    const user = userEvent.setup();
    feedActions.createFeed.mockResolvedValue({
      feed: FEED,
      status: 'updated',
      checkedAtMs: FEED.lastCheckedAtMs,
      insertedEntryCount: 1,
      revisedEntryCount: 0,
      unchangedEntryCount: 0,
    });
    readingActions.listReadingEntries
      .mockResolvedValueOnce({ entries: [], nextCursor: null })
      .mockResolvedValueOnce({ entries: [readingEntry(ENTRY)], nextCursor: null });
    render(<FeedWorkspace initialFeeds={[]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByTestId('empty-add-feed'));
    await user.type(screen.getByRole('textbox', { name: '网站或 Feed URL' }), FEED.url);
    await user.click(screen.getByRole('button', { name: '查找订阅' }));

    expect(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '选择一篇文章开始阅读' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '添加订阅' })).not.toBeInTheDocument();
    expect(toastActions.success).toHaveBeenCalledWith('已订阅 Example Feed', {
      description: '新增 1 篇条目',
    });
    expect(screen.queryByText('新增 1 篇条目')).not.toBeInTheDocument();
    expect(feedActions.discoverFeed).toHaveBeenCalledWith({ url: FEED.url });
    expect(feedActions.createFeed).toHaveBeenCalledWith({ url: FEED.url });
  });

  test('requires an explicit choice when discovery returns multiple candidates and subscribes only the selected one', async () => {
    const user = userEvent.setup();
    const candidates = [
      { url: 'https://example.com/rss.xml', title: 'Main RSS', format: 'rss' as const },
      { url: 'https://example.com/atom.xml', title: 'Full Atom', format: 'atom' as const },
      { url: 'https://example.com/feed.json', title: null, format: 'json-feed' as const },
    ];
    feedActions.discoverFeed.mockResolvedValue({ candidates });
    feedActions.createFeed.mockResolvedValue({
      feed: { ...FEED, url: candidates[1].url },
      status: 'unchanged',
      checkedAtMs: FEED.lastCheckedAtMs,
      insertedEntryCount: 0,
      revisedEntryCount: 0,
      unchangedEntryCount: 0,
    });
    render(<FeedWorkspace initialFeeds={[]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByTestId('empty-add-feed'));
    await user.type(screen.getByRole('textbox', { name: '网站或 Feed URL' }), 'https://example.com/');
    await user.click(screen.getByRole('button', { name: '查找订阅' }));

    const dialog = await screen.findByRole('dialog', { name: '添加订阅' });
    expect(within(dialog).getByText('Main RSS')).toBeInTheDocument();
    expect(within(dialog).getByText('Full Atom')).toBeInTheDocument();
    expect(within(dialog).getByText(candidates[2].url)).toBeInTheDocument();
    expect(feedActions.createFeed).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('radio', { name: /Full Atom/ }));
    await user.click(within(dialog).getByRole('button', { name: '订阅所选' }));
    expect(feedActions.createFeed).toHaveBeenCalledTimes(1);
    expect(feedActions.createFeed).toHaveBeenCalledWith({ url: candidates[1].url });
  });

  test('cancels a multiple-candidate choice without creating a subscription', async () => {
    const user = userEvent.setup();
    feedActions.discoverFeed.mockResolvedValue({
      candidates: [
        { url: 'https://example.com/rss.xml', title: 'Main RSS', format: 'rss' },
        { url: 'https://example.com/atom.xml', title: 'Full Atom', format: 'atom' },
      ],
    });
    render(<FeedWorkspace initialFeeds={[]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByTestId('empty-add-feed'));
    await user.type(screen.getByRole('textbox', { name: '网站或 Feed URL' }), 'https://example.com/');
    await user.click(screen.getByRole('button', { name: '查找订阅' }));
    const dialog = await screen.findByRole('dialog', { name: '添加订阅' });
    await user.click(within(dialog).getByRole('button', { name: '取消' }));

    expect(screen.queryByRole('dialog', { name: '添加订阅' })).not.toBeInTheDocument();
    expect(feedActions.createFeed).not.toHaveBeenCalled();
    expect(toastActions.success).not.toHaveBeenCalled();
  });

  test('keeps discovery errors visible in the dialog with request context', async () => {
    const user = userEvent.setup();
    feedActions.discoverFeed.mockRejectedValue(
      new FeedActionError(
        'FEED_DISCOVERY_NO_CANDIDATES',
        'This website does not declare a supported Feed',
        'request-discovery',
      ),
    );
    render(<FeedWorkspace initialFeeds={[]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByTestId('empty-add-feed'));
    await user.type(screen.getByRole('textbox', { name: '网站或 Feed URL' }), 'https://example.com/');
    await user.click(screen.getByRole('button', { name: '查找订阅' }));

    const dialog = await screen.findByRole('dialog', { name: '添加订阅' });
    expect(within(dialog).getByText('FEED_DISCOVERY_NO_CANDIDATES')).toBeInTheDocument();
    expect(within(dialog).getByText('request request-discovery')).toBeInTheDocument();
    expect(feedActions.createFeed).not.toHaveBeenCalled();
  });

  test('keeps creation errors visible in the dialog with request context', async () => {
    const user = userEvent.setup();
    feedActions.createFeed.mockRejectedValue(
      new FeedActionError('FEED_HTTP_ERROR', 'Upstream returned 503', 'request-create'),
    );
    render(<FeedWorkspace initialFeeds={[]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByTestId('empty-add-feed'));
    await user.type(screen.getByRole('textbox', { name: '网站或 Feed URL' }), FEED.url);
    await user.click(screen.getByRole('button', { name: '查找订阅' }));

    const dialog = await screen.findByRole('dialog', { name: '添加订阅' });
    expect(within(dialog).getByText('FEED_HTTP_ERROR')).toBeInTheDocument();
    expect(within(dialog).getByText('request request-create')).toBeInTheDocument();
  });

  test('refreshes the active feed and reloads its entries', async () => {
    const user = userEvent.setup();
    readingActions.listReadingEntries.mockResolvedValue({ entries: [readingEntry(ENTRY)], nextCursor: null });
    feedActions.refreshFeed.mockResolvedValue({
      feed: FEED,
      status: 'unchanged',
      checkedAtMs: FEED.lastCheckedAtMs,
      insertedEntryCount: 0,
      revisedEntryCount: 0,
      unchangedEntryCount: 1,
    });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);
    await user.click(screen.getByRole('button', { name: `阅读来源 ${FEED.title}` }));
    await user.click(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` }));
    await screen.findByRole('heading', { level: 1, name: ENTRY.title });

    await user.click(screen.getByRole('button', { name: '刷新来源' }));
    expect(toastActions.info).toHaveBeenCalledWith('完成检查，没有内容变化', {
      description: `检查完成于 ${new Intl.DateTimeFormat('zh-CN', {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(FEED.lastCheckedAtMs)}`,
    });
    expect(screen.queryByText('完成检查但没有新条目')).not.toBeInTheDocument();
    expect(readingActions.listReadingEntries).toHaveBeenCalledTimes(3);
    expect(screen.getByRole('heading', { level: 1, name: ENTRY.title })).toBeInTheDocument();
  });

  test('does not restore a list-owned row removed by a same-workspace reload before mark-read resolves', async () => {
    const user = userEvent.setup();
    const markRead = deferred<{ state: ReadingEntry['state']; counts: ReadingCounts }>();
    let feedLoadCount = 0;
    readingActions.listReadingEntries.mockImplementation(async ({ scope }: { scope: ReadingScope }) => {
      if (scope.kind !== 'feed') return { entries: [], nextCursor: null };
      feedLoadCount += 1;
      return { entries: feedLoadCount === 1 ? [readingEntry(ENTRY)] : [], nextCursor: null };
    });
    readingActions.commandReadingEntry.mockReturnValue(markRead.promise);
    feedActions.refreshFeed.mockResolvedValue({
      feed: FEED,
      status: 'unchanged',
      checkedAtMs: FEED.lastCheckedAtMs,
      insertedEntryCount: 0,
      revisedEntryCount: 0,
      unchangedEntryCount: 0,
    });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(screen.getByRole('button', { name: `阅读来源 ${FEED.title}` }));
    await user.click(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` }));
    await user.click(screen.getByRole('button', { name: '刷新来源' }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: `阅读条目 ${ENTRY.title}` })).not.toBeInTheDocument(),
    );

    await act(async () => {
      markRead.resolve({
        state: readingState(ENTRY.id, { isRead: true, readAtMs: 20 }),
        counts: readingCounts({ inbox: 1, unread: 0 }),
      });
      await markRead.promise;
    });

    expect(screen.queryByRole('button', { name: `阅读条目 ${ENTRY.title}` })).not.toBeInTheDocument();
    expect(within(screen.getByTestId('article-pane')).getByRole('heading', { name: ENTRY.title })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '标记未读' })).toBeEnabled();
  });

  test('retains confirmed list ownership when a same-workspace reload fails', async () => {
    const user = userEvent.setup();
    readingActions.listReadingEntries
      .mockResolvedValueOnce({ entries: [], nextCursor: null })
      .mockResolvedValueOnce({ entries: [readingEntry(ENTRY)], nextCursor: null })
      .mockRejectedValueOnce(new ReadingActionError('ENTRIES_RELOAD_FAILED', 'database busy', 'request-reload'));
    readingActions.commandReadingEntry.mockImplementation(
      async (_entryId: string, request: { command: ReadingEntryCommand['command'] }) => {
        if (request.command === 'archive') {
          return {
            state: readingState(ENTRY.id, { isRead: true, readAtMs: 20, isArchived: true, archivedAtMs: 20 }),
            counts: readingCounts({ archive: 1 }),
          };
        }
        return {
          state: readingState(ENTRY.id, { isRead: true, readAtMs: 20 }),
          counts: readingCounts({ inbox: 1 }),
        };
      },
    );
    feedActions.refreshFeed.mockResolvedValue({
      feed: FEED,
      status: 'unchanged',
      checkedAtMs: FEED.lastCheckedAtMs,
      insertedEntryCount: 0,
      revisedEntryCount: 0,
      unchangedEntryCount: 1,
    });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(screen.getByRole('button', { name: `阅读来源 ${FEED.title}` }));
    await user.click(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` }));
    await user.click(screen.getByRole('button', { name: '刷新来源' }));
    expect(await screen.findByText('ENTRIES_RELOAD_FAILED')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '归档' }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: `阅读条目 ${ENTRY.title}` })).not.toBeInTheDocument(),
    );
    await user.click(screen.getByRole('button', { name: '取消归档' }));

    expect(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` })).toBeInTheDocument();
    expect(within(screen.getByTestId('article-pane')).getByRole('heading', { name: ENTRY.title })).toBeInTheDocument();
  });

  test('reports Feed success with a visible partial-success error when Rule evaluation cannot be enqueued', async () => {
    const user = userEvent.setup();
    readingActions.listReadingEntries.mockResolvedValue({ entries: [readingEntry(ENTRY)], nextCursor: null });
    feedActions.refreshFeed.mockResolvedValue({
      feed: FEED,
      status: 'updated',
      checkedAtMs: FEED.lastCheckedAtMs,
      insertedEntryCount: 1,
      revisedEntryCount: 0,
      unchangedEntryCount: 0,
      ruleEvaluationStatus: 'failed-to-enqueue',
    });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(screen.getByRole('button', { name: `阅读来源 ${FEED.title}` }));
    await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` });
    await user.click(screen.getByRole('button', { name: '刷新来源' }));

    expect(await screen.findByText('内容已保存，但规则评估未入队')).toBeInTheDocument();
    expect(screen.getByText(/文章内容已经提交/)).toBeInTheDocument();
    expect(toastActions.success).toHaveBeenCalledWith('新增 1 篇条目', {
      description: expect.stringContaining('规则评估未入队'),
    });
  });

  test('keeps the opened article when the list reload after refresh fails', async () => {
    const user = userEvent.setup();
    readingActions.listReadingEntries
      .mockResolvedValueOnce({ entries: [readingEntry(ENTRY)], nextCursor: null })
      .mockResolvedValueOnce({ entries: [readingEntry(ENTRY)], nextCursor: null })
      .mockRejectedValueOnce(new ReadingActionError('ENTRIES_RELOAD_FAILED', 'database busy', 'request-reload'));
    feedActions.refreshFeed.mockResolvedValue({
      feed: FEED,
      status: 'unchanged',
      checkedAtMs: FEED.lastCheckedAtMs,
      insertedEntryCount: 0,
      revisedEntryCount: 0,
      unchangedEntryCount: 1,
    });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(screen.getByRole('button', { name: `阅读来源 ${FEED.title}` }));
    await user.click(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` }));
    await user.click(screen.getByRole('button', { name: '刷新来源' }));

    expect(await screen.findByText('ENTRIES_RELOAD_FAILED')).toBeInTheDocument();
    expect(screen.getByText('request request-reload')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: ENTRY.title })).toBeInTheDocument();
  });

  test('mounts the real revision history dialog from the opened article topbar', async () => {
    const user = userEvent.setup();
    const currentRevision = {
      id: 'revision-1',
      entryId: ENTRY.id,
      sequenceNo: 1,
      sourceKind: 'feed' as const,
      sourceUpdatedAtMs: ENTRY.updatedAtMs,
      discoveredAtMs: ENTRY.createdAtMs,
      isCurrent: true,
    };
    readingActions.listReadingEntries.mockResolvedValue({ entries: [readingEntry(ENTRY)], nextCursor: null });
    revisionActions.listEntryRevisions.mockResolvedValue({
      revisions: [currentRevision],
      nextCursor: null,
    });
    revisionActions.getEntryRevision.mockResolvedValue({
      revision: {
        ...currentRevision,
        url: ENTRY.url,
        title: ENTRY.title,
        author: ENTRY.author,
        summary: ENTRY.summary,
        bodyText: 'body',
        publishedAtMs: ENTRY.publishedAtMs,
        updatedAtMs: ENTRY.updatedAtMs,
      },
      previousRevisionId: null,
      diff: [],
    });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(screen.getByRole('button', { name: `阅读来源 ${FEED.title}` }));
    await user.click(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` }));
    expect(revisionActions.listEntryRevisions).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: '查看修订历史' }));

    expect(await screen.findByRole('dialog', { name: '修订历史' })).toBeVisible();
    await waitFor(() =>
      expect(revisionActions.listEntryRevisions).toHaveBeenCalledWith(ENTRY.id, {
        limit: 20,
      }),
    );
    expect(await screen.findByRole('button', { name: '查看版本 1' })).toBeVisible();
    expect(revisionActions.getEntryRevision).toHaveBeenCalledWith(ENTRY.id, currentRevision.id);
  });

  test.each([
    ['updated', 2, 0, 0, '新增 2 篇条目', 'success'],
    ['updated', 0, 1, 0, '修订 1 篇条目', 'success'],
    ['updated', 2, 1, 0, '新增 2 篇条目，修订 1 篇条目', 'success'],
    ['unchanged', 0, 0, 1, '完成检查，没有内容变化', 'info'],
    ['not-modified', 0, 0, 0, '服务器确认没有更新', 'info'],
  ] as const)(
    'shows the real %s refresh result for inserted=%i revised=%i in a transient toast',
    async (status, insertedCount, revisedCount, unchangedCount, title, toastKind) => {
      const user = userEvent.setup();
      feedActions.refreshFeed.mockResolvedValue({
        feed: { ...FEED, lastHttpStatus: status === 'not-modified' ? 304 : 200 },
        status,
        checkedAtMs: FEED.lastCheckedAtMs,
        insertedEntryCount: insertedCount,
        revisedEntryCount: revisedCount,
        unchangedEntryCount: unchangedCount,
      });
      render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);
      await user.click(screen.getByRole('button', { name: '全部来源 1' }));
      await user.click(within(screen.getByTestId('source-detail-pane')).getByRole('button', { name: '刷新来源' }));

      expect(toastActions[toastKind]).toHaveBeenCalledWith(title, {
        description: `检查完成于 ${new Intl.DateTimeFormat('zh-CN', {
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(FEED.lastCheckedAtMs)}`,
      });
    },
  );

  test('keeps sidecar lifecycle failures separate from reading content', () => {
    render(
      <FeedWorkspace
        initialFeeds={[]}
        initialStatus={{
          status: 'failed',
          error: { stage: 'migration', message: 'database migration failed', exitCode: 1 },
        }}
        metadata={metadata}
      />,
    );

    expect(screen.getByRole('heading', { level: 1, name: '本地服务启动失败' })).toBeInTheDocument();
    expect(screen.getByText('database migration failed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '添加订阅' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '搜索全部文章' })).toBeDisabled();
  });

  test('shows an initial source-list error without collapsing the workspace', async () => {
    vi.useFakeTimers();
    const { unmount } = render(
      <FeedWorkspace
        initialFeeds={[]}
        initialMonitorError={{
          kind: 'feed-list',
          title: '无法读取来源列表',
          message: 'list feeds request failed',
        }}
        initialStatus={{ status: 'ready' }}
        metadata={metadata}
      />,
    );

    try {
      expect(screen.getByText('无法读取来源列表')).toBeInTheDocument();
      expect(screen.getByText('list feeds request failed')).toBeInTheDocument();
      expect(screen.getByTestId('app-titlebar')).toBeInTheDocument();
      expect(screen.getByTestId('entries-pane')).toBeInTheDocument();
      expect(screen.getByTestId('article-pane')).toBeInTheDocument();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });

      expect(feedActions.getLocalServiceStatus).toHaveBeenCalledTimes(1);
      expect(screen.getByText('无法读取来源列表')).toBeInTheDocument();
      expect(screen.getByText('list feeds request failed')).toBeInTheDocument();
    } finally {
      unmount();
      vi.useRealTimers();
    }
  });

  test('keeps folder disclosure independent from recursive reading selection', async () => {
    const user = userEvent.setup();
    readingActions.getReadingScopeUnreadCount.mockImplementation(async (scope: ReadingScope) =>
      scope.kind === 'folder' && scope.folderId === ROOT_FOLDER.id ? 2 : 1,
    );
    readingActions.listReadingEntries.mockImplementation(async ({ scope }: { scope: ReadingScope }) => ({
      entries: scope.kind === 'folder' ? [readingEntry(ENTRY)] : [],
      nextCursor: null,
    }));
    render(
      <FeedWorkspace
        initialFeeds={[ROOT_FEED, TECH_FEED, NEWS_FEED]}
        initialFolders={[ROOT_FOLDER, CHILD_FOLDER]}
        initialStatus={{ status: 'ready' }}
        metadata={metadata}
      />,
    );

    const disclosure = screen.getByRole('button', { name: '收起文件夹 Tech' });
    expect(await screen.findByRole('button', { name: '阅读文件夹 Tech 2' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: '阅读文件夹 News 1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `阅读来源 ${ROOT_FEED.title}` })).toBeInTheDocument();

    await user.click(disclosure);
    expect(screen.queryByRole('button', { name: '阅读文件夹 News 1' })).not.toBeInTheDocument();
    expect(readingActions.listReadingEntries).not.toHaveBeenCalledWith({
      scope: { kind: 'folder', folderId: ROOT_FOLDER.id },
      limit: 50,
    });

    await user.click(screen.getByRole('button', { name: '阅读文件夹 Tech 2' }));
    expect(await screen.findByRole('heading', { name: 'Tech' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` })).toBeInTheDocument();
    expect(readingActions.listReadingEntries).toHaveBeenCalledWith({
      scope: { kind: 'folder', folderId: ROOT_FOLDER.id },
      limit: 50,
    });
    expect(disclosure).toHaveAttribute('aria-expanded', 'false');
  });

  test('keeps a failed folder delete dialog open with server blocking counts and the confirmed tree unchanged', async () => {
    const user = userEvent.setup();
    folderActions.deleteFolder.mockRejectedValue(
      new FolderActionError('FOLDER_NOT_EMPTY', 'Folder is not empty', 'folder-delete', 1, 1),
    );
    render(
      <FeedWorkspace
        initialFeeds={[TECH_FEED]}
        initialFolders={[ROOT_FOLDER, CHILD_FOLDER]}
        initialStatus={{ status: 'ready' }}
        metadata={metadata}
      />,
    );

    await user.click(screen.getByRole('button', { name: '文件夹 Tech 操作' }));
    await user.click(await screen.findByRole('menuitem', { name: '删除文件夹' }));
    const dialog = screen.getByRole('dialog', { name: '删除文件夹 Tech' });
    await user.click(within(dialog).getByRole('button', { name: '删除文件夹' }));

    expect(await within(dialog).findByText('FOLDER_NOT_EMPTY')).toBeInTheDocument();
    expect(within(dialog).getByText('直接来源 1 个，直接子文件夹 1 个')).toBeInTheDocument();
    expect(within(dialog).getByText('request folder-delete')).toBeInTheDocument();
    expect(screen.getByTestId('app-sidebar')).toHaveTextContent('Tech');
    expect(folderActions.listFolders).not.toHaveBeenCalled();
  });

  test('creates a root folder and reloads folders, feeds, counts, and recursive folder counts from server facts', async () => {
    const user = userEvent.setup();
    const CREATED = { ...ROOT_FOLDER, id: 'folder-created', name: 'Created' };
    folderActions.createFolder.mockResolvedValue(CREATED);
    folderActions.listFolders.mockResolvedValue([CREATED]);
    feedActions.listFeeds.mockResolvedValue([FEED]);
    readingActions.getReadingCounts.mockResolvedValue(readingCounts({ inbox: 1, unread: 1 }));
    readingActions.getReadingScopeUnreadCount.mockResolvedValue(1);
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(screen.getByRole('button', { name: '新建根文件夹' }));
    const dialog = screen.getByRole('dialog', { name: '新建文件夹' });
    await user.type(within(dialog).getByRole('textbox', { name: '文件夹名称' }), 'Created');
    await user.click(within(dialog).getByRole('button', { name: '创建文件夹' }));

    expect(folderActions.createFolder).toHaveBeenCalledWith({ parentId: null, name: 'Created' });
    expect(await screen.findByRole('button', { name: '阅读文件夹 Created 1' })).toBeInTheDocument();
    expect(folderActions.listFolders).toHaveBeenCalled();
    expect(feedActions.listFeeds).toHaveBeenCalled();
    expect(readingActions.getReadingCounts).toHaveBeenCalled();
  });

  test('keeps confirmed folder facts when a successful mutation is followed by a partial reload failure', async () => {
    const user = userEvent.setup();
    const CREATED = { ...ROOT_FOLDER, id: 'folder-created', name: 'Created' };
    folderActions.createFolder.mockResolvedValue(CREATED);
    folderActions.listFolders.mockRejectedValue(new Error('folder reload failed'));
    feedActions.listFeeds.mockResolvedValue([TECH_FEED]);
    render(
      <FeedWorkspace
        initialFeeds={[TECH_FEED]}
        initialFolders={[ROOT_FOLDER]}
        initialStatus={{ status: 'ready' }}
        metadata={metadata}
      />,
    );

    await user.click(screen.getByRole('button', { name: '新建根文件夹' }));
    const dialog = screen.getByRole('dialog', { name: '新建文件夹' });
    await user.type(within(dialog).getByRole('textbox', { name: '文件夹名称' }), 'Created');
    await user.click(within(dialog).getByRole('button', { name: '创建文件夹' }));

    expect(await screen.findByText('folder reload failed')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '新建文件夹' })).not.toBeInTheDocument();
    expect(screen.getByTestId('app-sidebar')).toHaveTextContent(ROOT_FOLDER.name);
    expect(screen.getByTestId('app-sidebar')).not.toHaveTextContent(CREATED.name);
    expect(toastActions.info).toHaveBeenCalledWith('文件夹已创建，部分数据刷新失败', {
      description: '操作已由本地服务确认；界面保留最后确认的数据，并显示刷新错误。',
    });
    expect(toastActions.success).not.toHaveBeenCalledWith('文件夹已创建', expect.anything());
  });

  test('renames and moves folders through menu dialogs, then reloads server facts', async () => {
    const user = userEvent.setup();
    folderActions.renameFolder.mockResolvedValue({ ...CHILD_FOLDER, name: 'Renamed' });
    folderActions.moveFolder.mockResolvedValue({ ...CHILD_FOLDER, parentId: null, name: 'Renamed' });
    folderActions.listFolders
      .mockResolvedValueOnce([ROOT_FOLDER, { ...CHILD_FOLDER, name: 'Renamed' }])
      .mockResolvedValueOnce([ROOT_FOLDER, { ...CHILD_FOLDER, parentId: null, name: 'Renamed' }]);
    feedActions.listFeeds.mockResolvedValue([NEWS_FEED]);
    render(
      <FeedWorkspace
        initialFeeds={[NEWS_FEED]}
        initialFolders={[ROOT_FOLDER, CHILD_FOLDER]}
        initialStatus={{ status: 'ready' }}
        metadata={metadata}
      />,
    );

    await user.click(screen.getByRole('button', { name: '文件夹 News 操作' }));
    await user.click(await screen.findByRole('menuitem', { name: '重命名文件夹' }));
    const renameDialog = screen.getByRole('dialog', { name: '重命名文件夹 News' });
    const nameInput = within(renameDialog).getByRole('textbox', { name: '文件夹名称' });
    await user.clear(nameInput);
    await user.type(nameInput, 'Renamed');
    await user.click(within(renameDialog).getByRole('button', { name: '保存名称' }));
    expect(folderActions.renameFolder).toHaveBeenCalledWith({ folderId: CHILD_FOLDER.id, name: 'Renamed' });

    await user.click(await screen.findByRole('button', { name: '文件夹 Renamed 操作' }));
    await user.click(await screen.findByRole('menuitem', { name: '移动文件夹' }));
    const moveDialog = screen.getByRole('dialog', { name: '移动文件夹 Renamed' });
    await user.click(within(moveDialog).getByRole('combobox', { name: '目标文件夹' }));
    await user.click(await screen.findByRole('option', { name: '根级' }));
    await user.click(within(moveDialog).getByRole('button', { name: '移动文件夹' }));
    expect(folderActions.moveFolder).toHaveBeenCalledWith({ folderId: CHILD_FOLDER.id, parentId: null });
    expect(folderActions.listFolders).toHaveBeenCalledTimes(2);
  });

  test('moves one source back to root and keeps source management selected after fact reload', async () => {
    const user = userEvent.setup();
    folderActions.moveFeedToFolder.mockResolvedValue({ feedId: TECH_FEED.id, folderId: null });
    folderActions.listFolders.mockResolvedValue([ROOT_FOLDER]);
    feedActions.listFeeds.mockResolvedValue([{ ...TECH_FEED, folderId: null }]);
    render(
      <FeedWorkspace
        initialFeeds={[TECH_FEED]}
        initialFolders={[ROOT_FOLDER]}
        initialStatus={{ status: 'ready' }}
        metadata={metadata}
      />,
    );

    await user.click(screen.getByRole('button', { name: '全部来源 1' }));
    await user.click(screen.getByRole('button', { name: '移动来源' }));
    const dialog = screen.getByRole('dialog', { name: `移动来源 ${TECH_FEED.title}` });
    await user.click(within(dialog).getByRole('combobox', { name: '目标文件夹' }));
    await user.click(await screen.findByRole('option', { name: '根级' }));
    await user.click(within(dialog).getByRole('button', { name: '移动来源' }));

    expect(folderActions.moveFeedToFolder).toHaveBeenCalledWith({ feedId: TECH_FEED.id, folderId: null });
    expect(screen.getByTestId('sources-pane')).toHaveTextContent(TECH_FEED.title);
  });

  test('renders the compact source tree and moves an uncategorized source into a folder by drop', async () => {
    folderActions.moveFeedToFolder.mockResolvedValue({ feedId: FEED.id, folderId: ROOT_FOLDER.id });
    folderActions.listFolders.mockResolvedValue([ROOT_FOLDER]);
    feedActions.listFeeds.mockResolvedValue([{ ...FEED, folderId: ROOT_FOLDER.id }]);
    render(
      <FeedWorkspace
        initialFeeds={[FEED]}
        initialFolders={[ROOT_FOLDER]}
        initialStatus={{ status: 'ready' }}
        metadata={metadata}
      />,
    );

    const tree = screen.getByTestId('source-tree');
    expect(within(tree).getByText('未分类')).toBeInTheDocument();
    expect(within(tree).getByText('拖拽订阅到此处')).toBeInTheDocument();
    const source = within(tree).getByRole('button', { name: `阅读来源 ${FEED.title}` });
    const folderTarget = within(tree).getByTestId(`folder-tree-row-${ROOT_FOLDER.id}`);
    const dataTransfer = {
      dropEffect: 'none',
      effectAllowed: 'none',
      getData: vi.fn(() => FEED.id),
      setData: vi.fn(),
    };

    fireEvent.dragStart(source, { dataTransfer });
    fireEvent.dragEnter(folderTarget, { dataTransfer });
    expect(folderTarget).toHaveAttribute('data-drop-target', 'true');
    fireEvent.drop(folderTarget, { dataTransfer });

    await waitFor(() =>
      expect(folderActions.moveFeedToFolder).toHaveBeenCalledWith({ feedId: FEED.id, folderId: ROOT_FOLDER.id }),
    );
    expect(folderActions.listFolders).toHaveBeenCalled();
    expect(feedActions.listFeeds).toHaveBeenCalled();
    await waitFor(() =>
      expect(within(screen.getByTestId(`folder-tree-children-${ROOT_FOLDER.id}`)).getByText(FEED.title)).toBeVisible(),
    );
  });

  test('previews and commits mark-all-read for the exact recursive folder scope', async () => {
    const user = userEvent.setup();
    readingActions.getReadingScopeUnreadCount.mockResolvedValue(2);
    readingActions.previewReadingScopeCommand.mockResolvedValue(2);
    readingActions.commandReadingScope.mockResolvedValue({
      affectedCount: 2,
      counts: readingCounts({ inbox: 2, unread: 0 }),
    });
    render(
      <FeedWorkspace
        initialFeeds={[TECH_FEED, NEWS_FEED]}
        initialFolders={[ROOT_FOLDER, CHILD_FOLDER]}
        initialStatus={{ status: 'ready' }}
        metadata={metadata}
      />,
    );

    await user.click(await screen.findByRole('button', { name: '阅读文件夹 Tech 2' }));
    await user.click(await screen.findByRole('button', { name: '全部标记已读' }));
    const dialog = await screen.findByRole('dialog', { name: '确认全部标记已读' });
    expect(within(dialog).getByText('将标记 2 篇未读文章')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: '确认标记 2 篇' }));

    const request = { scope: { kind: 'folder', folderId: ROOT_FOLDER.id }, command: 'mark-read' };
    expect(readingActions.previewReadingScopeCommand).toHaveBeenCalledWith(request);
    expect(readingActions.commandReadingScope).toHaveBeenCalledWith(request);
    expect(toastActions.success).toHaveBeenCalledWith('已标记 2 篇为已读', expect.anything());
  });

  test('preserves inbox mark-all-read and reports the actual committed count', async () => {
    const user = userEvent.setup();
    readingActions.getReadingCounts.mockResolvedValue(readingCounts({ inbox: 4, unread: 2 }));
    readingActions.previewReadingScopeCommand.mockResolvedValue(2);
    readingActions.commandReadingScope.mockResolvedValue({
      affectedCount: 1,
      counts: readingCounts({ inbox: 4, unread: 1 }),
    });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: '全部标记已读' }));
    const dialog = await screen.findByRole('dialog', { name: '确认全部标记已读' });
    expect(within(dialog).getByText('将标记 2 篇未读文章')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: '确认标记 2 篇' }));

    const request = { scope: { kind: 'inbox' }, command: 'mark-read' };
    expect(readingActions.previewReadingScopeCommand).toHaveBeenCalledWith(request);
    expect(readingActions.commandReadingScope).toHaveBeenCalledWith(request);
    expect(toastActions.success).toHaveBeenCalledWith('已标记 1 篇为已读', expect.anything());
  });

  test('cancels mark-all-read after preview without committing a scope command', async () => {
    const user = userEvent.setup();
    readingActions.getReadingCounts.mockResolvedValue(readingCounts({ inbox: 2, unread: 1 }));
    readingActions.previewReadingScopeCommand.mockResolvedValue(1);
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: '全部标记已读' }));
    const dialog = await screen.findByRole('dialog', { name: '确认全部标记已读' });
    await user.click(within(dialog).getByRole('button', { name: '取消' }));

    expect(screen.queryByRole('dialog', { name: '确认全部标记已读' })).not.toBeInTheDocument();
    expect(readingActions.previewReadingScopeCommand).toHaveBeenCalledWith({
      scope: { kind: 'inbox' },
      command: 'mark-read',
    });
    expect(readingActions.commandReadingScope).not.toHaveBeenCalled();
  });

  test('refreshes recursive folder unread counts after a confirmed single-entry command', async () => {
    const user = userEvent.setup();
    const folderEntry = { ...ENTRY, feedId: TECH_FEED.id };
    let folderCountCalls = 0;
    readingActions.getReadingScopeUnreadCount.mockImplementation(async (scope: ReadingScope) => {
      if (scope.kind !== 'folder') return 0;
      folderCountCalls += 1;
      return folderCountCalls === 1 ? 2 : 1;
    });
    readingActions.listReadingEntries.mockImplementation(async ({ scope }: { scope: ReadingScope }) => ({
      entries: scope.kind === 'folder' ? [readingEntry(folderEntry)] : [],
      nextCursor: null,
    }));
    render(
      <FeedWorkspace
        initialFeeds={[TECH_FEED]}
        initialFolders={[ROOT_FOLDER]}
        initialStatus={{ status: 'ready' }}
        metadata={metadata}
      />,
    );

    await user.click(await screen.findByRole('button', { name: '阅读文件夹 Tech 2' }));
    await user.click(await screen.findByRole('button', { name: `阅读条目 ${folderEntry.title}` }));

    expect(await screen.findByRole('button', { name: '阅读文件夹 Tech 1' })).toBeInTheDocument();
    expect(readingActions.commandReadingEntry).toHaveBeenCalledWith(folderEntry.id, { command: 'mark-read' });
    expect(
      readingActions.getReadingScopeUnreadCount.mock.calls.filter(([scope]) => scope.kind === 'folder'),
    ).toHaveLength(2);
  });

  test('shows each source unread count instead of its total and retains the confirmed count when refresh fails', async () => {
    const user = userEvent.setup();
    const feedWithMoreSavedEntries = { ...FEED, entryCount: 9 };
    let feedCountCalls = 0;
    readingActions.getReadingScopeUnreadCount.mockImplementation(async (scope: ReadingScope) => {
      if (scope.kind !== 'feed') return 0;
      feedCountCalls += 1;
      if (feedCountCalls === 1) return 2;
      throw new ReadingActionError('COUNTS_FAILED', 'feed unread query failed', 'feed-unread-count');
    });
    readingActions.listReadingEntries.mockResolvedValue({ entries: [readingEntry(ENTRY)], nextCursor: null });
    render(
      <FeedWorkspace
        initialFeeds={[feedWithMoreSavedEntries]}
        initialStatus={{ status: 'ready' }}
        metadata={metadata}
      />,
    );

    const feedButton = screen.getByRole('button', { name: `阅读来源 ${FEED.title}` });
    await waitFor(() => expect(within(feedButton).getByText('2')).toBeInTheDocument());
    expect(within(feedButton).queryByText('9')).not.toBeInTheDocument();

    await user.click(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` }));

    expect(await screen.findByText('无法刷新来源未读数')).toBeInTheDocument();
    expect(screen.getByText('COUNTS_FAILED: feed unread query failed')).toBeInTheDocument();
    expect(screen.getByText('request feed-unread-count')).toBeInTheDocument();
    expect(within(feedButton).getByText('2')).toBeInTheDocument();
  });

  test('ignores an older folder-count response after a command starts a newer refresh', async () => {
    const user = userEvent.setup();
    const folderEntry = { ...ENTRY, feedId: TECH_FEED.id };
    const staleCount = deferred<number>();
    let folderCountCalls = 0;
    readingActions.getReadingScopeUnreadCount.mockImplementation((scope: ReadingScope) => {
      if (scope.kind !== 'folder') return Promise.resolve(0);
      folderCountCalls += 1;
      return folderCountCalls === 1 ? staleCount.promise : Promise.resolve(1);
    });
    readingActions.listReadingEntries.mockImplementation(async ({ scope }: { scope: ReadingScope }) => ({
      entries: scope.kind === 'folder' ? [readingEntry(folderEntry)] : [],
      nextCursor: null,
    }));
    render(
      <FeedWorkspace
        initialFeeds={[TECH_FEED]}
        initialFolders={[ROOT_FOLDER]}
        initialStatus={{ status: 'ready' }}
        metadata={metadata}
      />,
    );

    await user.click(screen.getByRole('button', { name: '阅读文件夹 Tech —' }));
    await user.click(await screen.findByRole('button', { name: `阅读条目 ${folderEntry.title}` }));
    expect(await screen.findByRole('button', { name: '阅读文件夹 Tech 1' })).toBeInTheDocument();

    await act(async () => {
      staleCount.resolve(9);
      await staleCount.promise;
    });
    expect(screen.getByRole('button', { name: '阅读文件夹 Tech 1' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '阅读文件夹 Tech 9' })).not.toBeInTheDocument();
  });

  test('previews local OPML counts and item issues, then cancels the exact pending session', async () => {
    const user = userEvent.setup();
    opmlActions.selectOpmlImportFile.mockResolvedValue({
      status: 'selected',
      session: { sessionId: 'session-preview', fileName: 'subscriptions.opml', preview: OPML_PREVIEW },
    });
    opmlActions.cancelOpmlImport.mockResolvedValue({ status: 'canceled' });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(screen.getByRole('button', { name: '全部来源 1' }));
    await selectDataMenuItem(user, '导入 OPML');

    const dialog = await screen.findByRole('dialog', { name: '导入 OPML 预览' });
    expect(within(dialog).getByText('subscriptions.opml')).toBeInTheDocument();
    expect(within(dialog).getByText('2 个文件夹')).toBeInTheDocument();
    expect(within(dialog).getByText('3 个订阅')).toBeInTheDocument();
    expect(within(dialog).getByText('预计新增 1')).toBeInTheDocument();
    expect(within(dialog).getByText('已存在 1')).toBeInTheDocument();
    expect(within(dialog).getByText('无效 1')).toBeInTheDocument();
    expect(within(within(dialog).getByLabelText('文件夹层级')).getByText('Tech / News')).toBeInTheDocument();
    expect(within(dialog).getByText('INVALID_FEED_URL')).toBeInTheDocument();
    expect(opmlActions.confirmOpmlImport).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: '取消导入' }));
    expect(opmlActions.cancelOpmlImport).toHaveBeenCalledWith('session-preview');
    expect(screen.queryByRole('dialog', { name: '导入 OPML 预览' })).not.toBeInTheDocument();

    await selectDataMenuItem(user, '导出 OPML');
    expect(opmlActions.exportOpmlToFile).toHaveBeenCalledTimes(1);
    expect(toastActions.success).not.toHaveBeenCalledWith(expect.stringContaining('已导出'), expect.anything());

    opmlActions.exportOpmlToFile.mockResolvedValueOnce({ status: 'saved', fileName: 'subscriptions.opml' });
    await selectDataMenuItem(user, '导出 OPML');
    expect(toastActions.success).toHaveBeenCalledWith('已导出 subscriptions.opml', {
      description: 'OPML 文件已完整保存。',
    });

    opmlActions.exportOpmlToFile.mockRejectedValueOnce(new Error('disk full'));
    await selectDataMenuItem(user, '导出 OPML');
    expect(await screen.findByText('disk full')).toBeInTheDocument();
  });

  test('previews four reading-data categories and unmatched details, then cancels the opaque session', async () => {
    const user = userEvent.setup();
    const preview = {
      summary: { matchedCount: 2, changedCount: 1, unchangedCount: 1, unmatchedCount: 2 },
      entries: [
        {
          identity: { feedUrl: 'https://example.com/feed.xml', sourceKey: 'changed' },
          status: 'changed' as const,
        },
        {
          identity: { feedUrl: 'https://example.com/feed.xml', sourceKey: 'same' },
          status: 'unchanged' as const,
        },
        {
          identity: { feedUrl: 'https://missing.example/feed', sourceKey: 'missing-entry' },
          status: 'unmatched' as const,
        },
      ],
      scopePositions: [
        {
          scope: { kind: 'folder' as const, folderPath: ['Missing'] },
          anchorIdentity: null,
          status: 'unmatched-scope' as const,
        },
      ],
    };
    readingDataActions.selectReadingDataImportFile.mockResolvedValue({
      status: 'selected',
      session: { sessionId: 'reading-preview', fileName: 'reading.json', preview },
    });
    readingDataActions.cancelReadingDataImport.mockResolvedValue({ status: 'canceled' });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(screen.getByRole('button', { name: '全部来源 1' }));
    await selectDataMenuItem(user, '恢复阅读数据');
    const dialog = await screen.findByRole('dialog', { name: '恢复阅读数据预览' });
    expect(within(dialog).getByText('reading.json')).toBeInTheDocument();
    expect(within(dialog).getByText('匹配 2')).toBeInTheDocument();
    expect(within(dialog).getByText('将改变 1')).toBeInTheDocument();
    expect(within(dialog).getByText('不变 1')).toBeInTheDocument();
    expect(within(dialog).getByText('无法匹配 2')).toBeInTheDocument();
    expect(within(dialog).getByText(/missing-entry/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Missing/)).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: '取消恢复' }));
    expect(readingDataActions.cancelReadingDataImport).toHaveBeenCalledWith('reading-preview');
  });

  test('locks reading-data confirm, keeps failed sessions retryable, and reports only saved file names', async () => {
    const user = userEvent.setup();
    const preview = {
      summary: { matchedCount: 1, changedCount: 1, unchangedCount: 0, unmatchedCount: 0 },
      entries: [
        {
          identity: { feedUrl: 'https://example.com/feed.xml', sourceKey: 'changed' },
          status: 'changed' as const,
        },
      ],
      scopePositions: [],
    };
    readingDataActions.selectReadingDataImportFile.mockResolvedValue({
      status: 'selected',
      session: { sessionId: 'reading-retry', fileName: 'reading.json', preview },
    });
    let resolveRestore: ((value: typeof preview) => void) | undefined;
    readingDataActions.confirmReadingDataImport
      .mockRejectedValueOnce(new ReadingDataActionError('RESTORE_FAILED', 'transaction failed', 'request-restore'))
      .mockImplementationOnce(
        () =>
          new Promise<typeof preview>((resolve) => {
            resolveRestore = resolve;
          }),
      );
    readingDataActions.exportReadingDataToFile
      .mockResolvedValueOnce({ status: 'canceled' })
      .mockResolvedValueOnce({ status: 'saved', fileName: 'reading-backup.json' });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(screen.getByRole('button', { name: '全部来源 1' }));
    await selectDataMenuItem(user, '恢复阅读数据');
    await user.click(await screen.findByRole('button', { name: '确认恢复' }));
    expect(await screen.findByText('transaction failed')).toBeInTheDocument();
    expect(screen.getByText(/request-restore/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '确认恢复' }));

    expect(await screen.findByRole('dialog', { name: '正在恢复阅读数据' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: '正在恢复阅读数据' })).toBeInTheDocument();

    await act(async () => {
      resolveRestore?.(preview);
    });

    expect(await screen.findByRole('dialog', { name: '阅读数据恢复结果' })).toBeInTheDocument();
    expect(readingDataActions.confirmReadingDataImport).toHaveBeenCalledTimes(2);

    await user.click(screen.getByRole('button', { name: '完成' }));
    const successCallsBeforeCanceledExport = toastActions.success.mock.calls.length;
    await selectDataMenuItem(user, '导出阅读数据');
    expect(toastActions.success).toHaveBeenCalledTimes(successCallsBeforeCanceledExport);
    await selectDataMenuItem(user, '导出阅读数据');
    expect(toastActions.success).toHaveBeenCalledWith('已导出阅读数据 reading-backup.json', {
      description: '阅读状态与位置备份已完整保存。',
    });
  });

  test('allows confirming an OPML preview that contains only empty folder paths', async () => {
    const user = userEvent.setup();
    const folderOnlyPreview = {
      summary: { folderCount: 2, subscriptionCount: 0, candidateCount: 0, duplicateCount: 0, invalidCount: 0 },
      folderPaths: [['Empty'], ['Empty', 'Nested']],
      items: [],
    };
    opmlActions.selectOpmlImportFile.mockResolvedValue({
      status: 'selected',
      session: { sessionId: 'folder-only', fileName: 'folders.opml', preview: folderOnlyPreview },
    });
    opmlActions.confirmOpmlImport.mockResolvedValue({
      summary: { createdCount: 0, duplicateCount: 0, failedCount: 0 },
      folderPaths: folderOnlyPreview.folderPaths,
      items: [],
    });
    folderActions.listFolders.mockResolvedValue([
      { id: 'empty', parentId: null, name: 'Empty', createdAtMs: 1 },
      { id: 'nested', parentId: 'empty', name: 'Nested', createdAtMs: 2 },
    ]);
    render(<FeedWorkspace initialFeeds={[]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(screen.getByRole('button', { name: '全部来源 0' }));
    await selectDataMenuItem(user, '导入 OPML');
    const dialog = await screen.findByRole('dialog', { name: '导入 OPML 预览' });
    expect(within(dialog).getByText('文档中没有订阅项目。')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: '确认导入' })).toBeEnabled();
    await user.click(within(dialog).getByRole('button', { name: '确认导入' }));

    expect(opmlActions.confirmOpmlImport).toHaveBeenCalledWith('folder-only');
    expect(await screen.findByRole('dialog', { name: 'OPML 导入结果' })).toBeInTheDocument();
  });

  test('locks the import dialog while confirming, shows the real mixed result, and reloads feeds and folders', async () => {
    const user = userEvent.setup();
    let resolveImport!: (value: unknown) => void;
    opmlActions.selectOpmlImportFile.mockResolvedValue({
      status: 'selected',
      session: { sessionId: 'session-import', fileName: 'subscriptions.opml', preview: OPML_PREVIEW },
    });
    opmlActions.confirmOpmlImport.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveImport = resolve;
        }),
    );
    feedActions.listFeeds.mockResolvedValue([TECH_FEED]);
    folderActions.listFolders.mockResolvedValue([ROOT_FOLDER]);
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(screen.getByRole('button', { name: '全部来源 1' }));
    await selectDataMenuItem(user, '导入 OPML');
    await user.click(await screen.findByRole('button', { name: '确认导入' }));
    expect(screen.getByRole('dialog', { name: '正在导入 OPML' })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: '正在导入 OPML' })).toBeInTheDocument();

    resolveImport({
      summary: { createdCount: 1, duplicateCount: 1, failedCount: 1 },
      folderPaths: [['Tech'], ['Tech', 'News']],
      items: [
        {
          index: 0,
          normalizedUrl: 'https://example.com/new.xml',
          folderPath: ['Tech'],
          status: 'created',
          feedId: TECH_FEED.id,
          error: null,
        },
        {
          index: 1,
          normalizedUrl: FEED.url,
          folderPath: [],
          status: 'duplicate',
          feedId: FEED.id,
          error: null,
        },
        {
          index: 2,
          normalizedUrl: null,
          folderPath: ['Tech', 'News'],
          status: 'failed',
          feedId: null,
          error: { code: 'INVALID_FEED_URL', message: 'Only HTTP(S) URLs are supported' },
        },
      ],
    });

    const resultDialog = await screen.findByRole('dialog', { name: 'OPML 导入结果' });
    expect(within(resultDialog).getByText('新增 1')).toBeInTheDocument();
    expect(within(resultDialog).getByText('重复 1')).toBeInTheDocument();
    expect(within(resultDialog).getByText('失败 1')).toBeInTheDocument();
    expect(within(resultDialog).getByText('INVALID_FEED_URL')).toBeInTheDocument();
    expect(feedActions.listFeeds).toHaveBeenCalled();
    expect(folderActions.listFolders).toHaveBeenCalled();
    await user.click(within(resultDialog).getByRole('button', { name: '完成' }));
    expect(screen.getByTestId('app-sidebar')).toHaveTextContent('Tech');
  });

  test('keeps OPML selection and confirmation failures visible with request context', async () => {
    const user = userEvent.setup();
    opmlActions.selectOpmlImportFile.mockRejectedValueOnce(new Error('permission denied'));
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(screen.getByRole('button', { name: '全部来源 1' }));
    await selectDataMenuItem(user, '导入 OPML');
    expect(await screen.findByText('permission denied')).toBeInTheDocument();

    opmlActions.selectOpmlImportFile.mockResolvedValueOnce({
      status: 'selected',
      session: { sessionId: 'session-error', fileName: 'subscriptions.opml', preview: OPML_PREVIEW },
    });
    opmlActions.confirmOpmlImport.mockRejectedValueOnce(
      new OpmlActionError('OPML_NO_SUBSCRIPTIONS', 'No subscriptions', 'request-import'),
    );
    await selectDataMenuItem(user, '导入 OPML');
    await user.click(await screen.findByRole('button', { name: '确认导入' }));

    const dialog = await screen.findByRole('dialog', { name: '导入 OPML 预览' });
    expect(within(dialog).getByText('OPML_NO_SUBSCRIPTIONS')).toBeInTheDocument();
    expect(within(dialog).getByText('request request-import')).toBeInTheDocument();
  });

  test('restores relative article progress only after an explicit open and never auto-opens from position data', async () => {
    const user = userEvent.setup();
    const position = deferred<{ entryId: string; progress: number; updatedAtMs: number } | null>();
    readingActions.listReadingEntries.mockResolvedValue({ entries: [readingEntry(ENTRY)], nextCursor: null });
    readingActions.getEntryReadingPosition.mockReturnValue(position.promise);
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    const row = await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` });
    expect(readingActions.getEntryReadingPosition).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: '选择一篇文章开始阅读' })).toBeInTheDocument();

    await user.click(row);
    const scroller = await screen.findByTestId('article-scroll');
    Object.defineProperties(scroller, {
      scrollHeight: { configurable: true, value: 1_000 },
      clientHeight: { configurable: true, value: 200 },
    });
    await act(async () => {
      position.resolve({ entryId: ENTRY.id, progress: 0.5, updatedAtMs: 1 });
      await position.promise;
    });

    await waitFor(() => expect(scroller.scrollTop).toBe(400));
    expect(readingActions.getEntryReadingPosition).toHaveBeenCalledWith(ENTRY.id);
    expect(screen.getByRole('heading', { level: 1, name: ENTRY.title })).toBeInTheDocument();
  });

  test('keeps article reading available when position save fails and retries the real write', async () => {
    const user = userEvent.setup();
    readingActions.listReadingEntries.mockResolvedValue({ entries: [readingEntry(ENTRY)], nextCursor: null });
    readingActions.saveEntryReadingPosition
      .mockRejectedValueOnce(new ReadingActionError('POSITION_WRITE_FAILED', 'database busy', 'position-write'))
      .mockResolvedValueOnce({ entryId: ENTRY.id, progress: 0.375, updatedAtMs: 2 });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` }));
    const scroller = await screen.findByTestId('article-scroll');
    Object.defineProperties(scroller, {
      scrollHeight: { configurable: true, value: 1_000 },
      clientHeight: { configurable: true, value: 200 },
    });
    scroller.scrollTop = 300;
    fireEvent.scroll(scroller);

    const saveError = await screen.findByText('POSITION_WRITE_FAILED');
    expect(saveError).toBeInTheDocument();
    expect(scroller).not.toContainElement(saveError);
    expect(screen.getByRole('heading', { level: 1, name: ENTRY.title })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '重试保存阅读位置' }));
    await waitFor(() => expect(screen.queryByText('POSITION_WRITE_FAILED')).not.toBeInTheDocument());
    expect(readingActions.saveEntryReadingPosition).toHaveBeenLastCalledWith(ENTRY.id, 0.375);
  });

  test('restores an available scope anchor without opening it and falls back visibly when an anchor is unavailable', async () => {
    const anchor = readingEntry(SECOND_ENTRY);
    readingActions.getReadingScopePosition.mockResolvedValue({
      scope: { kind: 'inbox' },
      anchorEntryId: SECOND_ENTRY.id,
      updatedAtMs: 1,
    });
    readingActions.getReadingAnchorWindow.mockResolvedValue({
      status: 'available',
      anchorEntryId: SECOND_ENTRY.id,
      entries: [anchor, readingEntry(ENTRY)],
      nextCursor: null,
      hasNewerEntries: true,
    });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    expect(await screen.findByRole('button', { name: `阅读条目 ${SECOND_ENTRY.title}` })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '选择一篇文章开始阅读' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '回到最新' })).toBeInTheDocument();
    expect(readingActions.listReadingEntries).not.toHaveBeenCalled();
    expect(readingActions.commandReadingEntry).not.toHaveBeenCalled();

    readingActions.getReadingAnchorWindow.mockResolvedValueOnce({
      status: 'unavailable',
      anchorEntryId: SECOND_ENTRY.id,
    });
  });

  test('observes the closest visible row and saves its anchor without requiring a scope switch', async () => {
    const user = userEvent.setup();
    const observed: Element[] = [];
    let observerCallback: IntersectionObserverCallback | null = null;
    class TestIntersectionObserver {
      constructor(callback: IntersectionObserverCallback) {
        observerCallback = callback;
      }
      observe(target: Element) {
        observed.push(target);
      }
      disconnect() {}
      unobserve() {}
      takeRecords(): IntersectionObserverEntry[] {
        return [];
      }
      readonly root = null;
      readonly rootMargin = '0px';
      readonly thresholds = [0];
    }
    vi.stubGlobal('IntersectionObserver', TestIntersectionObserver);
    readingActions.listReadingEntries.mockImplementation(async ({ scope }: { scope: ReadingScope }) => ({
      entries: scope.kind === 'inbox' ? [readingEntry(ENTRY), readingEntry(SECOND_ENTRY)] : [],
      nextCursor: null,
    }));
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await screen.findByRole('button', { name: `阅读条目 ${SECOND_ENTRY.title}` });
    await waitFor(() => expect(observed).toHaveLength(2));
    const secondRow = observed.find((element) => element.getAttribute('data-entry-id') === SECOND_ENTRY.id);
    if (secondRow === undefined || observerCallback === null) throw new Error('Expected observed second row');
    const firstRow = observed.find((element) => element.getAttribute('data-entry-id') === ENTRY.id);
    if (firstRow === undefined) throw new Error('Expected observed first row');
    act(() => {
      observerCallback?.(
        [
          {
            target: firstRow,
            isIntersecting: true,
            boundingClientRect: { top: 100 } as DOMRectReadOnly,
            rootBounds: { top: 100 } as DOMRectReadOnly,
          } as IntersectionObserverEntry,
          {
            target: secondRow,
            isIntersecting: true,
            boundingClientRect: { top: 120 } as DOMRectReadOnly,
            rootBounds: { top: 100 } as DOMRectReadOnly,
          } as IntersectionObserverEntry,
        ],
        {} as IntersectionObserver,
      );
      observerCallback?.(
        [
          {
            target: secondRow,
            isIntersecting: true,
            boundingClientRect: { top: 110 } as DOMRectReadOnly,
            rootBounds: { top: 100 } as DOMRectReadOnly,
          } as IntersectionObserverEntry,
        ],
        {} as IntersectionObserver,
      );
    });

    await waitFor(() =>
      expect(readingActions.saveReadingScopePosition).toHaveBeenCalledWith({ kind: 'inbox' }, ENTRY.id),
    );
    await user.click(screen.getByRole('button', { name: '未读 0' }));
    vi.unstubAllGlobals();
  });

  test('does not let a return-to-latest request skip restoration for a quickly selected different scope', async () => {
    readingActions.getReadingScopePosition.mockImplementation(async (scope: ReadingScope) =>
      scope.kind === 'inbox' ? { scope, anchorEntryId: SECOND_ENTRY.id, updatedAtMs: 1 } : null,
    );
    readingActions.getReadingAnchorWindow.mockResolvedValue({
      status: 'available',
      anchorEntryId: SECOND_ENTRY.id,
      entries: [readingEntry(SECOND_ENTRY)],
      nextCursor: null,
      hasNewerEntries: true,
    });
    readingActions.listReadingEntries.mockResolvedValue({ entries: [], nextCursor: null });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    const latest = await screen.findByRole('button', { name: '回到最新' });
    act(() => {
      fireEvent.click(latest);
      fireEvent.click(screen.getByRole('button', { name: '未读 0' }));
    });

    await waitFor(() => expect(readingActions.getReadingScopePosition).toHaveBeenCalledWith({ kind: 'unread' }));
  });

  test('shows an unavailable anchor notice, loads latest, and keeps the article pane empty', async () => {
    readingActions.getReadingScopePosition.mockResolvedValue({
      scope: { kind: 'inbox' },
      anchorEntryId: SECOND_ENTRY.id,
      updatedAtMs: 1,
    });
    readingActions.getReadingAnchorWindow.mockResolvedValue({
      status: 'unavailable',
      anchorEntryId: SECOND_ENTRY.id,
    });
    readingActions.listReadingEntries.mockResolvedValue({ entries: [readingEntry(ENTRY)], nextCursor: null });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    expect(await screen.findByText('原位置已不在当前列表，已回到最新')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `阅读条目 ${ENTRY.title}` })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '选择一篇文章开始阅读' })).toBeInTheDocument();
    expect(readingActions.commandReadingEntry).not.toHaveBeenCalled();
  });

  test('reapplies restored progress once after image layout and never overwrites a later user scroll', async () => {
    const user = userEvent.setup();
    const position = deferred<{ entryId: string; progress: number; updatedAtMs: number } | null>();
    readingActions.listReadingEntries.mockResolvedValue({ entries: [readingEntry(ENTRY)], nextCursor: null });
    readingActions.getEntryReadingPosition.mockReturnValue(position.promise);
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` }));
    const scroller = await screen.findByTestId('article-scroll');
    Object.defineProperties(scroller, {
      scrollHeight: { configurable: true, value: 1_000 },
      clientHeight: { configurable: true, value: 200 },
    });
    await act(async () => {
      position.resolve({ entryId: ENTRY.id, progress: 0.5, updatedAtMs: 1 });
      await position.promise;
    });
    await waitFor(() => expect(scroller.scrollTop).toBe(400));

    fireEvent.scroll(scroller);
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 1_200 });
    const image = screen.getByRole('img', { name: 'Article photo' });
    fireEvent.load(image);
    expect(scroller.scrollTop).toBe(500);

    scroller.scrollTop = 120;
    fireEvent.scroll(scroller);
    fireEvent.load(image);
    expect(scroller.scrollTop).toBe(120);
  });

  test('silently applies an external mark-read while preserving the opened article, scroll, and focus', async () => {
    const user = userEvent.setup();
    let serverIsRead = false;
    readingActions.getReadingCounts.mockImplementation(async () =>
      readingCounts({ inbox: 1, unread: serverIsRead ? 0 : 1 }),
    );
    readingActions.listReadingEntries.mockImplementation(async ({ scope }: { scope: ReadingScope }) => ({
      entries: scope.kind === 'unread' && serverIsRead ? [] : [readingEntry(ENTRY)],
      nextCursor: null,
    }));
    readingActions.commandReadingEntry.mockRejectedValue(
      new ReadingActionError('LOCAL_COMMAND_FAILED', 'local command failed', 'local-command-failure'),
    );
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: '未读 1' }));
    await user.click(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` }));
    const articlePane = screen.getByTestId('article-pane');
    const scroller = await screen.findByTestId('article-scroll');
    Object.defineProperties(scroller, {
      scrollHeight: { configurable: true, value: 1_000 },
      clientHeight: { configurable: true, value: 200 },
    });
    scroller.scrollTop = 180;
    const focusTarget = within(articlePane).getByRole('button', { name: '标记已读' });
    await waitFor(() => expect(focusTarget).toBeEnabled());
    focusTarget.focus();
    expect(focusTarget).toHaveFocus();
    toastActions.success.mockClear();
    toastActions.info.mockClear();

    serverIsRead = true;
    emitBusinessEvent(
      entryBusinessEvent(
        5,
        readingState(ENTRY.id, { isRead: true, readAtMs: 500 }),
        readingCounts({ inbox: 1, unread: 0 }),
      ),
    );

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: `阅读条目 ${ENTRY.title}` })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole('heading', { level: 1, name: ENTRY.title })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '标记未读' })).toBe(focusTarget);
    expect(screen.getByRole('button', { name: '未读 0' })).toBeInTheDocument();
    expect(screen.getByTestId('article-scroll')).toBe(scroller);
    expect(scroller.scrollTop).toBe(180);
    expect(focusTarget).toHaveFocus();
    expect(screen.getByTestId('entries-pane').querySelector('.animate-pulse')).toBeNull();
    expect(toastActions.success).not.toHaveBeenCalled();
    expect(toastActions.info).not.toHaveBeenCalled();
  });

  test('establishes the business event subscription before the first Reading fact load', async () => {
    const order: string[] = [];
    businessEventActions.subscribeBusinessEvents.mockImplementation((listener: (event: BusinessEvent) => void) => {
      businessEventListener = listener;
      order.push('subscribe');
      return vi.fn();
    });
    readingActions.listReadingEntries.mockImplementation(async () => {
      order.push('load');
      return { entries: [readingEntry(ENTRY)], nextCursor: null };
    });

    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    expect(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` })).toBeInTheDocument();
    expect(order.slice(0, 2)).toEqual(['subscribe', 'load']);
  });

  test('silently rereads an external batch mark-unread into the current unloaded window', async () => {
    const user = userEvent.setup();
    let serverIsRead = true;
    readingActions.getReadingCounts.mockImplementation(async () =>
      readingCounts({ inbox: 1, unread: serverIsRead ? 0 : 1 }),
    );
    readingActions.listReadingEntries.mockImplementation(async ({ scope }: { scope: ReadingScope }) => ({
      entries: scope.kind === 'unread' && serverIsRead ? [] : [readingEntry(ENTRY, serverIsRead)],
      nextCursor: null,
    }));
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: '未读 0' }));
    expect(await screen.findByText('还没有可阅读的条目')).toBeInTheDocument();
    toastActions.success.mockClear();
    toastActions.info.mockClear();

    serverIsRead = false;
    emitBusinessEvent(
      entryBusinessEvent(
        8,
        readingState(ENTRY.id, { isRead: false, readAtMs: null }),
        readingCounts({ inbox: 1, unread: 1 }),
        'batch',
      ),
    );

    expect(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` })).toHaveTextContent('未读');
    expect(screen.getByRole('button', { name: '未读 1' })).toBeInTheDocument();
    expect(toastActions.success).not.toHaveBeenCalled();
    expect(toastActions.info).not.toHaveBeenCalled();
  });

  test('does not let a delayed local mutation response overwrite a later external event', async () => {
    const user = userEvent.setup();
    const localCommand = deferred<{ state: ReadingEntry['state']; counts: ReadingCounts }>();
    readingActions.getReadingCounts.mockResolvedValue(readingCounts({ inbox: 1, unread: 1 }));
    readingActions.listReadingEntries.mockResolvedValue({ entries: [readingEntry(ENTRY)], nextCursor: null });
    readingActions.commandReadingEntry.mockReturnValue(localCommand.promise);
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` }));
    emitBusinessEvent(
      entryBusinessEvent(
        12,
        readingState(ENTRY.id, { isRead: false, readAtMs: null }),
        readingCounts({ inbox: 1, unread: 1 }),
      ),
    );

    await act(async () => {
      localCommand.resolve({
        state: readingState(ENTRY.id, { isRead: true, readAtMs: 400 }),
        counts: readingCounts({ inbox: 1, unread: 0 }),
      });
      await localCommand.promise;
    });

    expect(screen.getByRole('button', { name: `阅读条目 ${ENTRY.title}` })).toHaveTextContent('未读');
    expect(screen.getByRole('button', { name: '标记已读' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '未读 1' })).toBeInTheDocument();
  });

  test('does not surface a rejected single response after a newer external event', async () => {
    const user = userEvent.setup();
    const localCommand = deferred<{ state: ReadingEntry['state']; counts: ReadingCounts }>();
    readingActions.listReadingEntries.mockResolvedValue({ entries: [readingEntry(ENTRY)], nextCursor: null });
    readingActions.commandReadingEntry.mockReturnValue(localCommand.promise);
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` }));
    emitBusinessEvent(
      entryBusinessEvent(
        13,
        readingState(ENTRY.id, { isRead: false, readAtMs: null }),
        readingCounts({ inbox: 1, unread: 1 }),
      ),
    );
    await act(async () => {
      localCommand.reject(new ReadingActionError('LATE_SINGLE_FAILED', 'late single failed', 'late-single'));
      await localCommand.promise.catch(() => undefined);
    });

    expect(screen.queryByText('late single failed')).not.toBeInTheDocument();
    expect(screen.queryByText('request late-single')).not.toBeInTheDocument();
  });

  test('does not surface a rejected batch response after a newer external event', async () => {
    const user = userEvent.setup();
    const batchResponse = deferred<{
      items: ReadingEntry['state'][];
      affectedCount: number;
      counts: ReadingCounts;
    }>();
    let confirmedState = readingState(ENTRY.id);
    readingActions.listReadingEntries.mockImplementation(async () => ({
      entries: [{ entry: ENTRY, state: confirmedState }],
      nextCursor: null,
    }));
    readingActions.commandReadingBatch.mockReturnValue(batchResponse.promise);
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: '选择' }));
    await user.click(await screen.findByRole('checkbox', { name: `选择 ${ENTRY.title}` }));
    await user.click(screen.getByRole('button', { name: '收藏' }));
    confirmedState = readingState(ENTRY.id, { isStarred: true, starredAtMs: 700 });
    emitBusinessEvent(
      entryBusinessEvent(14, confirmedState, readingCounts({ inbox: 1, unread: 1, favorite: 1 }), 'batch', 'star'),
    );
    await act(async () => {
      batchResponse.reject(new ReadingActionError('LATE_BATCH_FAILED', 'late batch failed', 'late-batch'));
      await batchResponse.promise.catch(() => undefined);
    });

    expect(screen.queryByText('late batch failed')).not.toBeInTheDocument();
    expect(screen.queryByText('request late-batch')).not.toBeInTheDocument();
    expect(screen.getByTestId('selection-action-bar-count')).toHaveTextContent('已选 1 篇');
  });

  test('keeps the last confirmed list and opened article when a silent event reload fails visibly', async () => {
    const user = userEvent.setup();
    const localCommand = deferred<{ state: ReadingEntry['state']; counts: ReadingCounts }>();
    let failSilentReload = false;
    readingActions.listReadingEntries.mockImplementation(async () => {
      if (failSilentReload) {
        throw new ReadingActionError('SYNC_FAILED', 'database busy', 'silent-reload-request');
      }
      return { entries: [readingEntry(ENTRY)], nextCursor: null };
    });
    readingActions.commandReadingEntry.mockReturnValue(localCommand.promise);
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` }));
    failSilentReload = true;
    toastActions.success.mockClear();
    toastActions.info.mockClear();
    emitBusinessEvent(
      entryBusinessEvent(
        15,
        readingState(ENTRY.id, { isRead: true, readAtMs: 500 }),
        readingCounts({ inbox: 1, unread: 0 }),
      ),
    );

    expect(await screen.findByText('同步阅读数据失败')).toBeInTheDocument();
    expect(screen.getByText('database busy')).toBeInTheDocument();
    expect(screen.getByText('request silent-reload-request')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `阅读条目 ${ENTRY.title}` })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: ENTRY.title })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '标记未读' })).toBeInTheDocument();
    expect(toastActions.success).not.toHaveBeenCalled();
    expect(toastActions.info).not.toHaveBeenCalled();
  });

  test('coordinates a scope event through a silent reread without guessing unbounded Entry states', async () => {
    const user = userEvent.setup();
    let serverIsRead = false;
    readingActions.getReadingCounts.mockImplementation(async () =>
      readingCounts({ inbox: 1, unread: serverIsRead ? 0 : 1 }),
    );
    readingActions.listReadingEntries.mockImplementation(async ({ scope }: { scope: ReadingScope }) => ({
      entries: scope.kind === 'unread' && serverIsRead ? [] : [readingEntry(ENTRY, serverIsRead)],
      nextCursor: null,
    }));
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: '未读 1' }));
    expect(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` })).toBeInTheDocument();
    toastActions.success.mockClear();
    toastActions.info.mockClear();

    serverIsRead = true;
    emitBusinessEvent(scopeBusinessEvent(20, readingCounts({ inbox: 1, unread: 0 })));

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: `阅读条目 ${ENTRY.title}` })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole('button', { name: '未读 0' })).toBeInTheDocument();
    expect(toastActions.success).not.toHaveBeenCalled();
    expect(toastActions.info).not.toHaveBeenCalled();
  });

  test('updates an opened unread article from a committed scope event after the row leaves the list', async () => {
    const user = userEvent.setup();
    const localCommand = deferred<{ state: ReadingEntry['state']; counts: ReadingCounts }>();
    let serverIsRead = false;
    readingActions.listReadingEntries.mockImplementation(async ({ scope }: { scope: ReadingScope }) => ({
      entries: scope.kind === 'unread' && serverIsRead ? [] : [readingEntry(ENTRY, serverIsRead)],
      nextCursor: null,
    }));
    readingActions.commandReadingEntry.mockReturnValue(localCommand.promise);
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: '未读 0' }));
    await user.click(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` }));
    serverIsRead = true;
    emitBusinessEvent(scopeBusinessEvent(21, readingCounts({ inbox: 1, unread: 0 })));

    await waitFor(() =>
      expect(screen.queryByRole('button', { name: `阅读条目 ${ENTRY.title}` })).not.toBeInTheDocument(),
    );
    expect(screen.getByRole('heading', { level: 1, name: ENTRY.title })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '标记未读' })).toBeInTheDocument();

    await act(async () => {
      localCommand.resolve({
        state: readingState(ENTRY.id, { isRead: true, readAtMs: 900 }),
        counts: readingCounts({ inbox: 1, unread: 0 }),
      });
      await localCommand.promise;
    });
  });

  test('clears a superseded load-more pending state when an event owns the fresh first page', async () => {
    const user = userEvent.setup();
    const staleLoadMore = deferred<{ entries: ReadingEntry[]; nextCursor: string | null }>();
    readingActions.listReadingEntries.mockImplementation(({ cursor }: { cursor?: string }) =>
      cursor === undefined
        ? Promise.resolve({ entries: [readingEntry(ENTRY)], nextCursor: 'cursor-next' })
        : staleLoadMore.promise,
    );
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` });
    await user.click(screen.getByRole('button', { name: '加载更多' }));
    expect(screen.getByRole('button', { name: /正在读取/ })).toBeDisabled();
    emitBusinessEvent(
      entryBusinessEvent(
        22,
        readingState(ENTRY.id, { isRead: false, readAtMs: null }),
        readingCounts({ inbox: 1, unread: 1 }),
      ),
    );

    expect(await screen.findByRole('button', { name: '加载更多' })).toBeEnabled();
    await act(async () => {
      staleLoadMore.resolve({ entries: [readingEntry(SECOND_ENTRY)], nextCursor: null });
      await staleLoadMore.promise;
    });
    expect(screen.queryByRole('button', { name: `阅读条目 ${SECOND_ENTRY.title}` })).not.toBeInTheDocument();
  });

  test('finishes local batch acknowledgement when its SSE event arrives before the HTTP response', async () => {
    const user = userEvent.setup();
    const batchResponse = deferred<{
      items: ReadingEntry['state'][];
      affectedCount: number;
      counts: ReadingCounts;
    }>();
    let confirmedState = readingState(ENTRY.id);
    readingActions.listReadingEntries.mockImplementation(async () => ({
      entries: [{ entry: ENTRY, state: confirmedState }],
      nextCursor: null,
    }));
    readingActions.commandReadingBatch.mockReturnValue(batchResponse.promise);
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: '选择' }));
    await user.click(await screen.findByRole('checkbox', { name: `选择 ${ENTRY.title}` }));
    await user.click(screen.getByRole('button', { name: '收藏' }));

    confirmedState = readingState(ENTRY.id, { isStarred: true, starredAtMs: 700 });
    emitBusinessEvent(
      entryBusinessEvent(23, confirmedState, readingCounts({ inbox: 1, unread: 1, favorite: 1 }), 'batch', 'star'),
    );
    await act(async () => {
      batchResponse.resolve({
        items: [confirmedState],
        affectedCount: 1,
        counts: readingCounts({ inbox: 1, unread: 1, favorite: 1 }),
      });
      await batchResponse.promise;
    });

    expect(screen.queryByTestId('selection-action-bar-count')).not.toBeInTheDocument();
    expect(toastActions.success).toHaveBeenCalledWith('已更新 1 篇条目', expect.any(Object));
  });

  test('applies an external event to a visible duplicate member that was never opened', async () => {
    const user = userEvent.setup();
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(screen.getByRole('button', { name: '近重复' }));
    await user.click(await screen.findByRole('button', { name: `展开或收起重复组：${ENTRY.title}` }));
    const memberHeading = await screen.findByRole('heading', { name: DUPLICATE_ENTRY.title });
    const member = memberHeading.closest('article');
    if (member === null) throw new Error('Expected the duplicate member article');
    expect(within(member).getByText('未读')).toBeInTheDocument();

    emitBusinessEvent(
      entryBusinessEvent(
        24,
        readingState(DUPLICATE_ENTRY.id, { isRead: true, readAtMs: 800 }),
        readingCounts({ inbox: 1, unread: 0 }),
      ),
    );

    await waitFor(() => expect(within(member).getByText('已读')).toBeInTheDocument());
    expect(within(member).queryByText('未读')).not.toBeInTheDocument();
  });

  test('does not let an older workspace reload overwrite newer event counts', async () => {
    const user = userEvent.setup();
    const staleCounts = deferred<ReadingCounts>();
    const created = { ...ROOT_FOLDER, id: 'folder-event-race', name: 'Event race' };
    let deferNextCounts = false;
    let staleCountsRequested = false;
    let latestCounts = readingCounts({ inbox: 1, unread: 1 });
    readingActions.getReadingCounts.mockImplementation(() => {
      if (deferNextCounts) {
        deferNextCounts = false;
        staleCountsRequested = true;
        return staleCounts.promise;
      }
      return Promise.resolve(latestCounts);
    });
    folderActions.createFolder.mockResolvedValue(created);
    folderActions.listFolders.mockResolvedValue([created]);
    feedActions.listFeeds.mockResolvedValue([FEED]);
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);
    expect(await screen.findByRole('button', { name: '未读 1' })).toBeInTheDocument();

    deferNextCounts = true;
    await user.click(screen.getByRole('button', { name: '新建根文件夹' }));
    const dialog = screen.getByRole('dialog', { name: '新建文件夹' });
    await user.type(within(dialog).getByRole('textbox', { name: '文件夹名称' }), created.name);
    await user.click(within(dialog).getByRole('button', { name: '创建文件夹' }));
    await waitFor(() => expect(staleCountsRequested).toBe(true));

    latestCounts = readingCounts({ inbox: 1, unread: 0 });
    emitBusinessEvent(entryBusinessEvent(25, readingState(ENTRY.id, { isRead: true, readAtMs: 900 }), latestCounts));
    await act(async () => {
      staleCounts.resolve(readingCounts({ inbox: 9, unread: 9 }));
      await staleCounts.promise;
    });

    expect(await screen.findByRole('button', { name: '未读 0' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '未读 9' })).not.toBeInTheDocument();
  });

  test('ignores duplicate and older Renderer events without rolling confirmed facts backward', async () => {
    let serverIsRead = false;
    readingActions.getReadingCounts.mockImplementation(async () =>
      readingCounts({ inbox: 1, unread: serverIsRead ? 0 : 1 }),
    );
    readingActions.listReadingEntries.mockImplementation(async () => ({
      entries: [readingEntry(ENTRY, serverIsRead)],
      nextCursor: null,
    }));
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);
    const row = await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` });

    serverIsRead = true;
    const confirmed = entryBusinessEvent(
      30,
      readingState(ENTRY.id, { isRead: true, readAtMs: 500 }),
      readingCounts({ inbox: 1, unread: 0 }),
    );
    emitBusinessEvent(confirmed);
    emitBusinessEvent(confirmed);
    emitBusinessEvent(
      entryBusinessEvent(
        29,
        readingState(ENTRY.id, { isRead: false, readAtMs: null }),
        readingCounts({ inbox: 1, unread: 1 }),
      ),
    );

    await waitFor(() => expect(row).not.toHaveTextContent('未读'));
    expect(screen.getByRole('button', { name: '未读 0' })).toBeInTheDocument();
  });

  test('discards a silent event reread after rapidly switching the reading context', async () => {
    const user = userEvent.setup();
    const staleInboxReload = deferred<{ entries: ReadingEntry[]; nextCursor: string | null }>();
    let delayNextInbox = false;
    readingActions.listReadingEntries.mockImplementation(({ scope }: { scope: ReadingScope }) => {
      if (scope.kind === 'feed') {
        return Promise.resolve({ entries: [readingEntry(SECOND_ENTRY)], nextCursor: null });
      }
      if (delayNextInbox) {
        delayNextInbox = false;
        return staleInboxReload.promise;
      }
      return Promise.resolve({ entries: [readingEntry(ENTRY)], nextCursor: null });
    });
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);
    expect(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` })).toBeInTheDocument();

    delayNextInbox = true;
    emitBusinessEvent(
      entryBusinessEvent(
        40,
        readingState(ENTRY.id, { isRead: false, readAtMs: null }),
        readingCounts({ inbox: 1, unread: 1 }),
      ),
    );
    await user.click(screen.getByRole('button', { name: `阅读来源 ${FEED.title}` }));
    expect(await screen.findByRole('button', { name: `阅读条目 ${SECOND_ENTRY.title}` })).toBeInTheDocument();

    await act(async () => {
      staleInboxReload.resolve({ entries: [readingEntry(ENTRY)], nextCursor: null });
      await staleInboxReload.promise;
    });

    expect(screen.getByRole('button', { name: `阅读条目 ${SECOND_ENTRY.title}` })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: `阅读条目 ${ENTRY.title}` })).not.toBeInTheDocument();
  });

  test('flushes pending article progress on scope switch and keeps a flush failure visible', async () => {
    const user = userEvent.setup();
    readingActions.listReadingEntries.mockImplementation(async ({ scope }: { scope: ReadingScope }) => ({
      entries: scope.kind === 'inbox' ? [readingEntry(ENTRY)] : [],
      nextCursor: null,
    }));
    readingActions.saveEntryReadingPosition.mockRejectedValue(
      new ReadingActionError('POSITION_FLUSH_FAILED', 'database busy', 'position-flush'),
    );
    render(<FeedWorkspace initialFeeds={[FEED]} initialStatus={{ status: 'ready' }} metadata={metadata} />);

    await user.click(await screen.findByRole('button', { name: `阅读条目 ${ENTRY.title}` }));
    const scroller = await screen.findByTestId('article-scroll');
    Object.defineProperties(scroller, {
      scrollHeight: { configurable: true, value: 1_000 },
      clientHeight: { configurable: true, value: 200 },
    });
    scroller.scrollTop = 200;
    fireEvent.scroll(scroller);
    await user.click(screen.getByRole('button', { name: '未读 0' }));

    expect(await screen.findByText('POSITION_FLUSH_FAILED')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '选择一篇文章开始阅读' })).toBeInTheDocument();
    expect(readingActions.saveEntryReadingPosition).toHaveBeenCalledWith(ENTRY.id, 0.25);
  });
});
