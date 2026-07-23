import { Database } from 'bun:sqlite';

import {
  entrySchema,
  feedLastErrorSchema,
  feedSchema,
  type Entry,
  type Feed,
  type FeedLastError,
} from '@agent-collab/contracts';

import { getOrCreateFolderPath } from './folder-repository';
import type { FeedValidators } from '../feed/types';
import {
  assertEntryRevisionIntegrity,
  createStoredEntryRevision,
  getCurrentEntryRevision,
  insertEntryRevision,
} from '../revision/materializer';
import { hashEntryRevision } from '../revision/semantic';
import { buildEntrySearchDocument, normalizeSearchText, type EntrySearchDocument } from '../search/document';
import { insertEntrySearchDocument, replaceEntrySearchDocument } from '../search/materializer';

export type { FeedValidators } from '../feed/types';

type FeedRow = {
  id: string;
  url: string;
  site_url: string | null;
  title: string;
  description: string | null;
  format: string;
  folder_id: string | null;
  last_checked_at_ms: number;
  last_successful_at_ms: number | null;
  etag: string | null;
  last_modified: string | null;
  last_http_status: number | null;
  consecutive_failure_count: number;
  last_error_code: string | null;
  last_error_message: string | null;
  last_error_at_ms: number | null;
  created_at_ms: number;
  entry_count: number;
};

type EntryRow = {
  id: string;
  feed_id: string;
  source_key: string;
  url: string | null;
  title: string;
  author: string | null;
  summary: string | null;
  content_html: string | null;
  content_text: string | null;
  published_at_ms: number | null;
  updated_at_ms: number | null;
  created_at_ms: number;
};

type EntryCursor = {
  createdAtMs: number;
  id: string;
};

export type EntryPage = {
  entries: Entry[];
  nextCursor: string | null;
};

export type CreateFeedOptions = {
  folderPath?: readonly string[];
  validators: FeedValidators;
};

export type FeedFetchState = {
  feed: Feed;
  validators: FeedValidators;
};

export type EntryChangeSet = {
  insertedEntryIds: readonly string[];
  revisedEntryIds: readonly string[];
  unchangedEntryIds: readonly string[];
};

export type FeedWriteResult = {
  feed: Feed;
  changeSet: EntryChangeSet;
};

export type FeedWriteTransactionContext = {
  readonly connection: Database;
  readonly feedId: string;
  readonly changeSet: EntryChangeSet;
  readonly feedTitleChanged: boolean;
};

export type FeedWriteTransactionConsumer = (context: FeedWriteTransactionContext) => void;

export type FeedRepositoryOptions = {
  transactionConsumers?: readonly FeedWriteTransactionConsumer[];
};

export type FeedRepository = {
  createFeed: (feed: Feed, entries: Entry[], options: CreateFeedOptions) => FeedWriteResult;
  getFeed: (id: string) => Feed | null;
  getFeedFetchState: (id: string) => FeedFetchState | null;
  getFeedByUrl: (url: string) => Feed | null;
  listFeeds: () => Feed[];
  listAllEntries: (options: { limit: number; cursor?: string }) => EntryPage;
  listEntries: (feedId: string, options: { limit: number; cursor?: string }) => EntryPage;
  recordSuccessfulFetch: (feed: Feed, entries: Entry[], validators: FeedValidators) => FeedWriteResult;
  recordNotModified: (feedId: string, checkedAtMs: number, validators: FeedValidators) => Feed;
  recordFetchFailure: (feedId: string, error: FeedLastError, httpStatus: number | null) => Feed;
};

const FEED_SELECT = `
SELECT
  feeds.id,
  feeds.url,
  feeds.site_url,
  feeds.title,
  feeds.description,
  feeds.format,
  feeds.folder_id,
  feeds.last_checked_at_ms,
  feeds.last_successful_at_ms,
  feeds.etag,
  feeds.last_modified,
  feeds.last_http_status,
  feeds.consecutive_failure_count,
  feeds.last_error_code,
  feeds.last_error_message,
  feeds.last_error_at_ms,
  feeds.created_at_ms,
  COUNT(entries.id) AS entry_count
FROM feeds
LEFT JOIN entries ON entries.feed_id = feeds.id
`;

