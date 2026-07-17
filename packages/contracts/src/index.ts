import { z } from 'zod';

export const DEFAULT_FEED_REFRESH_INTERVAL_MS = 30 * 60 * 1_000;

export const serverEnvironmentSchema = z.enum(['development', 'test', 'production']);

export const apiSuccessEnvelopeSchema = z.object({
  success: z.literal(true),
  data: z.unknown(),
});

export const apiErrorResponseSchema = z.object({
  success: z.literal(false),
  error: z.object({
    code: z.string().min(1),
    message: z.string().min(1),
    requestId: z.string().min(1),
  }),
});

export const serviceIndexResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    serviceName: z.string().min(1),
    serviceVersion: z.string().min(1),
    endpoints: z.array(z.string().startsWith('/')),
    requestId: z.string().min(1),
  }),
});

export const healthResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    status: z.literal('ok'),
    serviceName: z.string().min(1),
    serviceVersion: z.string().min(1),
    environment: serverEnvironmentSchema,
    uptimeMs: z.number().int().nonnegative(),
    timestampMs: z.number().int().nonnegative(),
    requestId: z.string().min(1),
  }),
});

export const appMetadataSchema = z.object({
  productName: z.string().min(1),
  version: z.string().min(1),
  platform: z.enum([
    'aix',
    'android',
    'darwin',
    'freebsd',
    'haiku',
    'linux',
    'openbsd',
    'sunos',
    'win32',
    'cygwin',
    'netbsd',
  ]),
});

export const sidecarReadyEventSchema = z.object({
  type: z.literal('sidecar-ready'),
  protocolVersion: z.literal(1),
  host: z.literal('127.0.0.1'),
  port: z.number().int().min(1).max(65_535),
  pid: z.number().int().positive(),
  serviceName: z.string().min(1),
  serviceVersion: z.string().min(1),
});

export const sidecarStartupStageSchema = z.enum(['configuration', 'migration', 'listen', 'scheduler', 'startup']);

export const sidecarFailureEventSchema = z.object({
  type: z.literal('sidecar-failure'),
  protocolVersion: z.literal(1),
  stage: sidecarStartupStageSchema,
  message: z.string().min(1),
});

export const localServiceErrorSchema = z.object({
  stage: z.enum([
    'resolve-executable',
    'spawn',
    'configuration',
    'migration',
    'listen',
    'scheduler',
    'startup',
    'health',
    'runtime',
  ]),
  message: z.string().min(1),
  exitCode: z.number().int().nullable(),
});

export const localServiceStatusSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('starting') }),
  z.object({ status: z.literal('ready') }),
  z.object({ status: z.literal('failed'), error: localServiceErrorSchema }),
  z.object({ status: z.literal('interrupted'), error: localServiceErrorSchema }),
]);

const unixTimestampMsSchema = z.number().int().nonnegative();
const nullableHttpUrlSchema = z
  .url()
  .refine(
    (value) => URL.canParse(value) && ['http:', 'https:'].includes(new URL(value).protocol),
    'Expected an HTTP(S) URL',
  )
  .nullable();

export const feedFormatSchema = z.enum(['rss', 'atom', 'json-feed']);
export const feedFetchStatusSchema = z.enum(['updated', 'unchanged', 'not-modified']);
export const feedErrorCodeSchema = z.enum([
  'FEED_URL_BLOCKED',
  'FEED_REDIRECT_BLOCKED',
  'FEED_FETCH_FAILED',
  'FEED_HTTP_ERROR',
  'FEED_FORMAT_UNSUPPORTED',
  'FEED_PARSE_FAILED',
]);
export const feedDiscoveryErrorCodeSchema = z.enum([
  'FEED_DISCOVERY_NO_CANDIDATES',
  'FEED_DISCOVERY_UNSUPPORTED_DOCUMENT',
  'FEED_DISCOVERY_INVALID_CANDIDATE',
]);

export const feedLastErrorSchema = z.object({
  code: feedErrorCodeSchema,
  message: z.string().min(1),
  atMs: unixTimestampMsSchema,
});

export const feedSchema = z.object({
  id: z.string().min(1),
  url: nullableHttpUrlSchema.unwrap(),
  siteUrl: nullableHttpUrlSchema,
  title: z.string().min(1),
  description: z.string().min(1).nullable(),
  format: feedFormatSchema,
  folderId: z.string().min(1).nullable(),
  lastCheckedAtMs: unixTimestampMsSchema,
  lastSuccessfulAtMs: unixTimestampMsSchema.nullable(),
  lastHttpStatus: z.number().int().min(100).max(599).nullable(),
  consecutiveFailureCount: z.number().int().nonnegative(),
  lastError: feedLastErrorSchema.nullable(),
  entryCount: z.number().int().nonnegative(),
  createdAtMs: unixTimestampMsSchema,
});

