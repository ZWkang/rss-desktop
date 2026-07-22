import {
  opmlImportResultSchema,
  opmlPreviewSchema,
  type OpmlExport,
  type OpmlImportItem,
  type OpmlImportResult,
  type OpmlItemError,
  type OpmlPreview,
  type OpmlPreviewItem,
} from '@agent-collab/contracts';

import type { FeedRepository } from '../db/feed-repository';
import type { FolderRepository } from '../db/folder-repository';
import { FeedFetchError, normalizeFeedUrl } from '../feed/fetcher';
import { FeedServiceError, type FeedService } from '../feed/service';
import { parseOpmlDocument, serializeOpmlDocument, type OpmlExportFeed } from './document';

export const OPML_EXPORT_FILE_NAME = 'agent-collab-subscriptions.opml';

export type OpmlServiceErrorCode = 'OPML_NO_SUBSCRIPTIONS';

export class OpmlServiceError extends Error {
  constructor(
    readonly code: OpmlServiceErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'OpmlServiceError';
  }
}

export type OpmlService = {
  preview: (document: string) => OpmlPreview;
  import: (document: string) => Promise<OpmlImportResult>;
  export: () => OpmlExport;
};

export type CreateOpmlServiceOptions = {
  feedRepository: FeedRepository;
  folderRepository: FolderRepository;
  feedService: FeedService;
};

type NormalizedUrl = { ok: true; url: string } | { ok: false; error: OpmlItemError };