const INSERT_FEED_SQL = `
INSERT INTO feeds (
  id, url, site_url, title, description, format, folder_id,
  last_checked_at_ms, last_successful_at_ms,
  etag, last_modified, last_http_status, consecutive_failure_count,
  last_error_code, last_error_message, last_error_at_ms,
  created_at_ms
) VALUES (
  $id, $url, $siteUrl, $title, $description, $format, $folderId,
  $lastCheckedAtMs, $lastSuccessfulAtMs,
  $etag, $lastModified, $lastHttpStatus, $consecutiveFailureCount,
  $lastErrorCode, $lastErrorMessage, $lastErrorAtMs,
  $createdAtMs
)
`;

const INSERT_ENTRY_SQL = `
INSERT INTO entries (
  id, feed_id, source_key, url, title, author, summary,
  content_html, content_text, published_at_ms, updated_at_ms, created_at_ms
) VALUES (
  $id, $feedId, $sourceKey, $url, $title, $author, $summary,
  $contentHtml, $contentText, $publishedAtMs, $updatedAtMs, $createdAtMs
)
`;

const INSERT_ENTRY_READING_STATE_SQL = `
INSERT INTO entry_reading_states (entry_id, read_at_ms) VALUES (?, NULL)
`;

const UPDATE_ENTRY_SQL = `
UPDATE entries SET
  url = $url,
  title = $title,
  author = $author,
  summary = $summary,
  content_html = $contentHtml,
  content_text = $contentText,
  published_at_ms = $publishedAtMs,
  updated_at_ms = $updatedAtMs
WHERE id = $id
`;

