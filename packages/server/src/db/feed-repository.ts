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
};

export type FeedRepository = {
  createFeed: (feed: Feed, entries: Entry[], options?: CreateFeedOptions) => Feed;
  getFeed: (id: string) => Feed | null;
  getFeedByUrl: (url: string) => Feed | null;
  listFeeds: () => Feed[];
  listAllEntries: (options: { limit: number; cursor?: string }) => EntryPage;
  listEntries: (feedId: string, options: { limit: number; cursor?: string }) => EntryPage;
  recordSuccessfulFetch: (feed: Feed, entries: Entry[]) => { feed: Feed; insertedEntryCount: number };
  recordFetchFailure: (feedId: string, error: FeedLastError) => Feed;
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
  last_error_code, last_error_message, last_error_at_ms,
  created_at_ms
) VALUES (
  $id, $url, $siteUrl, $title, $description, $format, $folderId,
  $lastCheckedAtMs, $lastSuccessfulAtMs,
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

const INSERT_NEW_ENTRY_SQL = INSERT_ENTRY_SQL.replace('INSERT INTO entries', 'INSERT OR IGNORE INTO entries');

export function createFeedRepository(connection: Database): FeedRepository {
  const createFeedTransaction = connection.transaction(
    (feed: Feed, entries: Entry[], options: CreateFeedOptions): Feed => {
      const folderId =
        options.folderPath !== undefined && options.folderPath.length > 0
          ? getOrCreateFolderPath(connection, options.folderPath, Date.now())
          : feed.folderId;
      const parsedFeed = feedSchema.parse({ ...feed, folderId });
      const parsedEntries = entries.map((entry) => entrySchema.parse(entry));
      insertFeed(connection, parsedFeed);
      for (const entry of parsedEntries) {
        insertEntry(connection, entry, false);
      }

      return requireFeed(connection, parsedFeed.id);
    },
  );

  const successfulFetchTransaction = connection.transaction(
    (feed: Feed, entries: Entry[]): { feed: Feed; insertedEntryCount: number } => {
      const parsedFeed = feedSchema.parse(feed);
      const parsedEntries = entries.map((entry) => entrySchema.parse(entry));
      const updateResult = connection
        .query<unknown, FeedUpdateBindings>(
          `
          UPDATE feeds SET
            url = $url,
            site_url = $siteUrl,
            title = $title,
            description = $description,
            format = $format,
            last_checked_at_ms = $lastCheckedAtMs,
            last_successful_at_ms = $lastSuccessfulAtMs,
            last_error_code = NULL,
            last_error_message = NULL,
            last_error_at_ms = NULL
          WHERE id = $id
        `,
        )
        .run(feedBindings(parsedFeed));
      if (updateResult.changes !== 1) {
        throw new Error(`Feed not found: ${parsedFeed.id}`);
      }

      let insertedEntryCount = 0;
      for (const entry of parsedEntries) {
        insertedEntryCount += insertEntry(connection, entry, true);
      }

      return { feed: requireFeed(connection, parsedFeed.id), insertedEntryCount };
    },
  );

  return {
    createFeed: (feed, entries, options) => createFeedTransaction(feed, entries, options ?? {}),
    getFeed: (id) => selectFeed(connection, 'feeds.id = $value', id),
    getFeedByUrl: (url) => selectFeed(connection, 'feeds.url = $value', url),
    listFeeds: () =>
      connection
        .query<FeedRow, []>(`${FEED_SELECT} GROUP BY feeds.id ORDER BY feeds.created_at_ms DESC, feeds.id ASC`)
        .all()
        .map(mapFeedRow),
    listAllEntries: (options) => listEntryPage(connection, null, options),
    listEntries: (feedId, options) => listEntryPage(connection, feedId, options),
    recordSuccessfulFetch: (feed, entries) => successfulFetchTransaction(feed, entries),
    recordFetchFailure: (feedId, error) => {
      const parsedError = feedLastErrorSchema.parse(error);
      const result = connection
        .query<unknown, FeedFailureBindings>(
          `
          UPDATE feeds SET
            last_checked_at_ms = $atMs,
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
        });
      if (result.changes !== 1) {
        throw new Error(`Feed not found: ${feedId}`);
      }
      return requireFeed(connection, feedId);
    },
  };
}

type FeedUpdateBindings = ReturnType<typeof feedBindings>;
type FeedFailureBindings = {
  $feedId: string;
  $code: FeedLastError['code'];
  $message: string;
  $atMs: number;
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
    $lastErrorCode: feed.lastError?.code ?? null,
    $lastErrorMessage: feed.lastError?.message ?? null,
    $lastErrorAtMs: feed.lastError?.atMs ?? null,
    $createdAtMs: feed.createdAtMs,
  };
}

type FeedInsertBindings = FeedUpdateBindings & { $folderId: string | null };

function insertFeed(connection: Database, feed: Feed): void {
  connection
    .query<unknown, FeedInsertBindings>(INSERT_FEED_SQL)
    .run({ ...feedBindings(feed), $folderId: feed.folderId });
}

function insertEntry(connection: Database, entry: Entry, ignoreDuplicate: boolean): number {
  const result = connection
    .query<unknown, ReturnType<typeof entryBindings>>(ignoreDuplicate ? INSERT_NEW_ENTRY_SQL : INSERT_ENTRY_SQL)
    .run(entryBindings(entry));
  return result.changes;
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

function selectFeed(connection: Database, where: string, value: string): Feed | null {
  const row = connection
    .query<FeedRow, { $value: string }>(`${FEED_SELECT} WHERE ${where} GROUP BY feeds.id`)
    .get({ $value: value });
  return row === null ? null : mapFeedRow(row);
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
    lastError:
      row.last_error_code === null || row.last_error_message === null || row.last_error_at_ms === null
        ? null
        : { code: row.last_error_code, message: row.last_error_message, atMs: row.last_error_at_ms },
    entryCount: row.entry_count,
    createdAtMs: row.created_at_ms,
  });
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