export function createOpmlService(options: CreateOpmlServiceOptions): OpmlService {
  const { feedRepository, folderRepository, feedService } = options;

  return {
    preview: (document) => {
      const parsed = parseOpmlDocument(document);
      const seen = new Map<string, string | null>();
      const items: OpmlPreviewItem[] = parsed.subscriptions.map((subscription, index) => {
        const base = {
          index,
          title: subscription.title,
          siteUrl: subscription.htmlUrl,
          folderPath: subscription.folderPath,
        };
        const normalized = normalizeItemUrl(subscription.xmlUrl);
        if (!normalized.ok) {
          return {
            ...base,
            xmlUrl: subscription.xmlUrl.length === 0 ? null : subscription.xmlUrl,
            status: 'invalid',
            existingFeedId: null,
            error: normalized.error,
          };
        }
        if (seen.has(normalized.url)) {
          return {
            ...base,
            xmlUrl: normalized.url,
            status: 'duplicate',
            existingFeedId: seen.get(normalized.url) ?? null,
            error: null,
          };
        }
        const existing = feedRepository.getFeedByUrl(normalized.url);
        if (existing !== null) {
          seen.set(normalized.url, existing.id);
          return { ...base, xmlUrl: normalized.url, status: 'duplicate', existingFeedId: existing.id, error: null };
        }
        seen.set(normalized.url, null);
        return { ...base, xmlUrl: normalized.url, status: 'candidate', existingFeedId: null, error: null };
      });

      return opmlPreviewSchema.parse({
        summary: {
          folderCount: parsed.folderPaths.length,
          subscriptionCount: items.length,
          candidateCount: countStatus(items, 'candidate'),
          duplicateCount: countStatus(items, 'duplicate'),
          invalidCount: countStatus(items, 'invalid'),
        },
        folderPaths: parsed.folderPaths,
        items,
      });
    },

    import: async (document) => {
      const parsed = parseOpmlDocument(document);
      if (parsed.subscriptions.length === 0 && parsed.folderPaths.length === 0) {
        throw new OpmlServiceError('OPML_NO_SUBSCRIPTIONS', 'OPML document has no subscriptions or folders to import');
      }

      folderRepository.getOrCreateFolderPaths(parsed.folderPaths);

      const items: OpmlImportItem[] = [];
      // The first normalized URL occurrence owns the only network attempt and
      // folder position in this import. Later occurrences are duplicates; a
      // null id means the first attempt failed and recovery requires a new
      // import request, rather than silently moving the feed to a later folder.
      const resolved = new Map<string, string | null>();

      for (let index = 0; index < parsed.subscriptions.length; index += 1) {
        const subscription = parsed.subscriptions[index];
        const base = { index, folderPath: subscription.folderPath };
        const normalized = normalizeItemUrl(subscription.xmlUrl);
        if (!normalized.ok) {
          items.push({ ...base, normalizedUrl: null, status: 'failed', feedId: null, error: normalized.error });
          continue;
        }
        if (resolved.has(normalized.url)) {
          items.push({
            ...base,
            normalizedUrl: normalized.url,
            status: 'duplicate',
            feedId: resolved.get(normalized.url) ?? null,
            error: null,
          });
          continue;
        }

        const existing = feedRepository.getFeedByUrl(normalized.url);
        if (existing !== null) {
          resolved.set(normalized.url, existing.id);
          items.push({ ...base, normalizedUrl: normalized.url, status: 'duplicate', feedId: existing.id, error: null });
          continue;
        }

        try {
          const result = await feedService.createFeed({ url: normalized.url }, { folderPath: subscription.folderPath });
          resolved.set(normalized.url, result.feed.id);
          items.push({
            ...base,
            normalizedUrl: normalized.url,
            status: 'created',
            feedId: result.feed.id,
            error: null,
          });
        } catch (error) {
          if (!(error instanceof FeedServiceError)) {
            throw error;
          }
          if (error.code === 'FEED_ALREADY_EXISTS') {
            if (error.existingFeedId === undefined) {
              throw error;
            }
            resolved.set(normalized.url, error.existingFeedId);
            items.push({
              ...base,
              normalizedUrl: normalized.url,
              status: 'duplicate',
              feedId: error.existingFeedId,
              error: null,
            });
            continue;
          }
          if (error.code === 'FEED_NOT_FOUND') {
            throw error;
          }
          resolved.set(normalized.url, null);
          items.push({
            ...base,
            normalizedUrl: normalized.url,
            status: 'failed',
            feedId: null,
            error: { code: error.code, message: error.message },
          });
        }
      }

      return opmlImportResultSchema.parse({
        summary: {
          createdCount: countImportStatus(items, 'created'),
          duplicateCount: countImportStatus(items, 'duplicate'),
          failedCount: countImportStatus(items, 'failed'),
        },
        folderPaths: parsed.folderPaths,
        items,
      });
    },

    export: () => {
      const folders = folderRepository.listFolders();
      const foldersById = new Map(folders.map((folder) => [folder.id, folder]));
      const folderPaths = folders.map((folder) => folderPathFor(foldersById, folder.id));
      const exportFeeds: OpmlExportFeed[] = feedRepository.listFeeds().map((feed) => ({
        id: feed.id,
        title: feed.title,
        xmlUrl: feed.url,
        siteUrl: feed.siteUrl,
        format: feed.format,
        folderPath: folderPathFor(foldersById, feed.folderId),
      }));

      return {
        document: serializeOpmlDocument({ feeds: exportFeeds, folderPaths }),
        suggestedFileName: OPML_EXPORT_FILE_NAME,
      };
    },
  };
}

function normalizeItemUrl(rawUrl: string): NormalizedUrl {
  try {
    return { ok: true, url: normalizeFeedUrl(rawUrl) };
  } catch (error) {
    if (error instanceof FeedFetchError) {
      return { ok: false, error: { code: error.code, message: error.message } };
    }
    throw error;
  }
}

function folderPathFor(
  foldersById: Map<string, { name: string; parentId: string | null }>,
  folderId: string | null,
): string[] {
  const path: string[] = [];
  const guard = new Set<string>();
  let current = folderId;
  while (current !== null) {
    if (guard.has(current)) {
      throw new Error('Cannot export OPML because the folder hierarchy contains a cycle.');
    }
    const folder = foldersById.get(current);
    if (folder === undefined) {
      throw new Error('Cannot export OPML because a feed references a missing folder.');
    }
    guard.add(current);
    path.unshift(folder.name);
    current = folder.parentId;
  }
  return path;
}

function countStatus(items: readonly OpmlPreviewItem[], status: OpmlPreviewItem['status']): number {
  return items.filter((item) => item.status === status).length;
}

function countImportStatus(items: readonly OpmlImportItem[], status: OpmlImportItem['status']): number {
  return items.filter((item) => item.status === status).length;
}