export function createFeedRepository(
  connection: Database,
  repositoryOptions: FeedRepositoryOptions = {},
): FeedRepository {
  const createFeedTransaction = connection.transaction(
    (feed: Feed, entries: Entry[], options: CreateFeedOptions): FeedWriteResult => {
      const folderId =
        options.folderPath !== undefined && options.folderPath.length > 0
          ? getOrCreateFolderPath(connection, options.folderPath, Date.now())
          : feed.folderId;
      const parsedFeed = feedSchema.parse({ ...feed, folderId });
      const parsedEntries = entries.map((entry) => entrySchema.parse(entry));
      assertUniqueInputEntries(parsedFeed.id, parsedEntries);
      const searchDocuments = parsedEntries.map((entry) => buildEntrySearchDocument(entry, parsedFeed.title));
      insertFeed(connection, parsedFeed, options.validators);
      for (const [index, entry] of parsedEntries.entries()) {
        insertEntryWithFacts(connection, entry, searchDocuments[index]!);
      }

      const result = {
        feed: requireFeed(connection, parsedFeed.id),
        changeSet: freezeEntryChangeSet({
          insertedEntryIds: parsedEntries.map((entry) => entry.id),
          revisedEntryIds: [],
          unchangedEntryIds: [],
        }),
      };
      runFeedWriteTransactionConsumers(connection, repositoryOptions.transactionConsumers, result, true);
      return result;
    },
  );

  const successfulFetchTransaction = connection.transaction(
    (feed: Feed, entries: Entry[], validators: FeedValidators): FeedWriteResult => {
      const parsedFeed = feedSchema.parse(feed);
      const parsedEntries = entries.map((entry) => entrySchema.parse(entry));
      assertUniqueInputEntries(parsedFeed.id, parsedEntries);
      const searchDocuments = parsedEntries.map((entry) => buildEntrySearchDocument(entry, parsedFeed.title));
      const previousFeed = connection
        .query<{ title: string; entry_count: number }, string>(
          `SELECT feeds.title, COUNT(entries.id) AS entry_count
           FROM feeds
           LEFT JOIN entries ON entries.feed_id = feeds.id
           WHERE feeds.id = ?
           GROUP BY feeds.id`,
        )
        .get(parsedFeed.id);
      if (previousFeed === null) throw new Error(`Feed not found: ${parsedFeed.id}`);
      const updateResult = connection
        .query<unknown, FeedSuccessfulUpdateBindings>(
          `
          UPDATE feeds SET
            url = $url,
            site_url = $siteUrl,
            title = $title,
            description = $description,
            format = $format,
            last_checked_at_ms = $lastCheckedAtMs,
            last_successful_at_ms = $lastSuccessfulAtMs,
            etag = $etag,
            last_modified = $lastModified,
            last_http_status = $lastHttpStatus,
            consecutive_failure_count = 0,
            last_error_code = NULL,
            last_error_message = NULL,
            last_error_at_ms = NULL
          WHERE id = $id
        `,
        )
        .run({ ...feedBindings(parsedFeed), $etag: validators.etag, $lastModified: validators.lastModified });
      if (updateResult.changes !== 1) {
        throw new Error(`Feed not found: ${parsedFeed.id}`);
      }

      if (previousFeed.title !== parsedFeed.title) {
        const projectionUpdate = connection
          .query<unknown, [string, string]>(
            `UPDATE entry_search_documents SET feed_title_text = ?
             WHERE entry_id IN (SELECT id FROM entries WHERE feed_id = ?)`,
          )
          .run(normalizeSearchText(parsedFeed.title), parsedFeed.id);
        if (projectionUpdate.changes !== previousFeed.entry_count) {
          throw new Error(`Search document coverage mismatch for feed: ${parsedFeed.id}`);
        }
      }

      const changeSet: MutableEntryChangeSet = {
        insertedEntryIds: [],
        revisedEntryIds: [],
        unchangedEntryIds: [],
      };
      for (const [index, entry] of parsedEntries.entries()) {
        const existing = selectEntryBySourceKey(connection, parsedFeed.id, entry.sourceKey);
        if (existing === null) {
          insertEntryWithFacts(connection, entry, searchDocuments[index]!);
          changeSet.insertedEntryIds.push(entry.id);
          continue;
        }

        assertEntryRevisionIntegrity(connection, existing.id);
        const currentRevision = getCurrentEntryRevision(connection, existing.id);
        if (currentRevision === null) {
          throw new Error(`Current revision missing for entry: ${existing.id}`);
        }
        const incomingHash = hashEntryRevision(entry);
        if (incomingHash === currentRevision.contentHash) {
          changeSet.unchangedEntryIds.push(existing.id);
          continue;
        }

        const revisedEntry: Entry = {
          ...entry,
          id: existing.id,
          feedId: existing.feedId,
          sourceKey: existing.sourceKey,
          createdAtMs: existing.createdAtMs,
        };
        const currentUpdate = connection
          .query<unknown, string>('UPDATE entry_revisions SET is_current = 0 WHERE id = ? AND is_current = 1')
          .run(currentRevision.id);
        if (currentUpdate.changes !== 1) {
          throw new Error(`Current revision coverage mismatch for entry: ${existing.id}`);
        }
        insertEntryRevision(
          connection,
          createStoredEntryRevision(
            revisedEntry,
            currentRevision.sequenceNo + 1,
            parsedFeed.lastSuccessfulAtMs ?? parsedFeed.lastCheckedAtMs,
            true,
          ),
        );
        const entryUpdate = connection
          .query<unknown, ReturnType<typeof entryBindings>>(UPDATE_ENTRY_SQL)
          .run(entryBindings(revisedEntry));
        if (entryUpdate.changes !== 1) {
          throw new Error(`Entry update coverage mismatch: ${existing.id}`);
        }
        replaceEntrySearchDocument(connection, buildEntrySearchDocument(revisedEntry, parsedFeed.title));
        assertEntryRevisionIntegrity(connection, existing.id);
        changeSet.revisedEntryIds.push(existing.id);
      }

      const result = {
        feed: requireFeed(connection, parsedFeed.id),
        changeSet: freezeEntryChangeSet(changeSet),
      };
      runFeedWriteTransactionConsumers(
        connection,
        repositoryOptions.transactionConsumers,
        result,
        previousFeed.title !== parsedFeed.title,
      );
      return result;
    },
  );

  return {
    createFeed: (feed, entries, options) => createFeedTransaction(feed, entries, options),
    getFeed: (id) => selectFeed(connection, 'feeds.id = $value', id),
    getFeedFetchState: (id) => {
      const row = selectFeedRow(connection, 'feeds.id = $value', id);
      return row === null
        ? null
        : { feed: mapFeedRow(row), validators: { etag: row.etag, lastModified: row.last_modified } };
    },
    getFeedByUrl: (url) => selectFeed(connection, 'feeds.url = $value', url),
    listFeeds: () =>
      connection
        .query<FeedRow, []>(`${FEED_SELECT} GROUP BY feeds.id ORDER BY feeds.created_at_ms DESC, feeds.id ASC`)
        .all()
        .map(mapFeedRow),
    listAllEntries: (options) => listEntryPage(connection, null, options),
    listEntries: (feedId, options) => listEntryPage(connection, feedId, options),
    recordSuccessfulFetch: (feed, entries, validators) => successfulFetchTransaction(feed, entries, validators),
    recordNotModified: (feedId, checkedAtMs, validators) => {
      const result = connection
        .query<unknown, FeedNotModifiedBindings>(
          `
          UPDATE feeds SET
            last_checked_at_ms = $checkedAtMs,
            last_successful_at_ms = $checkedAtMs,
            etag = $etag,
            last_modified = $lastModified,
            last_http_status = 304,
            consecutive_failure_count = 0,
            last_error_code = NULL,
            last_error_message = NULL,
            last_error_at_ms = NULL
          WHERE id = $feedId
        `,
        )
        .run({
          $feedId: feedId,
          $checkedAtMs: checkedAtMs,
          $etag: validators.etag,
          $lastModified: validators.lastModified,
        });
      if (result.changes !== 1) {
        throw new Error(`Feed not found: ${feedId}`);
      }
      return requireFeed(connection, feedId);
    },
    recordFetchFailure: (feedId, error, httpStatus) => {
      const parsedError = feedLastErrorSchema.parse(error);
      assertNullableHttpStatus(httpStatus);
      const result = connection
        .query<unknown, FeedFailureBindings>(
          `
          UPDATE feeds SET
            last_checked_at_ms = $atMs,
            last_http_status = $httpStatus,
            consecutive_failure_count = consecutive_failure_count + 1,
            last_error_code = $code,
            last_error_message = $message,
            last_error_at_ms = $atMs
          WHERE id = $feedId
        `,
        )
        .run({
          $feedId: feedId,
          $code: parsedError.code,
          $message: parsedError.message,
          $atMs: parsedError.atMs,
          $httpStatus: httpStatus,
        });
      if (result.changes !== 1) {
        throw new Error(`Feed not found: ${feedId}`);
      }
      return requireFeed(connection, feedId);
    },
  };
}