export const entrySchema = z.object({
  id: z.string().min(1),
  feedId: z.string().min(1),
  sourceKey: z.string().min(1),
  url: nullableHttpUrlSchema,
  title: z.string().min(1),
  author: z.string().min(1).nullable(),
  summary: z.string().min(1).nullable(),
  contentHtml: z.string().min(1).nullable(),
  contentText: z.string().min(1).nullable(),
  publishedAtMs: unixTimestampMsSchema.nullable(),
  updatedAtMs: unixTimestampMsSchema.nullable(),
  createdAtMs: unixTimestampMsSchema,
});

export const createFeedRequestSchema = z.object({
  url: nullableHttpUrlSchema.unwrap(),
});

export const feedDiscoveryRequestSchema = z
  .object({
    url: nullableHttpUrlSchema.unwrap(),
  })
  .strict();

export const feedDiscoveryCandidateSchema = z
  .object({
    url: nullableHttpUrlSchema.unwrap(),
    title: z
      .string()
      .min(1)
      .refine((value) => value === value.trim(), 'Feed discovery candidate titles must be trimmed')
      .nullable(),
    format: feedFormatSchema,
  })
  .strict();

export const feedDiscoveryResponseSchema = z
  .object({
    success: z.literal(true),
    data: z.object({ candidates: z.array(feedDiscoveryCandidateSchema).min(1) }).strict(),
  })
  .strict();

export const feedDiscoveryActionResultSchema = z.union([feedDiscoveryResponseSchema, apiErrorResponseSchema]);

const feedMutationResultSchema = z.object({
  feed: feedSchema,
  status: feedFetchStatusSchema,
  checkedAtMs: unixTimestampMsSchema,
  insertedEntryCount: z.number().int().nonnegative(),
});

export const createFeedResponseSchema = z.object({
  success: z.literal(true),
  data: feedMutationResultSchema,
});

export const refreshFeedResponseSchema = z.object({
  success: z.literal(true),
  data: feedMutationResultSchema,
});

export const feedListResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({ feeds: z.array(feedSchema) }),
});

export const feedResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({ feed: feedSchema }),
});

export const feedEntriesQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().min(1).optional(),
});

export const entriesQuerySchema = feedEntriesQuerySchema;

export const feedEntriesResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    entries: z.array(entrySchema),
    nextCursor: z.string().min(1).nullable(),
  }),
});

export const entriesResponseSchema = feedEntriesResponseSchema;

export const feedAlreadyExistsErrorResponseSchema = z.object({
  success: z.literal(false),
  error: z.object({
    code: z.literal('FEED_ALREADY_EXISTS'),
    message: z.string().min(1),
    requestId: z.string().min(1),
    existingFeedId: z.string().min(1),
  }),
});

export const createFeedActionResultSchema = z.union([
  createFeedResponseSchema,
  feedAlreadyExistsErrorResponseSchema,
  apiErrorResponseSchema,
]);
export const refreshFeedActionResultSchema = z.union([refreshFeedResponseSchema, apiErrorResponseSchema]);
export const feedListActionResultSchema = z.union([feedListResponseSchema, apiErrorResponseSchema]);
export const feedActionResultSchema = z.union([feedResponseSchema, apiErrorResponseSchema]);
export const feedEntriesActionResultSchema = z.union([feedEntriesResponseSchema, apiErrorResponseSchema]);
export const entriesActionResultSchema = z.union([entriesResponseSchema, apiErrorResponseSchema]);

const folderNameSchema = z
  .string()
  .min(1)
  .refine((value) => value === value.trim(), 'Folder names must not have leading or trailing whitespace');

export const folderSchema = z
  .object({
    id: z.string().min(1),
    parentId: z.string().min(1).nullable(),
    name: folderNameSchema,
    createdAtMs: unixTimestampMsSchema,
  })
  .strict();

