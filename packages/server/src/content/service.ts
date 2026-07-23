import { randomUUID } from 'node:crypto';

import type { EntryContentDetail, EntryContentExtractionStatus } from '@agent-collab/contracts';

import type { ContentRepository } from '../db/content-repository';
import { ContentOperationError } from './errors';
import {
  CONTENT_EXTRACTOR_VERSION,
  extractArticleContent,
  type ExtractedArticleContent,
  type ExtractArticleContentInput,
} from './extractor';
import { fetchContentDocument, type ContentFetchResult } from './fetcher';

export type ContentExtractionResult = {
  status: EntryContentExtractionStatus;
  detail: EntryContentDetail;
};

export type ContentService = {
  getEntryContent: (entryId: string) => EntryContentDetail;
  extractEntryContent: (entryId: string) => Promise<ContentExtractionResult>;
};

export type CreateContentServiceOptions = {
  repository: ContentRepository;
  extractorVersion?: string;
  fetchDocument?: (url: string) => Promise<ContentFetchResult>;
  extractContent?: (input: ExtractArticleContentInput) => ExtractedArticleContent;
  clock?: () => number;
  createId?: () => string;
};

export function createContentService(options: CreateContentServiceOptions): ContentService {
  const extractorVersion = options.extractorVersion ?? CONTENT_EXTRACTOR_VERSION;
  const fetchDocument = options.fetchDocument ?? fetchContentDocument;
  const extractContent = options.extractContent ?? extractArticleContent;
  const clock = options.clock ?? Date.now;
  const createId = options.createId ?? randomUUID;
  const inFlight = new Map<string, Promise<ContentExtractionResult>>();

  const getEntryContent = (entryId: string): EntryContentDetail => {
    const detail = options.repository.getDetail(entryId, extractorVersion);
    if (detail === null) {
      throw new ContentOperationError('CONTENT_ENTRY_NOT_FOUND', `Entry not found: ${entryId}`);
    }
    return detail;
  };

  const extractEntryContent = (entryId: string): Promise<ContentExtractionResult> => {
    const target = options.repository.getExtractionTarget(entryId);
    if (target === null) {
      throw new ContentOperationError('CONTENT_ENTRY_NOT_FOUND', `Entry not found: ${entryId}`);
    }
    const key = `${target.entryId}:${target.baseRevisionId}:${extractorVersion}`;
    const existing = inFlight.get(key);
    if (existing !== undefined) return existing;

    const extraction = (async (): Promise<ContentExtractionResult> => {
      try {
        if (target.sourceUrl === null) {
          throw new ContentOperationError(
            'CONTENT_SOURCE_URL_MISSING',
            `Entry current revision has no source URL: ${entryId}`,
          );
        }
        const fetched = await fetchDocument(target.sourceUrl);
        const extracted = extractContent({
          body: fetched.body,
          finalUrl: fetched.finalUrl,
          contentType: fetched.contentType,
        });
        return options.repository.recordSuccess({
          entryId: target.entryId,
          baseRevisionId: target.baseRevisionId,
          extractorVersion,
          snapshotId: createId(),
          sourceUrl: target.sourceUrl,
          finalUrl: fetched.finalUrl,
          title: extracted.title,
          byline: extracted.byline,
          excerpt: extracted.excerpt,
          contentHtml: extracted.contentHtml,
          contentText: extracted.contentText,
          contentHash: extracted.contentHash,
          attemptedAtMs: clock(),
          httpStatus: fetched.httpStatus,
        });
      } catch (error) {
        if (error instanceof ContentOperationError && shouldPersistFailure(error)) {
          options.repository.recordFailure({
            entryId: target.entryId,
            baseRevisionId: target.baseRevisionId,
            extractorVersion,
            attemptedAtMs: clock(),
            httpStatus: error.upstreamHttpStatus,
            error: { code: error.code, message: error.message },
          });
        }
        throw error;
      }
    })();
    inFlight.set(key, extraction);
    const cleanup = (): void => {
      if (inFlight.get(key) === extraction) inFlight.delete(key);
    };
    void extraction.then(cleanup, cleanup);
    return extraction;
  };

  return { getEntryContent, extractEntryContent };
}

function shouldPersistFailure(error: ContentOperationError): boolean {
  return error.code !== 'CONTENT_ENTRY_NOT_FOUND' && error.code !== 'CONTENT_BASE_REVISION_CHANGED';
}
