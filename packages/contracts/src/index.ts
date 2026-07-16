import { z } from 'zod';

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

export const sidecarStartupStageSchema = z.enum(['configuration', 'migration', 'listen', 'startup']);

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
  .refine((value) => ['http:', 'https:'].includes(new URL(value).protocol), 'Expected an HTTP(S) URL')
  .nullable();

export const feedFormatSchema = z.enum(['rss', 'atom', 'json-feed']);
export const feedFetchStatusSchema = z.enum(['updated', 'unchanged']);
export const feedErrorCodeSchema = z.enum([
  'FEED_URL_BLOCKED',
  'FEED_REDIRECT_BLOCKED',
  'FEED_FETCH_FAILED',
  'FEED_HTTP_ERROR',
  'FEED_FORMAT_UNSUPPORTED',
  'FEED_PARSE_FAILED',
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
  lastCheckedAtMs: unixTimestampMsSchema,
  lastSuccessfulAtMs: unixTimestampMsSchema.nullable(),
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