export const folderListSchema = z.array(folderSchema).superRefine((folders, context) => {
  const indexById = new Map<string, number>();
  for (const [index, folder] of folders.entries()) {
    const existingIndex = indexById.get(folder.id);
    if (existingIndex !== undefined) {
      context.addIssue({
        code: 'custom',
        message: `Cannot list folders because the folder id duplicates item ${existingIndex}.`,
        path: [index, 'id'],
      });
      continue;
    }
    indexById.set(folder.id, index);
  }

  for (const [index, folder] of folders.entries()) {
    const visited = new Set<string>();
    let current = folder;
    while (current.parentId !== null) {
      if (visited.has(current.id)) {
        context.addIssue({
          code: 'custom',
          message: 'Cannot list folders because the folder hierarchy contains a cycle.',
          path: [index, 'parentId'],
        });
        break;
      }
      visited.add(current.id);
      const parentIndex = indexById.get(current.parentId);
      if (parentIndex === undefined) {
        context.addIssue({
          code: 'custom',
          message: 'Cannot list folders because a folder references a missing parent.',
          path: [index, 'parentId'],
        });
        break;
      }
      const parent = folders[parentIndex];
      if (parent === undefined) {
        context.addIssue({
          code: 'custom',
          message: 'Cannot list folders because a resolved parent is missing.',
          path: [index, 'parentId'],
        });
        break;
      }
      current = parent;
    }
  }
});

export const folderListResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({ folders: folderListSchema }),
});

export const folderListActionResultSchema = z.union([folderListResponseSchema, apiErrorResponseSchema]);

export const OPML_MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;

const utf8Encoder = new TextEncoder();

export function isOpmlDocumentWithinByteLimit(document: string): boolean {
  return utf8Encoder.encode(document).byteLength <= OPML_MAX_DOCUMENT_BYTES;
}

export const opmlDocumentRequestSchema = z
  .object({
    document: z
      .string()
      .min(1)
      .refine(isOpmlDocumentWithinByteLimit, `OPML document exceeds ${OPML_MAX_DOCUMENT_BYTES} bytes`),
  })
  .strict();

export const opmlItemErrorSchema = z.object({
  code: z.string().min(1),
  message: z.string().min(1),
});

export const opmlFolderPathSchema = z.array(folderNameSchema);

export const opmlPreviewItemStatusSchema = z.enum(['candidate', 'duplicate', 'invalid']);

export const opmlPreviewItemSchema = z
  .object({
    index: z.number().int().nonnegative(),
    title: z.string().min(1).nullable(),
    xmlUrl: z.string().min(1).nullable(),
    siteUrl: z.string().min(1).nullable(),
    folderPath: opmlFolderPathSchema,
    status: opmlPreviewItemStatusSchema,
    existingFeedId: z.string().min(1).nullable(),
    error: opmlItemErrorSchema.nullable(),
  })
  .refine((value) => value.status === 'duplicate' || value.existingFeedId === null, {
    message: 'existingFeedId must be null for candidate or invalid preview items',
    path: ['existingFeedId'],
  })
  .refine((value) => (value.status === 'invalid') === (value.error !== null), {
    message: 'error must be present only for invalid preview items',
    path: ['error'],
  })
  .refine(
    (value) =>
      value.status === 'invalid' ||
      (value.xmlUrl !== null && nullableHttpUrlSchema.unwrap().safeParse(value.xmlUrl).success),
    {
      message: 'candidate and duplicate preview items must carry a normalized HTTP(S) URL',
      path: ['xmlUrl'],
    },
  );

export const opmlPreviewSummarySchema = z.object({
  folderCount: z.number().int().nonnegative(),
  subscriptionCount: z.number().int().nonnegative(),
  candidateCount: z.number().int().nonnegative(),
  duplicateCount: z.number().int().nonnegative(),
  invalidCount: z.number().int().nonnegative(),
});

export const opmlPreviewSchema = z
  .object({
    summary: opmlPreviewSummarySchema,
    items: z.array(opmlPreviewItemSchema),
  })
  .refine((value) => value.summary.subscriptionCount === value.items.length, {
    message: 'subscriptionCount must match the number of preview items',
    path: ['summary', 'subscriptionCount'],
  })
  .refine(
    (value) => value.summary.candidateCount === value.items.filter((item) => item.status === 'candidate').length,
    { message: 'candidateCount must match candidate items', path: ['summary', 'candidateCount'] },
  )
  .refine(
    (value) => value.summary.duplicateCount === value.items.filter((item) => item.status === 'duplicate').length,
    { message: 'duplicateCount must match duplicate items', path: ['summary', 'duplicateCount'] },
  )
  .refine((value) => value.summary.invalidCount === value.items.filter((item) => item.status === 'invalid').length, {
    message: 'invalidCount must match invalid items',
    path: ['summary', 'invalidCount'],
  });

export const opmlPreviewResponseSchema = z.object({
  success: z.literal(true),
  data: opmlPreviewSchema,
});

export const opmlImportItemStatusSchema = z.enum(['created', 'duplicate', 'failed']);

