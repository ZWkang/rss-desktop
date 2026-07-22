import {
  parseReadingDataDocument,
  readingDataDocumentSchema,
  serializeReadingDataDocument,
  type ReadingDataDocument,
  type ReadingDataExport,
  type ReadingDataPreview,
} from '@agent-collab/contracts';

import type { ReadingDataRepository } from '../db/reading-data-repository';

export type ReadingDataService = {
  export: () => ReadingDataExport;
  preview: (document: string) => ReadingDataPreview;
  restore: (document: string) => ReadingDataPreview;
};

export class ReadingDataServiceError extends Error {
  constructor(
    readonly code: 'READING_DATA_INVALID_DOCUMENT',
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'ReadingDataServiceError';
  }
}

export type CreateReadingDataServiceOptions = {
  repository: ReadingDataRepository;
  normalizeFeedUrl: (url: string) => string;
  now?: () => number;
};

const EXPORT_FILE_NAME = 'agent-collab-reading-data.json';

export function createReadingDataService(options: CreateReadingDataServiceOptions): ReadingDataService {
  const now = options.now ?? Date.now;
  return {
    export: () => ({
      document: serializeReadingDataDocument(options.repository.exportDocument(now())),
      suggestedFileName: EXPORT_FILE_NAME,
    }),
    preview: (source) => options.repository.preview(parseAndNormalize(source, options.normalizeFeedUrl)),
    restore: (source) => options.repository.restore(parseAndNormalize(source, options.normalizeFeedUrl), now()),
  };
}

function parseAndNormalize(source: string, normalizeFeedUrl: (url: string) => string): ReadingDataDocument {
  try {
    const document = parseReadingDataDocument(source);
    const normalized = readingDataDocumentSchema.parse({
      ...document,
      entries: document.entries.map((entry) => ({
        ...entry,
        identity: { ...entry.identity, feedUrl: normalizeFeedUrl(entry.identity.feedUrl) },
      })),
      scopePositions: document.scopePositions.map((position) => ({
        scope:
          position.scope.kind === 'feed'
            ? { ...position.scope, feedUrl: normalizeFeedUrl(position.scope.feedUrl) }
            : position.scope,
        anchorIdentity:
          position.anchorIdentity === null
            ? null
            : { ...position.anchorIdentity, feedUrl: normalizeFeedUrl(position.anchorIdentity.feedUrl) },
      })),
    });
    return normalized;
  } catch (error) {
    if (error instanceof ReadingDataServiceError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    throw new ReadingDataServiceError('READING_DATA_INVALID_DOCUMENT', message ?? 'Invalid reading data document', {
      cause: error,
    });
  }
}