type MutableEntryChangeSet = {
  insertedEntryIds: string[];
  revisedEntryIds: string[];
  unchangedEntryIds: string[];
};

function freezeEntryChangeSet(changeSet: MutableEntryChangeSet): EntryChangeSet {
  return Object.freeze({
    insertedEntryIds: Object.freeze([...changeSet.insertedEntryIds]),
    revisedEntryIds: Object.freeze([...changeSet.revisedEntryIds]),
    unchangedEntryIds: Object.freeze([...changeSet.unchangedEntryIds]),
  });
}

function runFeedWriteTransactionConsumers(
  connection: Database,
  consumers: readonly FeedWriteTransactionConsumer[] | undefined,
  result: FeedWriteResult,
  feedTitleChanged: boolean,
): void {
  if (consumers === undefined) return;
  const context = Object.freeze({
    connection,
    feedId: result.feed.id,
    changeSet: result.changeSet,
    feedTitleChanged,
  });
  for (const consumer of consumers) {
    const outcome: unknown = consumer(context);
    if (isPromiseLike(outcome)) {
      throw new Error('Feed write transaction consumers must complete synchronously');
    }
  }
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    'then' in value &&
    typeof value.then === 'function'
  );
}

type FeedUpdateBindings = ReturnType<typeof feedBindings>;
type FeedSuccessfulUpdateBindings = FeedUpdateBindings & {
  $etag: string | null;
  $lastModified: string | null;
};
type FeedNotModifiedBindings = {
  $feedId: string;
  $checkedAtMs: number;
  $etag: string | null;
  $lastModified: string | null;
};
type FeedFailureBindings = {
  $feedId: string;
  $code: FeedLastError['code'];
  $message: string;
  $atMs: number;
  $httpStatus: number | null;
};