export const opmlImportItemSchema = z
  .object({
    index: z.number().int().nonnegative(),
    normalizedUrl: nullableHttpUrlSchema,
    folderPath: opmlFolderPathSchema,
    status: opmlImportItemStatusSchema,
    feedId: z.string().min(1).nullable(),
    error: opmlItemErrorSchema.nullable(),
  })
  .refine(
    (value) =>
      (value.status === 'created' && value.feedId !== null) ||
      value.status === 'duplicate' ||
      (value.status === 'failed' && value.feedId === null),
    {
      message: 'feedId is required for created, optional for duplicate, and forbidden for failed import items',
      path: ['feedId'],
    },
  )
  .refine((value) => (value.status === 'failed') === (value.error !== null), {
    message: 'error must be present only for failed import items',
    path: ['error'],
  })
  .refine((value) => value.status === 'failed' || value.normalizedUrl !== null, {
    message: 'normalizedUrl must be present for created or duplicate import items',
    path: ['normalizedUrl'],
  });

export const opmlImportSummarySchema = z.object({
  createdCount: z.number().int().nonnegative(),
  duplicateCount: z.number().int().nonnegative(),
  failedCount: z.number().int().nonnegative(),
});

export const opmlImportResultSchema = z
  .object({
    summary: opmlImportSummarySchema,
    items: z.array(opmlImportItemSchema),
  })
  .refine((value) => value.summary.createdCount === value.items.filter((item) => item.status === 'created').length, {
    message: 'createdCount must match created items',
    path: ['summary', 'createdCount'],
  })
  .refine(
    (value) => value.summary.duplicateCount === value.items.filter((item) => item.status === 'duplicate').length,
    { message: 'duplicateCount must match duplicate items', path: ['summary', 'duplicateCount'] },
  )
  .refine((value) => value.summary.failedCount === value.items.filter((item) => item.status === 'failed').length, {
    message: 'failedCount must match failed items',
    path: ['summary', 'failedCount'],
  });

export const opmlImportResponseSchema = z.object({
  success: z.literal(true),
  data: opmlImportResultSchema,
});

export const opmlExportSchema = z.object({
  document: z
    .string()
    .min(1)
    .refine(isOpmlDocumentWithinByteLimit, `OPML document exceeds ${OPML_MAX_DOCUMENT_BYTES} bytes`),
  suggestedFileName: z.string().min(1),
});

export const opmlExportResponseSchema = z.object({
  success: z.literal(true),
  data: opmlExportSchema,
});

export const opmlPreviewActionResultSchema = z.union([opmlPreviewResponseSchema, apiErrorResponseSchema]);
export const opmlImportActionResultSchema = z.union([opmlImportResponseSchema, apiErrorResponseSchema]);
export const opmlExportActionResultSchema = z.union([opmlExportResponseSchema, apiErrorResponseSchema]);

export const opmlImportSessionSchema = z
  .object({
    sessionId: z.string().min(1),
    fileName: z.string().min(1),
    preview: opmlPreviewSchema,
  })
  .strict();

export const opmlSelectImportResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('canceled') }).strict(),
  z.object({ status: z.literal('selected'), session: opmlImportSessionSchema }).strict(),
]);

export const opmlCancelImportResultSchema = z.object({ status: z.literal('canceled') }).strict();

export const opmlExportFileResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('canceled') }).strict(),
  z.object({ status: z.literal('saved'), fileName: z.string().min(1) }).strict(),
]);

export const mediaCacheStatusSchema = z.object({
  byteCount: z.number().int().nonnegative(),
  entryCount: z.number().int().nonnegative(),
  maxByteCount: z.number().int().positive(),
});

export const mediaCacheResponseSchema = z.object({
  success: z.literal(true),
  data: mediaCacheStatusSchema,
});

export const mediaCacheActionResultSchema = z.union([mediaCacheResponseSchema, apiErrorResponseSchema]);

export type ApiErrorResponse = z.infer<typeof apiErrorResponseSchema>;
export type AppMetadata = z.infer<typeof appMetadataSchema>;
export type CreateFeedRequest = z.infer<typeof createFeedRequestSchema>;
export type CreateFeedActionResult = z.infer<typeof createFeedActionResultSchema>;
export type CreateFeedResponse = z.infer<typeof createFeedResponseSchema>;
export type Entry = z.infer<typeof entrySchema>;
export type EntriesActionResult = z.infer<typeof entriesActionResultSchema>;
export type EntriesQuery = z.infer<typeof entriesQuerySchema>;
export type EntriesResponse = z.infer<typeof entriesResponseSchema>;
export type Feed = z.infer<typeof feedSchema>;
export type FeedDiscoveryActionResult = z.infer<typeof feedDiscoveryActionResultSchema>;
export type FeedDiscoveryCandidate = z.infer<typeof feedDiscoveryCandidateSchema>;
export type FeedDiscoveryErrorCode = z.infer<typeof feedDiscoveryErrorCodeSchema>;
export type FeedDiscoveryRequest = z.infer<typeof feedDiscoveryRequestSchema>;
export type FeedDiscoveryResponse = z.infer<typeof feedDiscoveryResponseSchema>;
export type FeedAlreadyExistsErrorResponse = z.infer<typeof feedAlreadyExistsErrorResponseSchema>;
export type FeedActionResult = z.infer<typeof feedActionResultSchema>;
export type FeedEntriesActionResult = z.infer<typeof feedEntriesActionResultSchema>;
export type FeedEntriesQuery = z.infer<typeof feedEntriesQuerySchema>;
export type FeedEntriesResponse = z.infer<typeof feedEntriesResponseSchema>;
export type FeedErrorCode = z.infer<typeof feedErrorCodeSchema>;
export type FeedFetchStatus = z.infer<typeof feedFetchStatusSchema>;
export type FeedFormat = z.infer<typeof feedFormatSchema>;
export type FeedLastError = z.infer<typeof feedLastErrorSchema>;
export type FeedListResponse = z.infer<typeof feedListResponseSchema>;
export type FeedListActionResult = z.infer<typeof feedListActionResultSchema>;
export type FeedResponse = z.infer<typeof feedResponseSchema>;
export type HealthResponse = z.infer<typeof healthResponseSchema>;
export type LocalServiceError = z.infer<typeof localServiceErrorSchema>;
export type LocalServiceStatus = z.infer<typeof localServiceStatusSchema>;
export type Folder = z.infer<typeof folderSchema>;
export type FolderListResponse = z.infer<typeof folderListResponseSchema>;
export type FolderListActionResult = z.infer<typeof folderListActionResultSchema>;
export type OpmlDocumentRequest = z.infer<typeof opmlDocumentRequestSchema>;
export type OpmlItemError = z.infer<typeof opmlItemErrorSchema>;
export type OpmlPreviewItem = z.infer<typeof opmlPreviewItemSchema>;
export type OpmlPreviewItemStatus = z.infer<typeof opmlPreviewItemStatusSchema>;
export type OpmlPreviewSummary = z.infer<typeof opmlPreviewSummarySchema>;
export type OpmlPreview = z.infer<typeof opmlPreviewSchema>;
export type OpmlPreviewResponse = z.infer<typeof opmlPreviewResponseSchema>;
export type OpmlPreviewActionResult = z.infer<typeof opmlPreviewActionResultSchema>;
export type OpmlImportItem = z.infer<typeof opmlImportItemSchema>;
export type OpmlImportItemStatus = z.infer<typeof opmlImportItemStatusSchema>;
export type OpmlImportSummary = z.infer<typeof opmlImportSummarySchema>;
export type OpmlImportResult = z.infer<typeof opmlImportResultSchema>;
export type OpmlImportResponse = z.infer<typeof opmlImportResponseSchema>;
export type OpmlImportActionResult = z.infer<typeof opmlImportActionResultSchema>;
export type OpmlExport = z.infer<typeof opmlExportSchema>;
export type OpmlExportResponse = z.infer<typeof opmlExportResponseSchema>;
export type OpmlExportActionResult = z.infer<typeof opmlExportActionResultSchema>;
export type OpmlImportSession = z.infer<typeof opmlImportSessionSchema>;
export type OpmlSelectImportResult = z.infer<typeof opmlSelectImportResultSchema>;
export type OpmlCancelImportResult = z.infer<typeof opmlCancelImportResultSchema>;
export type OpmlExportFileResult = z.infer<typeof opmlExportFileResultSchema>;
export type MediaCacheActionResult = z.infer<typeof mediaCacheActionResultSchema>;
export type MediaCacheResponse = z.infer<typeof mediaCacheResponseSchema>;
export type MediaCacheStatus = z.infer<typeof mediaCacheStatusSchema>;
export type ServerEnvironment = z.infer<typeof serverEnvironmentSchema>;
export type ServiceIndexResponse = z.infer<typeof serviceIndexResponseSchema>;
export type SidecarFailureEvent = z.infer<typeof sidecarFailureEventSchema>;
export type SidecarReadyEvent = z.infer<typeof sidecarReadyEventSchema>;
export type SidecarStartupStage = z.infer<typeof sidecarStartupStageSchema>;
export type RefreshFeedResponse = z.infer<typeof refreshFeedResponseSchema>;
export type RefreshFeedActionResult = z.infer<typeof refreshFeedActionResultSchema>;