function feedBindings(feed: Feed) {
  return {
    $id: feed.id,
    $url: feed.url,
    $siteUrl: feed.siteUrl,
    $title: feed.title,
    $description: feed.description,
    $format: feed.format,
    $lastCheckedAtMs: feed.lastCheckedAtMs,
    $lastSuccessfulAtMs: feed.lastSuccessfulAtMs,
    $lastHttpStatus: feed.lastHttpStatus,
    $consecutiveFailureCount: feed.consecutiveFailureCount,
    $lastErrorCode: feed.lastError?.code ?? null,
    $lastErrorMessage: feed.lastError?.message ?? null,
    $lastErrorAtMs: feed.lastError?.atMs ?? null,
    $createdAtMs: feed.createdAtMs,
  };
}

type FeedInsertBindings = FeedUpdateBindings & {
  $folderId: string | null;
  $etag: string | null;
  $lastModified: string | null;
};

function insertFeed(connection: Database, feed: Feed, validators: FeedValidators): void {
  connection.query<unknown, FeedInsertBindings>(INSERT_FEED_SQL).run({
    ...feedBindings(feed),
    $folderId: feed.folderId,
    $etag: validators.etag,
    $lastModified: validators.lastModified,
  });
}

function insertEntryWithFacts(connection: Database, entry: Entry, searchDocument: EntrySearchDocument): void {
  connection.query<unknown, ReturnType<typeof entryBindings>>(INSERT_ENTRY_SQL).run(entryBindings(entry));
  insertEntryRevision(connection, createStoredEntryRevision(entry, 1, entry.createdAtMs, true));
  connection.query<unknown, string>(INSERT_ENTRY_READING_STATE_SQL).run(entry.id);
  insertEntrySearchDocument(connection, searchDocument);
  assertEntryRevisionIntegrity(connection, entry.id);
}

function entryBindings(entry: Entry) {
  return {
    $id: entry.id,
    $feedId: entry.feedId,
    $sourceKey: entry.sourceKey,
    $url: entry.url,
    $title: entry.title,
    $author: entry.author,
    $summary: entry.summary,
    $contentHtml: entry.contentHtml,
    $contentText: entry.contentText,
    $publishedAtMs: entry.publishedAtMs,
    $updatedAtMs: entry.updatedAtMs,
    $createdAtMs: entry.createdAtMs,
  };
}

function selectEntryBySourceKey(connection: Database, feedId: string, sourceKey: string): Entry | null {
  const row = connection
    .query<EntryRow, [string, string]>('SELECT * FROM entries WHERE feed_id = ? AND source_key = ?')
    .get(feedId, sourceKey);
  return row === null ? null : mapEntryRow(row);
}

function assertUniqueInputEntries(feedId: string, entries: readonly Entry[]): void {
  const sourceKeys = new Set<string>();
  for (const entry of entries) {
    if (entry.feedId !== feedId) {
      throw new Error(`Entry feed identity mismatch: ${entry.id}`);
    }
    if (sourceKeys.has(entry.sourceKey)) {
      throw new Error(`Duplicate Entry source key in feed result: ${entry.sourceKey}`);
    }
    sourceKeys.add(entry.sourceKey);
  }
}

function selectFeed(connection: Database, where: string, value: string): Feed | null {
  const row = selectFeedRow(connection, where, value);
  return row === null ? null : mapFeedRow(row);
}

function selectFeedRow(connection: Database, where: string, value: string): FeedRow | null {
  return connection
    .query<FeedRow, { $value: string }>(`${FEED_SELECT} WHERE ${where} GROUP BY feeds.id`)
    .get({ $value: value });
}

function requireFeed(connection: Database, id: string): Feed {
  const feed = selectFeed(connection, 'feeds.id = $value', id);
  if (feed === null) {
    throw new Error(`Feed not found: ${id}`);
  }
  return feed;
}

function mapFeedRow(row: FeedRow): Feed {
  return feedSchema.parse({
    id: row.id,
    url: row.url,
    siteUrl: row.site_url,
    title: row.title,
    description: row.description,
    format: row.format,
    folderId: row.folder_id,
    lastCheckedAtMs: row.last_checked_at_ms,
    lastSuccessfulAtMs: row.last_successful_at_ms,
    lastHttpStatus: row.last_http_status,
    consecutiveFailureCount: row.consecutive_failure_count,
    lastError:
      row.last_error_code === null || row.last_error_message === null || row.last_error_at_ms === null
        ? null
        : { code: row.last_error_code, message: row.last_error_message, atMs: row.last_error_at_ms },
    entryCount: row.entry_count,
    createdAtMs: row.created_at_ms,
  });
}

function assertNullableHttpStatus(value: number | null): void {
  if (value !== null && (!Number.isInteger(value) || value < 100 || value > 599)) {
    throw new Error(`HTTP status must be null or an integer between 100 and 599: ${value}`);
  }
}

function listEntryPage(
  connection: Database,
  feedId: string | null,
  options: { limit: number; cursor?: string },
): EntryPage {
  if (!Number.isInteger(options.limit) || options.limit < 1 || options.limit > 100) {
    throw new Error(`Entry page limit must be an integer between 1 and 100: ${options.limit}`);
  }

  const cursor = options.cursor === undefined ? undefined : decodeCursor(options.cursor);
  const rows = connection
    .query<EntryRow, EntryPageBindings>(
      `
      SELECT * FROM entries
      WHERE ($feedId IS NULL OR feed_id = $feedId)
        AND (
          $cursorCreatedAtMs IS NULL
          OR created_at_ms < $cursorCreatedAtMs
          OR (created_at_ms = $cursorCreatedAtMs AND id < $cursorId)
        )
      ORDER BY created_at_ms DESC, id DESC
      LIMIT $limit
    `,
    )
    .all({
      $feedId: feedId,
      $cursorCreatedAtMs: cursor?.createdAtMs ?? null,
      $cursorId: cursor?.id ?? null,
      $limit: options.limit + 1,
    });
  const pageRows = rows.slice(0, options.limit);
  const lastRow = pageRows.at(-1);

  return {
    entries: pageRows.map(mapEntryRow),
    nextCursor:
      rows.length > options.limit && lastRow !== undefined
        ? encodeCursor({ createdAtMs: lastRow.created_at_ms, id: lastRow.id })
        : null,
  };
}

type EntryPageBindings = {
  $feedId: string | null;
  $cursorCreatedAtMs: number | null;
  $cursorId: string | null;
  $limit: number;
};

function mapEntryRow(row: EntryRow): Entry {
  return entrySchema.parse({
    id: row.id,
    feedId: row.feed_id,
    sourceKey: row.source_key,
    url: row.url,
    title: row.title,
    author: row.author,
    summary: row.summary,
    contentHtml: row.content_html,
    contentText: row.content_text,
    publishedAtMs: row.published_at_ms,
    updatedAtMs: row.updated_at_ms,
    createdAtMs: row.created_at_ms,
  });
}

function encodeCursor(cursor: EntryCursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString('base64url');
}

function decodeCursor(value: string): EntryCursor {
  let candidate: unknown;
  try {
    candidate = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
  } catch (error) {
    throw new Error('Invalid entry cursor', { cause: error });
  }
  if (
    typeof candidate !== 'object' ||
    candidate === null ||
    !('createdAtMs' in candidate) ||
    !Number.isInteger(candidate.createdAtMs) ||
    !('id' in candidate) ||
    typeof candidate.id !== 'string' ||
    candidate.id.length === 0
  ) {
    throw new Error('Invalid entry cursor');
  }
  return { createdAtMs: candidate.createdAtMs as number, id: candidate.id };
}
