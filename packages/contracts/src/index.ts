import { z } from 'zod';

import { agentRequestIdSchema, agentToolErrorEnvelopeSchema } from './agent-mcp-contracts';

export * from './agent-mcp-contracts';
export * from './reading-data-contracts';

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

export const desktopRuntimeSettingsSchema = z
  .object({
    preventSystemSleep: z.boolean(),
  })
  .strict();

export const updateDesktopRuntimeSettingsSchema = desktopRuntimeSettingsSchema;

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
    'event-stream',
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
export const ruleEvaluationEnqueueStatusSchema = z.enum(['not-needed', 'pending', 'failed-to-enqueue']);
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

export const entryRevisionSourceKindSchema = z.literal('feed');

export const entryRevisionSummarySchema = z
  .object({
    id: z.string().min(1),
    entryId: z.string().min(1),
    sequenceNo: z.number().int().positive(),
    sourceKind: entryRevisionSourceKindSchema,
    sourceUpdatedAtMs: unixTimestampMsSchema.nullable(),
    discoveredAtMs: unixTimestampMsSchema,
    isCurrent: z.boolean(),
  })
  .strict();

export const entryRevisionSnapshotSchema = entryRevisionSummarySchema
  .extend({
    url: nullableHttpUrlSchema,
    title: z.string().min(1),
    author: z.string().min(1).nullable(),
    summary: z.string().min(1).nullable(),
    bodyText: z.string(),
    publishedAtMs: unixTimestampMsSchema.nullable(),
    updatedAtMs: unixTimestampMsSchema.nullable(),
  })
  .strict();

export const entryRevisionDiffFieldSchema = z.enum(['url', 'title', 'author', 'summary', 'published-at', 'body']);

export const entryRevisionDiffSegmentSchema = z
  .object({
    kind: z.enum(['equal', 'insert', 'delete']),
    text: z.string().min(1),
  })
  .strict();

export const entryRevisionDiffSchema = z
  .object({
    field: entryRevisionDiffFieldSchema,
    segments: z.array(entryRevisionDiffSegmentSchema).min(1),
  })
  .strict();

export const entryRevisionPageSchema = z
  .object({
    revisions: z.array(entryRevisionSummarySchema),
    nextCursor: z.string().min(1).nullable(),
  })
  .strict();

export const entryRevisionDetailSchema = z
  .object({
    revision: entryRevisionSnapshotSchema,
    previousRevisionId: z.string().min(1).nullable(),
    diff: z.array(entryRevisionDiffSchema),
  })
  .strict();

export const entryRevisionListQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    cursor: z.string().min(1).optional(),
  })
  .strict();

export const entryRevisionPageResponseSchema = z
  .object({
    success: z.literal(true),
    data: entryRevisionPageSchema,
  })
  .strict();

export const entryRevisionDetailResponseSchema = z
  .object({
    success: z.literal(true),
    data: entryRevisionDetailSchema,
  })
  .strict();

export const entryRevisionPageActionResultSchema = z.union([entryRevisionPageResponseSchema, apiErrorResponseSchema]);
export const entryRevisionDetailActionResultSchema = z.union([
  entryRevisionDetailResponseSchema,
  apiErrorResponseSchema,
]);

const contentHttpUrlSchema = z.url().refine((value) => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return (
    (url.protocol === 'http:' || url.protocol === 'https:') && url.username.length === 0 && url.password.length === 0
  );
}, 'Expected an HTTP(S) URL without embedded credentials');

export const contentErrorCodeSchema = z.enum([
  'CONTENT_ENTRY_NOT_FOUND',
  'CONTENT_SOURCE_URL_MISSING',
  'CONTENT_URL_BLOCKED',
  'CONTENT_REDIRECT_BLOCKED',
  'CONTENT_FETCH_FAILED',
  'CONTENT_HTTP_ERROR',
  'CONTENT_TYPE_BLOCKED',
  'CONTENT_TOO_LARGE',
  'CONTENT_PARSE_FAILED',
  'CONTENT_NO_ARTICLE',
  'CONTENT_BASE_REVISION_CHANGED',
]);

export const contentErrorSchema = z
  .object({
    code: contentErrorCodeSchema,
    message: z.string().min(1),
  })
  .strict();

export const entryContentSnapshotSchema = z
  .object({
    id: z.string().min(1),
    entryId: z.string().min(1),
    baseRevisionId: z.string().min(1),
    extractorVersion: z.string().min(1),
    sourceUrl: contentHttpUrlSchema,
    finalUrl: contentHttpUrlSchema,
    title: z.string().min(1).nullable(),
    byline: z.string().min(1).nullable(),
    excerpt: z.string().min(1).nullable(),
    contentHtml: z.string().min(1),
    contentText: z.string().min(1),
    contentHash: z
      .string()
      .length(64)
      .regex(/^[0-9a-f]{64}$/),
    extractedAtMs: unixTimestampMsSchema,
  })
  .strict();

const notRequestedContentExtractionStateSchema = z
  .object({
    status: z.literal('not-requested'),
    baseRevisionId: z.string().min(1),
    currentExtractorVersion: z.string().min(1),
    latestSnapshot: z.null(),
  })
  .strict();

const succeededContentExtractionStateSchema = z
  .object({
    status: z.literal('succeeded'),
    baseRevisionId: z.string().min(1),
    lastExtractorVersion: z.string().min(1),
    lastAttemptedAtMs: unixTimestampMsSchema,
    lastHttpStatus: z.number().int().min(100).max(599).nullable(),
    latestSnapshot: entryContentSnapshotSchema,
  })
  .strict();

const failedContentExtractionStateSchema = z
  .object({
    status: z.literal('failed'),
    baseRevisionId: z.string().min(1),
    lastExtractorVersion: z.string().min(1),
    lastAttemptedAtMs: unixTimestampMsSchema,
    lastHttpStatus: z.number().int().min(100).max(599).nullable(),
    lastError: contentErrorSchema,
    latestSnapshot: entryContentSnapshotSchema.nullable(),
  })
  .strict();

export const entryContentExtractionStateSchema = z
  .discriminatedUnion('status', [
    notRequestedContentExtractionStateSchema,
    succeededContentExtractionStateSchema,
    failedContentExtractionStateSchema,
  ])
  .superRefine((state, context) => {
    if (state.latestSnapshot !== null && state.latestSnapshot.baseRevisionId !== state.baseRevisionId) {
      context.addIssue({
        code: 'custom',
        message: 'Latest content snapshot must belong to the extraction state base revision',
        path: ['latestSnapshot', 'baseRevisionId'],
      });
    }
  });

export const entryEffectiveContentSchema = z.discriminatedUnion('source', [
  z
    .object({
      source: z.literal('web-snapshot'),
      contentHtml: z.string().min(1),
      contentText: z.string().min(1),
      snapshotId: z.string().min(1),
    })
    .strict(),
  z
    .object({
      source: z.literal('feed-html'),
      contentHtml: z.string().min(1),
      contentText: z.string().min(1).nullable(),
      snapshotId: z.null(),
    })
    .strict(),
  z
    .object({
      source: z.literal('feed-text'),
      contentHtml: z.null(),
      contentText: z.string().min(1),
      snapshotId: z.null(),
    })
    .strict(),
  z
    .object({
      source: z.literal('feed-summary'),
      contentHtml: z.null(),
      contentText: z.string().min(1),
      snapshotId: z.null(),
    })
    .strict(),
  z
    .object({
      source: z.literal('none'),
      contentHtml: z.null(),
      contentText: z.null(),
      snapshotId: z.null(),
    })
    .strict(),
]);

export const entryContentDetailSchema = z
  .object({
    entryId: z.string().min(1),
    baseRevisionId: z.string().min(1),
    currentExtractorVersion: z.string().min(1),
    sourceUrl: contentHttpUrlSchema.nullable(),
    extractionState: entryContentExtractionStateSchema,
    effectiveContent: entryEffectiveContentSchema,
  })
  .strict()
  .superRefine((detail, context) => {
    if (detail.extractionState.baseRevisionId !== detail.baseRevisionId) {
      context.addIssue({
        code: 'custom',
        message: 'Extraction state must belong to the detail base revision',
        path: ['extractionState', 'baseRevisionId'],
      });
    }
    if (
      detail.extractionState.status === 'not-requested' &&
      detail.extractionState.currentExtractorVersion !== detail.currentExtractorVersion
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Not-requested state must expose the current extractor version',
        path: ['extractionState', 'currentExtractorVersion'],
      });
    }

    const latestSnapshot = detail.extractionState.latestSnapshot;
    if (
      latestSnapshot !== null &&
      (latestSnapshot.entryId !== detail.entryId || latestSnapshot.baseRevisionId !== detail.baseRevisionId)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Latest content snapshot must belong to the detail Entry and base revision',
        path: ['extractionState', 'latestSnapshot'],
      });
    }
    if (latestSnapshot !== null && detail.effectiveContent.source !== 'web-snapshot') {
      context.addIssue({
        code: 'custom',
        message: 'A latest web snapshot must be the effective content source',
        path: ['effectiveContent', 'source'],
      });
    }
    if (detail.effectiveContent.source === 'web-snapshot') {
      if (latestSnapshot === null || latestSnapshot.id !== detail.effectiveContent.snapshotId) {
        context.addIssue({
          code: 'custom',
          message: 'Effective web content must reference the latest snapshot',
          path: ['effectiveContent', 'snapshotId'],
        });
      } else if (
        detail.effectiveContent.contentHtml !== latestSnapshot.contentHtml ||
        detail.effectiveContent.contentText !== latestSnapshot.contentText
      ) {
        context.addIssue({
          code: 'custom',
          message: 'Effective web content must match the latest snapshot body',
          path: ['effectiveContent'],
        });
      }
    }
  });

export const entryContentDetailResponseSchema = z
  .object({
    success: z.literal(true),
    data: entryContentDetailSchema,
  })
  .strict();

export const entryContentExtractionStatusSchema = z.enum(['created', 'unchanged']);

export const entryContentExtractionResponseSchema = z
  .object({
    success: z.literal(true),
    data: z
      .object({
        status: entryContentExtractionStatusSchema,
        detail: entryContentDetailSchema,
      })
      .strict(),
  })
  .strict()
  .refine((response) => response.data.detail.extractionState.status === 'succeeded', {
    message: 'Successful extraction responses must expose a succeeded extraction state',
    path: ['data', 'detail', 'extractionState'],
  });

export const entryContentDetailActionResultSchema = z.union([entryContentDetailResponseSchema, apiErrorResponseSchema]);
export const entryContentExtractionActionResultSchema = z.union([
  entryContentExtractionResponseSchema,
  apiErrorResponseSchema,
]);

export const createFeedRequestSchema = z.object({
  url: nullableHttpUrlSchema.unwrap(),
});

export const agentCreateFeedInputSchema = createFeedRequestSchema.strict();

const agentFeedIdSchema = z.string().trim().min(1);

export const agentDeleteFeedInputSchema = z
  .discriminatedUnion('mode', [
    z.object({ mode: z.literal('preview'), feedId: agentFeedIdSchema }).strict(),
    z
      .object({
        mode: z.literal('commit'),
        feedId: agentFeedIdSchema,
        confirmFeedId: agentFeedIdSchema,
        expectedEntryCount: z.number().int().nonnegative(),
      })
      .strict(),
  ])
  .superRefine((input, context) => {
    if (input.mode === 'commit' && input.feedId !== input.confirmFeedId) {
      context.addIssue({
        code: 'custom',
        message: 'Confirmed Feed ID must exactly match the deletion target',
        path: ['confirmFeedId'],
      });
    }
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

const feedMutationResultSchema = z
  .object({
    feed: feedSchema,
    status: feedFetchStatusSchema,
    checkedAtMs: unixTimestampMsSchema,
    insertedEntryCount: z.number().int().nonnegative(),
    revisedEntryCount: z.number().int().nonnegative(),
    unchangedEntryCount: z.number().int().nonnegative(),
    ruleEvaluationStatus: ruleEvaluationEnqueueStatusSchema,
  })
  .strict()
  .superRefine((result, context) => {
    const changedCount = result.insertedEntryCount + result.revisedEntryCount;
    if (result.status === 'updated' && changedCount === 0) {
      context.addIssue({
        code: 'custom',
        message: 'updated feed results require at least one inserted or revised entry',
        path: ['status'],
      });
    }
    if (result.status !== 'updated' && changedCount !== 0) {
      context.addIssue({
        code: 'custom',
        message: 'non-updated feed results cannot contain inserted or revised entries',
        path: ['status'],
      });
    }
    if ((result.status === 'not-modified') !== (result.feed.lastHttpStatus === 304)) {
      context.addIssue({
        code: 'custom',
        message: 'not-modified feed results must correspond exactly to an HTTP 304 response',
        path: ['status'],
      });
    }
    if (
      (changedCount === 0 && result.ruleEvaluationStatus !== 'not-needed') ||
      (changedCount > 0 && result.ruleEvaluationStatus === 'not-needed')
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Rule evaluation enqueue status must reflect changed Entry candidates',
        path: ['ruleEvaluationStatus'],
      });
    }
  });

export const createFeedResponseSchema = z
  .object({
    success: z.literal(true),
    data: feedMutationResultSchema,
  })
  .strict()
  .refine((response) => response.data.status !== 'not-modified', {
    message: 'feed creation cannot report not-modified without a local representation',
    path: ['data', 'status'],
  });

export const refreshFeedResponseSchema = z
  .object({
    success: z.literal(true),
    data: feedMutationResultSchema,
  })
  .strict();

export const deleteFeedRequestSchema = z
  .object({
    confirmFeedId: agentFeedIdSchema,
    expectedEntryCount: z.number().int().nonnegative(),
  })
  .strict();

export const feedDeletePreviewResponseSchema = z
  .object({
    success: z.literal(true),
    data: z
      .object({
        feed: z
          .object({
            id: agentFeedIdSchema,
            title: z.string().trim().min(1),
            url: nullableHttpUrlSchema.unwrap(),
          })
          .strict(),
        entryCount: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict();

export const deleteFeedResponseSchema = z
  .object({
    success: z.literal(true),
    data: z
      .object({
        feedId: agentFeedIdSchema,
        deletedEntryCount: z.number().int().nonnegative(),
        deletedAtMs: unixTimestampMsSchema,
      })
      .strict(),
  })
  .strict();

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

export const entryReadingStateSchema = z
  .object({
    entryId: z.string().min(1),
    isRead: z.boolean(),
    readAtMs: unixTimestampMsSchema.nullable(),
    isStarred: z.boolean(),
    starredAtMs: unixTimestampMsSchema.nullable(),
    isSavedForLater: z.boolean(),
    savedForLaterAtMs: unixTimestampMsSchema.nullable(),
    isArchived: z.boolean(),
    archivedAtMs: unixTimestampMsSchema.nullable(),
  })
  .strict()
  .superRefine((state, context) => {
    if (state.isRead !== (state.readAtMs !== null)) {
      context.addIssue({
        code: 'custom',
        message: 'isRead must be true exactly when readAtMs is present',
        path: ['isRead'],
      });
    }
    for (const [flag, timestamp, message] of [
      ['isStarred', 'starredAtMs', 'isStarred must be true exactly when starredAtMs is present'],
      [
        'isSavedForLater',
        'savedForLaterAtMs',
        'isSavedForLater must be true exactly when savedForLaterAtMs is present',
      ],
      ['isArchived', 'archivedAtMs', 'isArchived must be true exactly when archivedAtMs is present'],
    ] as const) {
      if (state[flag] !== (state[timestamp] !== null)) {
        context.addIssue({ code: 'custom', message, path: [flag] });
      }
    }
  });

export const readingEntrySchema = z
  .object({
    entry: entrySchema,
    state: entryReadingStateSchema,
  })
  .strict()
  .refine((value) => value.entry.id === value.state.entryId, {
    message: 'Reading entry state must belong to the enclosed entry',
    path: ['state', 'entryId'],
  });

const duplicateScoreSchema = z.number().finite().min(0).max(1);

export const duplicateGroupExactReasonSchema = z
  .object({
    kind: z.literal('exact-content'),
    digest: z
      .string()
      .length(64)
      .regex(/^[0-9a-f]{64}$/),
  })
  .strict();

export const duplicateGroupNearJaccardReasonSchema = z
  .object({
    kind: z.literal('near-jaccard'),
    score: duplicateScoreSchema,
    threshold: z.literal(0.82),
  })
  .strict();

export const duplicateGroupNearContainmentReasonSchema = z
  .object({
    kind: z.literal('near-containment'),
    score: duplicateScoreSchema,
    threshold: z.literal(0.94),
  })
  .strict();

export const duplicateGroupNearLengthRatioReasonSchema = z
  .object({
    kind: z.literal('near-length-ratio'),
    score: duplicateScoreSchema,
    threshold: z.literal(0.72),
  })
  .strict();

export const duplicateGroupTitleSupportReasonSchema = z
  .object({
    kind: z.literal('title-support'),
    score: duplicateScoreSchema,
    threshold: z.literal(0.5),
  })
  .strict();

export const duplicateGroupCandidateSourceReasonSchema = z
  .object({
    kind: z.literal('candidate-source'),
    source: z.literal('vector'),
  })
  .strict();

export const duplicateGroupReasonSchema = z.discriminatedUnion('kind', [
  duplicateGroupExactReasonSchema,
  duplicateGroupNearJaccardReasonSchema,
  duplicateGroupNearContainmentReasonSchema,
  duplicateGroupNearLengthRatioReasonSchema,
  duplicateGroupTitleSupportReasonSchema,
  duplicateGroupCandidateSourceReasonSchema,
]);

export const duplicateGroupSourceSchema = z
  .object({
    feedId: z.string().min(1),
    feedTitle: z.string().min(1),
    feedUrl: nullableHttpUrlSchema.unwrap(),
    entryId: z.string().min(1),
    sourceKey: z.string().min(1),
    entryUrl: nullableHttpUrlSchema,
  })
  .strict();

export const duplicateGroupMemberSchema = z
  .object({
    readingEntry: readingEntrySchema,
    revisionId: z.string().min(1),
    source: duplicateGroupSourceSchema,
    score: duplicateScoreSchema,
    reasons: z.array(duplicateGroupReasonSchema).min(1),
  })
  .strict()
  .superRefine((member, context) => {
    const entry = member.readingEntry.entry;
    if (member.source.entryId !== entry.id) {
      context.addIssue({
        code: 'custom',
        message: 'Duplicate member source must belong to the enclosed Entry',
        path: ['source', 'entryId'],
      });
    }
    if (member.source.feedId !== entry.feedId) {
      context.addIssue({
        code: 'custom',
        message: 'Duplicate member source Feed must match the enclosed Entry',
        path: ['source', 'feedId'],
      });
    }
    if (member.source.sourceKey !== entry.sourceKey) {
      context.addIssue({
        code: 'custom',
        message: 'Duplicate member source key must match the enclosed Entry',
        path: ['source', 'sourceKey'],
      });
    }
    if (member.source.entryUrl !== entry.url) {
      context.addIssue({
        code: 'custom',
        message: 'Duplicate member source URL must match the enclosed Entry',
        path: ['source', 'entryUrl'],
      });
    }
    const reasonKinds = new Set<string>();
    for (const [index, reason] of member.reasons.entries()) {
      if (reasonKinds.has(reason.kind)) {
        context.addIssue({
          code: 'custom',
          message: 'Duplicate member reason kinds must be unique',
          path: ['reasons', index, 'kind'],
        });
      }
      reasonKinds.add(reason.kind);
    }
  });

export const duplicateGroupFailureSchema = z
  .object({
    code: z.string().min(1),
    message: z.string().min(1),
    failedAtMs: unixTimestampMsSchema,
  })
  .strict();

export const duplicateGroupFreshnessSchema = z.enum(['fresh', 'stale']);
export const duplicateGroupKindSchema = z.enum(['exact', 'near']);

export const duplicateGroupSchema = z
  .object({
    groupId: z.string().min(1),
    generationId: z.string().min(1),
    algorithmVersion: z.string().min(1),
    kind: duplicateGroupKindSchema,
    score: duplicateScoreSchema,
    representativeTimeMs: unixTimestampMsSchema,
    representative: duplicateGroupMemberSchema,
    members: z.array(duplicateGroupMemberSchema).min(2),
    sources: z.array(duplicateGroupSourceSchema).min(2),
    freshness: duplicateGroupFreshnessSchema,
    recentFailure: duplicateGroupFailureSchema.nullable(),
  })
  .strict()
  .superRefine((group, context) => {
    validateDuplicateFreshness(group, context);

    const memberRevisionIds = new Set<string>();
    const memberEntryIds = new Set<string>();
    const memberSourceIds = new Set<string>();
    for (const [index, member] of group.members.entries()) {
      const sourceId = duplicateSourceIdentity(member.source);
      for (const [set, value, message] of [
        [memberRevisionIds, member.revisionId, 'Duplicate group revision ids must be unique'],
        [memberEntryIds, member.readingEntry.entry.id, 'Duplicate group Entry ids must be unique'],
        [memberSourceIds, sourceId, 'Duplicate group member sources must be unique'],
      ] as const) {
        if (set.has(value)) {
          context.addIssue({ code: 'custom', message, path: ['members', index] });
        }
        set.add(value);
      }
      if (index > 0 && compareCodeUnits(group.members[index - 1]!.revisionId, member.revisionId) >= 0) {
        context.addIssue({
          code: 'custom',
          message: 'Duplicate group members must be ordered by revision id',
          path: ['members', index, 'revisionId'],
        });
      }
      validateDuplicateReasonSet(group.kind, member, context, ['members', index]);
      if (group.score > member.score) {
        context.addIssue({
          code: 'custom',
          message: 'Duplicate group score cannot exceed a member score',
          path: ['score'],
        });
      }
    }
    if (
      group.kind === 'near' &&
      group.members.every((member) => member.reasons.some((reason) => reason.kind === 'exact-content'))
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Near duplicate groups require at least one near-scored representative relation',
        path: ['kind'],
      });
    }

    const representativeMember = group.members.find(
      (member) =>
        member.revisionId === group.representative.revisionId &&
        member.readingEntry.entry.id === group.representative.readingEntry.entry.id,
    );
    if (
      representativeMember === undefined ||
      JSON.stringify(representativeMember) !== JSON.stringify(group.representative)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Duplicate group representative must be an exact member',
        path: ['representative'],
      });
    }
    validateDuplicateReasonSet(group.kind, group.representative, context, ['representative']);

    const sourceIds = new Set<string>();
    for (const [index, source] of group.sources.entries()) {
      const sourceId = duplicateSourceIdentity(source);
      if (sourceIds.has(sourceId)) {
        context.addIssue({
          code: 'custom',
          message: 'Duplicate group sources must be unique',
          path: ['sources', index],
        });
      }
      sourceIds.add(sourceId);
      if (index > 0 && compareCodeUnits(duplicateSourceIdentity(group.sources[index - 1]!), sourceId) >= 0) {
        context.addIssue({
          code: 'custom',
          message: 'Duplicate group sources must use stable identity order',
          path: ['sources', index],
        });
      }
    }
    if (!sameStringSet(sourceIds, memberSourceIds)) {
      context.addIssue({
        code: 'custom',
        message: 'Duplicate group sources must exactly cover every member source',
        path: ['sources'],
      });
    }
  });

export const duplicateGroupListQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    cursor: z.string().min(1).optional(),
  })
  .strict();

export const duplicateGroupCursorPayloadSchema = z
  .object({
    generationId: z.string().min(1),
    representativeTimeMs: unixTimestampMsSchema,
    groupId: z.string().min(1),
  })
  .strict();

export const duplicateGroupPageSchema = z
  .object({
    generationId: z.string().min(1),
    algorithmVersion: z.string().min(1),
    freshness: duplicateGroupFreshnessSchema,
    recentFailure: duplicateGroupFailureSchema.nullable(),
    groups: z.array(duplicateGroupSchema),
    nextCursor: z.string().min(1).nullable(),
  })
  .strict()
  .superRefine((page, context) => {
    validateDuplicateFreshness(page, context);
    const groupIds = new Set<string>();
    for (const [index, group] of page.groups.entries()) {
      if (groupIds.has(group.groupId)) {
        context.addIssue({ code: 'custom', message: 'Duplicate group ids must be unique', path: ['groups', index] });
      }
      groupIds.add(group.groupId);
      if (
        group.generationId !== page.generationId ||
        group.algorithmVersion !== page.algorithmVersion ||
        group.freshness !== page.freshness ||
        JSON.stringify(group.recentFailure) !== JSON.stringify(page.recentFailure)
      ) {
        context.addIssue({
          code: 'custom',
          message: 'Duplicate group generation and freshness must match its page',
          path: ['groups', index],
        });
      }
      if (index > 0 && compareDuplicateGroupOrder(page.groups[index - 1]!, group) >= 0) {
        context.addIssue({
          code: 'custom',
          message: 'Duplicate groups must use representative time and group id descending order',
          path: ['groups', index],
        });
      }
    }
  });

export const duplicateGroupPageResponseSchema = z
  .object({
    success: z.literal(true),
    data: duplicateGroupPageSchema,
  })
  .strict();

export const duplicateGroupPageActionResultSchema = z.union([duplicateGroupPageResponseSchema, apiErrorResponseSchema]);

export const duplicateGroupUnavailableStatusSchema = z
  .object({
    availability: z.literal('unavailable'),
    dirty: z.literal(true),
    recentFailure: duplicateGroupFailureSchema.nullable(),
  })
  .strict();

export const duplicateGroupAvailableStatusSchema = z
  .object({
    availability: z.literal('available'),
    generationId: z.string().min(1),
    algorithmVersion: z.string().min(1),
    freshness: duplicateGroupFreshnessSchema,
    recentFailure: duplicateGroupFailureSchema.nullable(),
    groupCount: z.number().int().nonnegative(),
    completedAtMs: unixTimestampMsSchema,
  })
  .strict()
  .superRefine((status, context) => validateDuplicateFreshness(status, context));

export const duplicateGroupStatusSchema = z.discriminatedUnion('availability', [
  duplicateGroupUnavailableStatusSchema,
  duplicateGroupAvailableStatusSchema,
]);

export const duplicateGroupStatusResponseSchema = z
  .object({
    success: z.literal(true),
    data: duplicateGroupStatusSchema,
  })
  .strict();

export const duplicateGroupRebuildRequestSchema = z.object({}).strict();

export const duplicateGroupRebuildResponseSchema = z
  .object({
    success: z.literal(true),
    data: duplicateGroupAvailableStatusSchema,
  })
  .strict()
  .superRefine((response, context) => {
    if (response.data.freshness !== 'fresh' || response.data.recentFailure !== null) {
      context.addIssue({
        code: 'custom',
        message: 'A successful duplicate rebuild must publish a fresh generation',
        path: ['data', 'freshness'],
      });
    }
  });

export const duplicateGroupStatusActionResultSchema = z.union([
  duplicateGroupStatusResponseSchema,
  apiErrorResponseSchema,
]);
export const duplicateGroupRebuildActionResultSchema = z.union([
  duplicateGroupRebuildResponseSchema,
  apiErrorResponseSchema,
]);

function validateDuplicateFreshness(
  value: { freshness: z.infer<typeof duplicateGroupFreshnessSchema>; recentFailure: unknown | null },
  context: z.RefinementCtx,
): void {
  if (value.freshness === 'fresh' && value.recentFailure !== null) {
    context.addIssue({
      code: 'custom',
      message: 'Fresh duplicate data must not have a recent build failure',
      path: ['recentFailure'],
    });
  }
}

function validateDuplicateReasonSet(
  kind: z.infer<typeof duplicateGroupKindSchema>,
  member: z.infer<typeof duplicateGroupMemberSchema>,
  context: z.RefinementCtx,
  path: PropertyKey[],
): void {
  const reasonKinds = new Set(member.reasons.map((reason) => reason.kind));
  if (kind === 'exact') {
    if (member.score !== 1 || reasonKinds.size !== 1 || !reasonKinds.has('exact-content')) {
      context.addIssue({
        code: 'custom',
        message: 'Exact duplicate members require score 1 and one exact-content reason',
        path,
      });
    }
    return;
  }
  const requiredNearReasons = ['near-jaccard', 'near-containment', 'near-length-ratio', 'title-support'] as const;
  const exactWithinNearGroup = member.score === 1 && reasonKinds.size === 1 && reasonKinds.has('exact-content');
  if (
    !exactWithinNearGroup &&
    (reasonKinds.has('exact-content') || requiredNearReasons.some((reason) => !reasonKinds.has(reason)))
  ) {
    context.addIssue({
      code: 'custom',
      message: 'Near duplicate members require every deterministic score reason and no exact reason',
      path,
    });
  }
}

function duplicateSourceIdentity(source: z.infer<typeof duplicateGroupSourceSchema>): string {
  return JSON.stringify([source.feedId, source.entryId, source.sourceKey]);
}

function sameStringSet(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  return left.size === right.size && [...left].every((value) => right.has(value));
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareDuplicateGroupOrder(
  left: z.infer<typeof duplicateGroupSchema>,
  right: z.infer<typeof duplicateGroupSchema>,
): number {
  if (left.representativeTimeMs !== right.representativeTimeMs) {
    return right.representativeTimeMs - left.representativeTimeMs;
  }
  return -compareCodeUnits(left.groupId, right.groupId);
}

export const readingScopeCommandScopeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('inbox') }).strict(),
  z.object({ kind: z.literal('unread') }).strict(),
  z.object({ kind: z.literal('feed'), feedId: z.string().min(1) }).strict(),
  z.object({ kind: z.literal('folder'), folderId: z.string().min(1) }).strict(),
]);

export const readingScopeSchema = z.discriminatedUnion('kind', [
  ...readingScopeCommandScopeSchema.options,
  z.object({ kind: z.literal('favorite') }).strict(),
  z.object({ kind: z.literal('later') }).strict(),
  z.object({ kind: z.literal('archive') }).strict(),
]);

export function canonicalizeReadingScope(scope: ReadingScope): string {
  const parsed = readingScopeSchema.parse(scope);
  if (parsed.kind === 'feed') return JSON.stringify([parsed.kind, parsed.feedId]);
  if (parsed.kind === 'folder') return JSON.stringify([parsed.kind, parsed.folderId]);
  return JSON.stringify([parsed.kind]);
}

export const entryReadingPositionSchema = z
  .object({
    entryId: z.string().min(1),
    progress: z.number().finite().min(0).max(1),
    updatedAtMs: unixTimestampMsSchema,
  })
  .strict();

export const saveEntryReadingPositionRequestSchema = z
  .object({ progress: entryReadingPositionSchema.shape.progress })
  .strict();

export const entryReadingPositionResponseSchema = z
  .object({
    success: z.literal(true),
    data: z.object({ position: entryReadingPositionSchema.nullable() }).strict(),
  })
  .strict();

export const readingScopePositionSchema = z
  .object({
    scope: readingScopeSchema,
    anchorEntryId: z.string().min(1),
    updatedAtMs: unixTimestampMsSchema,
  })
  .strict();

export const saveReadingScopePositionRequestSchema = z
  .object({
    scope: readingScopeSchema,
    anchorEntryId: z.string().min(1),
  })
  .strict();

export const readingScopePositionResponseSchema = z
  .object({
    success: z.literal(true),
    data: z.object({ position: readingScopePositionSchema.nullable() }).strict(),
  })
  .strict();

export const readingAnchorWindowQuerySchema = z
  .object({
    scope: readingScopeSchema,
    anchorEntryId: z.string().min(1),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();

export const readingAnchorWindowSchema = z.discriminatedUnion('status', [
  z
    .object({
      status: z.literal('available'),
      anchorEntryId: z.string().min(1),
      entries: z.array(readingEntrySchema).min(1),
      nextCursor: z.string().min(1).nullable(),
      hasNewerEntries: z.boolean(),
    })
    .strict()
    .refine((value) => value.entries.some((item) => item.entry.id === value.anchorEntryId), {
      message: 'Available anchor window must contain its anchor entry',
      path: ['entries'],
    }),
  z.object({ status: z.literal('unavailable'), anchorEntryId: z.string().min(1) }).strict(),
]);

export const readingAnchorWindowResponseSchema = z
  .object({ success: z.literal(true), data: readingAnchorWindowSchema })
  .strict();

export const entryReadingPositionActionResultSchema = z.union([
  entryReadingPositionResponseSchema,
  apiErrorResponseSchema,
]);
export const readingScopePositionActionResultSchema = z.union([
  readingScopePositionResponseSchema,
  apiErrorResponseSchema,
]);
export const readingAnchorWindowActionResultSchema = z.union([
  readingAnchorWindowResponseSchema,
  apiErrorResponseSchema,
]);

function codeUnitCompare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function createUniqueNonEmptyIdsSchema(label: string) {
  return z
    .array(z.string().min(1))
    .min(1)
    .superRefine((ids, context) => {
      const seen = new Set<string>();
      for (const [index, id] of ids.entries()) {
        if (seen.has(id)) {
          context.addIssue({ code: 'custom', message: `${label} must be unique`, path: [index] });
        }
        seen.add(id);
      }
    });
}

const uniqueEntryIdsSchema = createUniqueNonEmptyIdsSchema('Entry ids');
const canonicalTagIdsRequestSchema = createUniqueNonEmptyIdsSchema('Tag ids').transform((tagIds) =>
  tagIds.toSorted(codeUnitCompare),
);
const canonicalTagIdsResponseSchema = createUniqueNonEmptyIdsSchema('Tag ids').superRefine((tagIds, context) => {
  for (let index = 1; index < tagIds.length; index += 1) {
    if (codeUnitCompare(tagIds[index - 1]!, tagIds[index]!) >= 0) {
      context.addIssue({
        code: 'custom',
        message: 'Tag ids must use canonical code-unit order',
        path: [index],
      });
    }
  }
});

export const tagSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    version: z.number().int().positive().safe(),
    createdAtMs: unixTimestampMsSchema.safe(),
    updatedAtMs: unixTimestampMsSchema.safe(),
  })
  .strict();

export const entryTagAssignmentSchema = z
  .object({
    entryId: z.string().min(1),
    tagId: z.string().min(1),
    assignedAtMs: unixTimestampMsSchema.safe(),
  })
  .strict();

export const feedDefaultTagSchema = z
  .object({
    feedId: z.string().min(1),
    tagId: z.string().min(1),
    createdAtMs: unixTimestampMsSchema.safe(),
  })
  .strict();

export const entryTagItemSchema = z
  .object({
    tag: tagSchema,
    assignment: entryTagAssignmentSchema,
  })
  .strict()
  .refine((value) => value.tag.id === value.assignment.tagId, {
    message: 'Tag id must match assignment tag id',
    path: ['assignment', 'tagId'],
  });

export const feedDefaultTagItemSchema = z
  .object({
    tag: tagSchema,
    defaultTag: feedDefaultTagSchema,
  })
  .strict()
  .refine((value) => value.tag.id === value.defaultTag.tagId, {
    message: 'Tag id must match Feed default tag id',
    path: ['defaultTag', 'tagId'],
  });

export const createTagRequestSchema = z.object({ name: z.string().min(1) }).strict();
export const renameTagRequestSchema = z
  .object({
    name: z.string().min(1),
    expectedVersion: z.number().int().positive().safe(),
  })
  .strict();
export const deleteTagRequestSchema = z.object({ expectedVersion: z.number().int().positive().safe() }).strict();

export const entryTagCommandSchema = z
  .object({
    tagIds: canonicalTagIdsRequestSchema,
    command: z.enum(['add', 'remove']),
  })
  .strict();

export const entryTagBatchCommandSchema = entryTagCommandSchema
  .extend({
    entryIds: uniqueEntryIdsSchema,
  })
  .strict();

export const feedDefaultTagCommandSchema = z
  .object({
    tagIds: canonicalTagIdsRequestSchema,
    command: z.enum(['add', 'remove']),
  })
  .strict();

export const feedDefaultTagBackfillRequestSchema = z.object({ tagIds: canonicalTagIdsRequestSchema }).strict();

export const tagListResponseSchema = z
  .object({
    success: z.literal(true),
    data: z
      .object({
        tags: z.array(tagSchema).superRefine((tags, context) => {
          const seen = new Set<string>();
          for (const [index, item] of tags.entries()) {
            if (seen.has(item.id)) {
              context.addIssue({ code: 'custom', message: 'Tag ids must be unique', path: [index, 'id'] });
            }
            seen.add(item.id);
          }
        }),
      })
      .strict(),
  })
  .strict();

export const tagMutationResponseSchema = z
  .object({
    success: z.literal(true),
    data: z.object({ tag: tagSchema }).strict(),
  })
  .strict();

export const deleteTagResponseSchema = z
  .object({
    success: z.literal(true),
    data: z
      .object({
        tagId: z.string().min(1),
        expectedVersion: z.number().int().positive().safe(),
      })
      .strict(),
  })
  .strict();

export const entryTagListResponseSchema = z
  .object({
    success: z.literal(true),
    data: z
      .object({
        entryId: z.string().min(1),
        items: z.array(entryTagItemSchema),
      })
      .strict()
      .superRefine((data, context) => {
        const seen = new Set<string>();
        for (const [index, item] of data.items.entries()) {
          if (item.assignment.entryId !== data.entryId) {
            context.addIssue({
              code: 'custom',
              message: 'Assignment entry id must match response entry id',
              path: ['items', index, 'assignment', 'entryId'],
            });
          }
          if (seen.has(item.tag.id)) {
            context.addIssue({
              code: 'custom',
              message: 'Entry tag ids must be unique',
              path: ['items', index, 'tag', 'id'],
            });
          }
          seen.add(item.tag.id);
        }
      }),
  })
  .strict();

export const feedDefaultTagListResponseSchema = z
  .object({
    success: z.literal(true),
    data: z
      .object({
        feedId: z.string().min(1),
        items: z.array(feedDefaultTagItemSchema),
      })
      .strict()
      .superRefine((data, context) => {
        const seen = new Set<string>();
        for (const [index, item] of data.items.entries()) {
          if (item.defaultTag.feedId !== data.feedId) {
            context.addIssue({
              code: 'custom',
              message: 'Default tag Feed id must match response Feed id',
              path: ['items', index, 'defaultTag', 'feedId'],
            });
          }
          if (seen.has(item.tag.id)) {
            context.addIssue({
              code: 'custom',
              message: 'Feed default tag ids must be unique',
              path: ['items', index, 'tag', 'id'],
            });
          }
          seen.add(item.tag.id);
        }
      }),
  })
  .strict();

const tagRelationCommandResponseDataSchema = z
  .object({
    entryIds: uniqueEntryIdsSchema,
    tagIds: canonicalTagIdsResponseSchema,
    command: z.enum(['add', 'remove']),
    affectedCount: z.number().int().nonnegative().safe(),
  })
  .strict()
  .refine((data) => data.affectedCount <= data.entryIds.length * data.tagIds.length, {
    message: 'Affected count cannot exceed requested assignment count',
    path: ['affectedCount'],
  });

export const entryTagCommandResponseSchema = z
  .object({
    success: z.literal(true),
    data: tagRelationCommandResponseDataSchema,
  })
  .strict();
export const entryTagBatchCommandResponseSchema = entryTagCommandResponseSchema;

export const feedDefaultTagCommandResponseSchema = z
  .object({
    success: z.literal(true),
    data: z
      .object({
        feedId: z.string().min(1),
        tagIds: canonicalTagIdsResponseSchema,
        command: z.enum(['add', 'remove']),
        affectedCount: z.number().int().nonnegative().safe(),
      })
      .strict()
      .refine((data) => data.affectedCount <= data.tagIds.length, {
        message: 'Affected count cannot exceed requested Feed default count',
        path: ['affectedCount'],
      }),
  })
  .strict();

export const feedDefaultTagBackfillPreviewResponseSchema = z
  .object({
    success: z.literal(true),
    data: z
      .object({
        feedId: z.string().min(1),
        tagIds: canonicalTagIdsResponseSchema,
        candidateEntryCount: z.number().int().nonnegative().safe(),
        candidateAssignmentCount: z.number().int().nonnegative().safe(),
      })
      .strict()
      .superRefine((data, context) => {
        if (
          data.candidateEntryCount > data.candidateAssignmentCount ||
          data.candidateAssignmentCount > data.candidateEntryCount * data.tagIds.length
        ) {
          context.addIssue({
            code: 'custom',
            message: 'Backfill candidate counts must describe real Entry/Tag assignment pairs',
            path: ['candidateAssignmentCount'],
          });
        }
      }),
  })
  .strict();

export const feedDefaultTagBackfillResponseSchema = z
  .object({
    success: z.literal(true),
    data: z
      .object({
        feedId: z.string().min(1),
        tagIds: canonicalTagIdsResponseSchema,
        affectedEntryCount: z.number().int().nonnegative().safe(),
        affectedAssignmentCount: z.number().int().nonnegative().safe(),
      })
      .strict()
      .superRefine((data, context) => {
        if (
          data.affectedEntryCount > data.affectedAssignmentCount ||
          data.affectedAssignmentCount > data.affectedEntryCount * data.tagIds.length
        ) {
          context.addIssue({
            code: 'custom',
            message: 'Backfill affected counts must describe real Entry/Tag assignment pairs',
            path: ['affectedAssignmentCount'],
          });
        }
      }),
  })
  .strict();

const tagTypedErrorBaseSchema = z
  .object({
    message: z.string().min(1),
    requestId: z.string().min(1),
  })
  .strict();

export const tagNameConflictErrorResponseSchema = z
  .object({
    success: z.literal(false),
    error: tagTypedErrorBaseSchema.extend({
      code: z.literal('TAG_NAME_CONFLICT'),
      existingTagId: z.string().min(1),
    }),
  })
  .strict();

export const tagVersionConflictErrorResponseSchema = z
  .object({
    success: z.literal(false),
    error: tagTypedErrorBaseSchema.extend({
      code: z.literal('TAG_VERSION_CONFLICT'),
      tagId: z.string().min(1),
      currentVersion: z.number().int().positive().safe(),
    }),
  })
  .strict();

export const tagInUseErrorResponseSchema = z
  .object({
    success: z.literal(false),
    error: tagTypedErrorBaseSchema.extend({
      code: z.literal('TAG_IN_USE'),
      entryAssignmentCount: z.number().int().nonnegative().safe(),
      feedDefaultCount: z.number().int().nonnegative().safe(),
      savedSearchReferenceCount: z.number().int().nonnegative().safe(),
      ruleReferenceCount: z.number().int().nonnegative().safe(),
    }),
  })
  .strict();

export const feedDefaultTagConflictErrorResponseSchema = z
  .object({
    success: z.literal(false),
    error: tagTypedErrorBaseSchema.extend({
      code: z.literal('FEED_DEFAULT_TAG_CONFLICT'),
      feedId: z.string().min(1),
      tagIds: canonicalTagIdsResponseSchema,
    }),
  })
  .strict();

const TAG_TYPED_ERROR_CODES = new Set([
  'TAG_NAME_CONFLICT',
  'TAG_VERSION_CONFLICT',
  'TAG_IN_USE',
  'FEED_DEFAULT_TAG_CONFLICT',
]);
const tagGenericErrorResponseSchema = apiErrorResponseSchema.refine(
  (response) => !TAG_TYPED_ERROR_CODES.has(response.error.code),
  {
    message: 'Typed Tag errors must include their required identity and conflict details',
    path: ['error'],
  },
);

export const tagActionResultSchema = z.union([
  tagListResponseSchema,
  tagMutationResponseSchema,
  deleteTagResponseSchema,
  tagNameConflictErrorResponseSchema,
  tagVersionConflictErrorResponseSchema,
  tagInUseErrorResponseSchema,
  tagGenericErrorResponseSchema,
]);
export const entryTagListActionResultSchema = z.union([entryTagListResponseSchema, tagGenericErrorResponseSchema]);
export const entryTagCommandActionResultSchema = z.union([
  entryTagCommandResponseSchema,
  tagGenericErrorResponseSchema,
]);
export const feedDefaultTagListActionResultSchema = z.union([
  feedDefaultTagListResponseSchema,
  tagGenericErrorResponseSchema,
]);
export const feedDefaultTagCommandActionResultSchema = z.union([
  feedDefaultTagCommandResponseSchema,
  tagGenericErrorResponseSchema,
]);
export const feedDefaultTagBackfillPreviewActionResultSchema = z.union([
  feedDefaultTagBackfillPreviewResponseSchema,
  feedDefaultTagConflictErrorResponseSchema,
  tagGenericErrorResponseSchema,
]);
export const feedDefaultTagBackfillActionResultSchema = z.union([
  feedDefaultTagBackfillResponseSchema,
  feedDefaultTagConflictErrorResponseSchema,
  tagGenericErrorResponseSchema,
]);

export const readingEntriesQuerySchema = z
  .object({
    scope: readingScopeSchema,
    limit: z.coerce.number().int().min(1).max(100).default(50),
    cursor: z.string().min(1).optional(),
    tagIds: canonicalTagIdsRequestSchema.optional(),
  })
  .strict();

export const readingEntriesResponseSchema = z
  .object({
    success: z.literal(true),
    data: z
      .object({
        entries: z.array(readingEntrySchema),
        nextCursor: z.string().min(1).nullable(),
      })
      .strict(),
  })
  .strict();

export const searchEntriesQuerySchema = z
  .object({
    query: z.string().trim().min(1),
    limit: z.coerce.number().int().min(1).max(100).default(50),
    cursor: z.string().min(1).optional(),
  })
  .strict();

export const searchEntriesResponseSchema = z
  .object({
    success: z.literal(true),
    data: z
      .object({
        entries: z.array(readingEntrySchema),
        nextCursor: z.string().min(1).nullable(),
      })
      .strict(),
  })
  .strict();

export const searchEntriesActionResultSchema = z.union([searchEntriesResponseSchema, apiErrorResponseSchema]);

type EntryFilterNodeInput =
  | { type: 'scope'; scope: z.infer<typeof readingScopeSchema> }
  | { type: 'tags-all'; tagIds: string[] }
  | { type: 'all'; children: EntryFilterNodeInput[] }
  | { type: 'any'; children: EntryFilterNodeInput[] }
  | { type: 'not'; child: EntryFilterNodeInput };

const canonicalAdvancedSearchTagIdsSchema = createUniqueNonEmptyIdsSchema('Advanced search Tag ids').superRefine(
  (tagIds, context) => {
    for (let index = 1; index < tagIds.length; index += 1) {
      if (codeUnitCompare(tagIds[index - 1]!, tagIds[index]!) >= 0) {
        context.addIssue({
          code: 'custom',
          message: 'Advanced search Tag ids must use canonical code-unit order',
          path: [index],
        });
      }
    }
  },
);

const rawEntryFilterNodeSchema: z.ZodType<EntryFilterNodeInput> = z.lazy(() =>
  z.discriminatedUnion('type', [
    z.object({ type: z.literal('scope'), scope: readingScopeSchema }).strict(),
    z.object({ type: z.literal('tags-all'), tagIds: canonicalAdvancedSearchTagIdsSchema }).strict(),
    z
      .object({
        type: z.literal('all'),
        children: z.array(rawEntryFilterNodeSchema).min(2),
      })
      .strict(),
    z
      .object({
        type: z.literal('any'),
        children: z.array(rawEntryFilterNodeSchema).min(2),
      })
      .strict(),
    z.object({ type: z.literal('not'), child: rawEntryFilterNodeSchema }).strict(),
  ]),
);

export const entryFilterNodeSchema = rawEntryFilterNodeSchema
  .superRefine((node, context) => {
    inspectAdvancedSearchFilterDuplicates(node, context);
  })
  .transform((node) => canonicalizeEntryFilterNodeUnchecked(node));

export const entrySearchRetrievalSchema = z.enum(['lexical', 'semantic', 'hybrid']);
export const entrySearchSortSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('relevance') }).strict(),
  z
    .object({
      kind: z.literal('created-at'),
      direction: z.enum(['asc', 'desc']),
    })
    .strict(),
]);

const entryQueryTextSchema = z
  .object({
    value: z.string().transform(normalizeEntryQueryText).pipe(z.string().min(1)),
    retrieval: entrySearchRetrievalSchema,
  })
  .strict();

export const entryQueryV1Schema = z
  .object({
    queryVersion: z.literal(1),
    text: entryQueryTextSchema.nullable(),
    filter: entryFilterNodeSchema.nullable(),
    sort: entrySearchSortSchema,
    limit: z.number().int().min(1).max(100),
    cursor: z.string().min(1).optional(),
  })
  .strict()
  .superRefine((query, context) => {
    if (query.text === null && query.filter === null) {
      context.addIssue({
        code: 'custom',
        message: 'Advanced search requires text or a filter',
        path: ['filter'],
      });
    }
    if (query.text !== null && query.sort.kind !== 'relevance') {
      context.addIssue({
        code: 'custom',
        message: 'Text search requires relevance sort',
        path: ['sort'],
      });
    }
    if (query.text === null && query.sort.kind !== 'created-at') {
      context.addIssue({
        code: 'custom',
        message: 'Filter-only search requires created-at sort',
        path: ['sort'],
      });
    }
  });

export const searchFieldSchema = z.enum(['title', 'author', 'feed-title', 'summary', 'body', 'tags']);
const advancedSearchExcerptSchema = z.string().superRefine((value, context) => {
  if ([...value].length > 240) {
    context.addIssue({
      code: 'custom',
      message: 'Advanced search excerpts must not exceed 240 Unicode code points',
    });
  }
});
const canonicalAdvancedSearchTagIdSetSchema = z.array(z.string().min(1)).superRefine((tagIds, context) => {
  for (let index = 1; index < tagIds.length; index += 1) {
    if (codeUnitCompare(tagIds[index - 1]!, tagIds[index]!) >= 0) {
      context.addIssue({
        code: 'custom',
        message: 'Advanced search indexed Tag ids must use canonical code-unit order',
        path: [index],
      });
    }
  }
});

type EntryFilterTraceInput =
  | {
      type: 'scope';
      matched: boolean;
      scope: z.infer<typeof readingScopeSchema>;
    }
  | {
      type: 'tags-all';
      matched: boolean;
      tagIds: string[];
      matchedTagIds: string[];
    }
  | {
      type: 'all' | 'any';
      matched: boolean;
      children: EntryFilterTraceInput[];
    }
  | {
      type: 'not';
      matched: boolean;
      child: EntryFilterTraceInput;
    };

export const entryFilterTraceSchema: z.ZodType<EntryFilterTraceInput> = z.lazy(() =>
  z.discriminatedUnion('type', [
    z
      .object({
        type: z.literal('scope'),
        matched: z.boolean(),
        scope: readingScopeSchema,
      })
      .strict(),
    z
      .object({
        type: z.literal('tags-all'),
        matched: z.boolean(),
        tagIds: canonicalAdvancedSearchTagIdsSchema,
        matchedTagIds: z.array(z.string().min(1)),
      })
      .strict()
      .superRefine((trace, context) => {
        const expected = trace.tagIds.filter((tagId) => trace.matchedTagIds.includes(tagId));
        if (
          expected.length !== trace.matchedTagIds.length ||
          expected.some((tagId, index) => trace.matchedTagIds[index] !== tagId)
        ) {
          context.addIssue({
            code: 'custom',
            message: 'Matched Tag ids must be a canonical subset of requested Tag ids',
            path: ['matchedTagIds'],
          });
        }
        if (trace.matched !== (trace.matchedTagIds.length === trace.tagIds.length)) {
          context.addIssue({
            code: 'custom',
            message: 'Tag trace matched flag must reflect all requested Tag ids',
            path: ['matched'],
          });
        }
      }),
    z
      .object({
        type: z.literal('all'),
        matched: z.boolean(),
        children: z.array(entryFilterTraceSchema).min(2),
      })
      .strict()
      .refine((trace) => trace.matched === trace.children.every((child) => child.matched), {
        message: 'all trace matched flag must reflect every child',
        path: ['matched'],
      }),
    z
      .object({
        type: z.literal('any'),
        matched: z.boolean(),
        children: z.array(entryFilterTraceSchema).min(2),
      })
      .strict()
      .refine((trace) => trace.matched === trace.children.some((child) => child.matched), {
        message: 'any trace matched flag must reflect its children',
        path: ['matched'],
      }),
    z
      .object({
        type: z.literal('not'),
        matched: z.boolean(),
        child: entryFilterTraceSchema,
      })
      .strict()
      .refine((trace) => trace.matched === !trace.child.matched, {
        message: 'not trace matched flag must negate its child',
        path: ['matched'],
      }),
  ]),
);

export const advancedSearchHitSchema = z
  .object({
    entry: readingEntrySchema,
    ranking: z
      .object({
        overallRank: z.number().int().positive(),
        score: z.number().finite().nullable(),
        lexical: z
          .object({
            rank: z.number().int().positive(),
            bm25: z.number().finite(),
            matchedFields: z.array(searchFieldSchema).min(1),
            excerpt: advancedSearchExcerptSchema.nullable(),
          })
          .strict()
          .nullable(),
        semantic: z
          .object({
            rank: z.number().int().positive(),
            cosineSimilarity: z.number().finite().min(-1).max(1),
            bestChunk: z
              .object({
                chunkId: z.string().min(1),
                ordinal: z.number().int().nonnegative(),
                excerpt: advancedSearchExcerptSchema,
              })
              .strict(),
          })
          .strict()
          .nullable(),
      })
      .strict(),
    indexedSource: z
      .object({
        baseRevisionId: z.string().min(1),
        contentSnapshotId: z.string().min(1).nullable(),
        contentKind: z.enum(['web', 'feed-html', 'feed-text', 'summary', 'metadata-only']),
        tagIds: canonicalAdvancedSearchTagIdSetSchema,
        indexGeneration: z.string().min(1),
      })
      .strict(),
    filterTrace: entryFilterTraceSchema.nullable(),
  })
  .strict();

export const searchCapabilityStatusSchema = z
  .object({
    status: z.enum(['building', 'ready', 'failed', 'unavailable']),
    generation: z.string().min(1).nullable(),
    error: z
      .object({
        code: z.string().min(1),
        message: z.string().min(1),
        requestId: z.string().min(1),
      })
      .strict()
      .nullable(),
  })
  .strict()
  .superRefine((capability, context) => {
    if ((capability.status === 'ready') !== (capability.generation !== null)) {
      context.addIssue({
        code: 'custom',
        message: 'Only ready search capabilities expose a generation',
        path: ['generation'],
      });
    }
    const mustHaveError = capability.status === 'failed' || capability.status === 'unavailable';
    if (mustHaveError !== (capability.error !== null)) {
      context.addIssue({
        code: 'custom',
        message: 'Failed and unavailable search capabilities require an error',
        path: ['error'],
      });
    }
  });

export const advancedSearchStatusSchema = z
  .object({
    indexGeneration: z.string().min(1),
    dirtyEntryCount: z.number().int().nonnegative(),
    lexical: searchCapabilityStatusSchema,
    semantic: searchCapabilityStatusSchema,
    hybrid: searchCapabilityStatusSchema,
  })
  .strict();

export const advancedSearchResponseSchema = z
  .object({
    success: z.literal(true),
    data: z
      .object({
        query: entryQueryV1Schema.refine((query) => query.cursor === undefined, {
          message: 'Advanced search responses must omit the request cursor',
          path: ['cursor'],
        }),
        queryHash: z
          .string()
          .length(64)
          .regex(/^[0-9a-f]{64}$/),
        filterHash: z
          .string()
          .length(64)
          .regex(/^[0-9a-f]{64}$/),
        indexGeneration: z.string().min(1),
        hits: z.array(advancedSearchHitSchema),
        nextCursor: z.string().min(1).nullable(),
      })
      .strict()
      .superRefine((data, context) => {
        for (const [index, hit] of data.hits.entries()) {
          if (hit.indexedSource.indexGeneration !== data.indexGeneration) {
            context.addIssue({
              code: 'custom',
              message: 'Search hit generation must match response generation',
              path: ['hits', index, 'indexedSource', 'indexGeneration'],
            });
          }
        }
      }),
  })
  .strict();

export const advancedSearchStatusResponseSchema = z
  .object({ success: z.literal(true), data: advancedSearchStatusSchema })
  .strict();
export const advancedSearchRebuildRequestSchema = z.object({}).strict();
export const advancedSearchRebuildResponseSchema = advancedSearchStatusResponseSchema;
export const advancedSearchActionResultSchema = z.union([advancedSearchResponseSchema, apiErrorResponseSchema]);
export const advancedSearchStatusActionResultSchema = z.union([
  advancedSearchStatusResponseSchema,
  apiErrorResponseSchema,
]);
export const advancedSearchRebuildActionResultSchema = z.union([
  advancedSearchRebuildResponseSchema,
  apiErrorResponseSchema,
]);

export const advancedSearchCursorPayloadSchema = z
  .object({
    version: z.literal(1),
    queryHash: z
      .string()
      .length(64)
      .regex(/^[0-9a-f]{64}$/),
    filterHash: z
      .string()
      .length(64)
      .regex(/^[0-9a-f]{64}$/),
    sort: entrySearchSortSchema,
    indexGeneration: z.string().min(1),
    lastRank: z.number().int().positive(),
    lastEntryId: z.string().min(1),
  })
  .strict();

export const advancedSearchErrorCodeSchema = z.enum([
  'ENTRY_QUERY_VERSION_UNSUPPORTED',
  'SEARCH_CURSOR_STALE',
  'SEARCH_INDEX_BUILDING',
  'SEARCH_LEXICAL_UNAVAILABLE',
  'SEARCH_SEMANTIC_UNAVAILABLE',
  'SEARCH_HYBRID_UNAVAILABLE',
  'SEARCH_INDEX_FAILED',
  'SEARCH_INDEX_CORRUPTED',
]);

const savedEntryQuerySchema = entryQueryV1Schema.refine((query) => query.cursor === undefined, {
  message: 'Stored Entry queries cannot contain a cursor',
  path: ['cursor'],
});
const ruleEntryQuerySchema = savedEntryQuerySchema.refine(
  (query) => query.text === null || query.text.retrieval === 'lexical',
  {
    message: 'Rules only support lexical or filter-only Entry queries',
    path: ['text', 'retrieval'],
  },
);
const uniqueRuleIdsSchema = z.array(z.string().min(1)).superRefine((ids, context) => {
  const seen = new Set<string>();
  for (const [index, id] of ids.entries()) {
    if (seen.has(id)) {
      context.addIssue({ code: 'custom', message: 'Rule ids must be unique', path: [index] });
    }
    seen.add(id);
  }
});
const sha256HexSchema = z
  .string()
  .length(64)
  .regex(/^[0-9a-f]{64}$/);

export const savedSearchSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    version: z.number().int().positive().safe(),
    query: savedEntryQuerySchema,
    createdAtMs: unixTimestampMsSchema.safe(),
    updatedAtMs: unixTimestampMsSchema.safe(),
  })
  .strict();
export const createSavedSearchRequestSchema = z
  .object({ name: z.string().min(1), query: savedEntryQuerySchema })
  .strict();
export const updateSavedSearchRequestSchema = z
  .object({
    expectedVersion: z.number().int().positive().safe(),
    name: z.string().min(1),
    query: savedEntryQuerySchema,
  })
  .strict();
export const deleteSavedSearchRequestSchema = z
  .object({ expectedVersion: z.number().int().positive().safe() })
  .strict();
export const savedSearchListResponseSchema = z
  .object({ success: z.literal(true), data: z.object({ savedSearches: z.array(savedSearchSchema) }).strict() })
  .strict();
export const savedSearchResponseSchema = z
  .object({ success: z.literal(true), data: z.object({ savedSearch: savedSearchSchema }).strict() })
  .strict();
export const deleteSavedSearchResponseSchema = z
  .object({
    success: z.literal(true),
    data: z
      .object({
        savedSearchId: z.string().min(1),
        expectedVersion: z.number().int().positive().safe(),
      })
      .strict(),
  })
  .strict();
export const savedSearchExecutionQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).optional(),
    cursor: z.string().min(1).optional(),
  })
  .strict();
export const savedSearchExecutionResponseSchema = z
  .object({
    success: z.literal(true),
    data: z
      .object({
        savedSearchId: z.string().min(1),
        savedSearchVersion: z.number().int().positive().safe(),
        queryVersion: z.literal(1),
        queryHash: sha256HexSchema,
        filterHash: sha256HexSchema,
        indexGeneration: z.string().min(1),
        hits: z.array(advancedSearchHitSchema),
        nextCursor: z.string().min(1).nullable(),
      })
      .strict()
      .superRefine((data, context) => {
        for (const [index, hit] of data.hits.entries()) {
          if (hit.indexedSource.indexGeneration !== data.indexGeneration) {
            context.addIssue({
              code: 'custom',
              message: 'Saved Search hits must match the response generation',
              path: ['hits', index, 'indexedSource', 'indexGeneration'],
            });
          }
        }
      }),
  })
  .strict();

export const ruleDecisionSchema = z.enum(['keep', 'exclude']);
export const ruleSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    version: z.number().int().positive().safe(),
    priority: z.number().int().positive().safe(),
    enabled: z.boolean(),
    decision: ruleDecisionSchema,
    query: ruleEntryQuerySchema,
    createdAtMs: unixTimestampMsSchema.safe(),
    updatedAtMs: unixTimestampMsSchema.safe(),
  })
  .strict();
export const ruleSetStateSchema = z
  .object({
    version: z.number().int().positive().safe(),
    updatedAtMs: unixTimestampMsSchema.safe(),
  })
  .strict();
export const createRuleRequestSchema = z
  .object({
    name: z.string().min(1),
    priority: z.number().int().positive().safe(),
    enabled: z.boolean(),
    decision: ruleDecisionSchema,
    query: ruleEntryQuerySchema,
  })
  .strict();
export const updateRuleRequestSchema = createRuleRequestSchema
  .extend({ expectedVersion: z.number().int().positive().safe() })
  .strict();
export const deleteRuleRequestSchema = z.object({ expectedVersion: z.number().int().positive().safe() }).strict();
export const ruleReorderRequestSchema = z
  .object({
    expectedRuleSetVersion: z.number().int().positive().safe(),
    ruleIds: uniqueRuleIdsSchema,
  })
  .strict();
export const ruleListResponseSchema = z
  .object({
    success: z.literal(true),
    data: z.object({ rules: z.array(ruleSchema), ruleSet: ruleSetStateSchema }).strict(),
  })
  .strict();
export const ruleResponseSchema = z
  .object({
    success: z.literal(true),
    data: z.object({ rule: ruleSchema, ruleSet: ruleSetStateSchema }).strict(),
  })
  .strict();
export const deleteRuleResponseSchema = z
  .object({
    success: z.literal(true),
    data: z
      .object({
        ruleId: z.string().min(1),
        expectedVersion: z.number().int().positive().safe(),
        ruleSet: ruleSetStateSchema,
      })
      .strict(),
  })
  .strict();
export const ruleReorderResponseSchema = z
  .object({
    success: z.literal(true),
    data: z.object({ rules: z.array(ruleSchema), ruleSet: ruleSetStateSchema }).strict(),
  })
  .strict();

export const ruleEvaluationTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('entry-ids'), entryIds: uniqueEntryIdsSchema }).strict(),
  z.object({ kind: z.literal('all-entries') }).strict(),
]);
export const ruleEvaluationTextTraceSchema = z
  .object({
    retrieval: z.literal('lexical'),
    matched: z.boolean(),
    bm25: z.number().finite().nullable(),
    matchedFields: z.array(searchFieldSchema),
    excerpt: advancedSearchExcerptSchema.nullable(),
  })
  .strict()
  .superRefine((trace, context) => {
    if (trace.matched !== (trace.bm25 !== null)) {
      context.addIssue({
        code: 'custom',
        message: 'Lexical matched state must agree with bm25 evidence',
        path: ['matched'],
      });
    }
    if (!trace.matched && (trace.matchedFields.length !== 0 || trace.excerpt !== null)) {
      context.addIssue({
        code: 'custom',
        message: 'Unmatched lexical traces cannot contain matched evidence',
        path: ['matchedFields'],
      });
    }
    if (trace.matched && trace.matchedFields.length === 0) {
      context.addIssue({
        code: 'custom',
        message: 'Matched lexical traces require at least one matched field',
        path: ['matchedFields'],
      });
    }
  });
export const evaluatedRuleSchema = z
  .object({
    ruleId: z.string().min(1),
    ruleVersion: z.number().int().positive().safe(),
    name: z.string().min(1),
    priority: z.number().int().positive().safe(),
    queryVersion: z.literal(1),
    matched: z.boolean(),
    queryTrace: z
      .object({
        text: ruleEvaluationTextTraceSchema.nullable(),
        filter: entryFilterTraceSchema.nullable(),
      })
      .strict(),
  })
  .strict();
const evaluatedRulesSchema = z.array(evaluatedRuleSchema).superRefine((rules, context) => {
  const ids = new Set<string>();
  let matchedIndex = -1;
  for (const [index, rule] of rules.entries()) {
    if (ids.has(rule.ruleId)) {
      context.addIssue({ code: 'custom', message: 'Evaluated Rule ids must be unique', path: [index, 'ruleId'] });
    }
    ids.add(rule.ruleId);
    if (index > 0 && rules[index - 1]!.priority >= rule.priority) {
      context.addIssue({
        code: 'custom',
        message: 'Evaluated Rules must use ascending unique priorities',
        path: [index, 'priority'],
      });
    }
    if (rule.matched) {
      matchedIndex = index;
    }
  }
  if (matchedIndex >= 0 && matchedIndex !== rules.length - 1) {
    context.addIssue({
      code: 'custom',
      message: 'Rule evaluation must stop at the first match',
      path: [matchedIndex, 'matched'],
    });
  }
});
export const matchedRuleSnapshotSchema = z
  .object({
    ruleId: z.string().min(1),
    ruleVersion: z.number().int().positive().safe(),
    name: z.string().min(1),
    priority: z.number().int().positive().safe(),
  })
  .strict();
const ruleEvaluationItemIdentitySchema = z.object({
  entryId: z.string().min(1),
  evaluatedRevisionId: z.string().min(1),
  evaluatedIndexGeneration: z.string().min(1),
  ruleSetVersion: z.number().int().positive().safe(),
  evaluatedRules: evaluatedRulesSchema,
  evaluatedAtMs: unixTimestampMsSchema.safe(),
});
export const ruleEvaluationItemSchema = z.discriminatedUnion('status', [
  ruleEvaluationItemIdentitySchema
    .extend({
      status: z.literal('matched'),
      matchedRule: matchedRuleSnapshotSchema,
      decision: ruleDecisionSchema,
    })
    .strict()
    .superRefine((item, context) => {
      const matched = item.evaluatedRules.at(-1);
      if (
        matched?.matched !== true ||
        matched.ruleId !== item.matchedRule.ruleId ||
        matched.ruleVersion !== item.matchedRule.ruleVersion ||
        matched.priority !== item.matchedRule.priority
      ) {
        context.addIssue({
          code: 'custom',
          message: 'Matched Rule snapshot must identify the terminal evaluated Rule',
          path: ['matchedRule'],
        });
      }
    }),
  ruleEvaluationItemIdentitySchema
    .extend({
      status: z.literal('unmatched'),
    })
    .strict()
    .refine((item) => item.evaluatedRules.every((rule) => !rule.matched), {
      message: 'Unmatched items cannot contain a matched Rule',
      path: ['evaluatedRules'],
    }),
]);
export const ruleEvaluationPreviewRequestSchema = z
  .object({
    target: ruleEvaluationTargetSchema,
    limit: z.number().int().min(1).max(100).default(50),
    cursor: z.string().min(1).optional(),
  })
  .strict();
export const ruleEvaluationPreviewCursorPayloadSchema = z
  .object({
    version: z.literal(1),
    targetHash: sha256HexSchema,
    inputSnapshotHash: sha256HexSchema,
    ruleSetVersion: z.number().int().positive().safe(),
    indexGeneration: z.string().min(1),
    lastCreatedAtMs: unixTimestampMsSchema.safe(),
    lastEntryId: z.string().min(1),
  })
  .strict();
const ruleEvaluationSummarySchema = z
  .object({
    candidateCount: z.number().int().nonnegative().safe(),
    matchedCount: z.number().int().nonnegative().safe(),
    keepCount: z.number().int().nonnegative().safe(),
    excludeCount: z.number().int().nonnegative().safe(),
    unmatchedCount: z.number().int().nonnegative().safe(),
  })
  .strict()
  .superRefine((summary, context) => {
    if (
      summary.matchedCount !== summary.keepCount + summary.excludeCount ||
      summary.candidateCount !== summary.matchedCount + summary.unmatchedCount
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Rule evaluation counts must describe one result per candidate',
        path: ['candidateCount'],
      });
    }
  });
export const ruleEvaluationPreviewResponseSchema = z
  .object({
    success: z.literal(true),
    data: ruleEvaluationSummarySchema
      .extend({
        target: ruleEvaluationTargetSchema,
        ruleSetVersion: z.number().int().positive().safe(),
        queryVersions: z.tuple([z.literal(1)]),
        indexGeneration: z.string().min(1),
        inputSnapshotHash: sha256HexSchema,
        items: z.array(ruleEvaluationItemSchema),
        nextCursor: z.string().min(1).nullable(),
      })
      .strict()
      .superRefine((data, context) => {
        if (data.items.length > data.candidateCount) {
          context.addIssue({
            code: 'custom',
            message: 'Preview page cannot exceed the candidate count',
            path: ['items'],
          });
        }
        if (data.target.kind === 'entry-ids' && data.candidateCount !== data.target.entryIds.length) {
          context.addIssue({
            code: 'custom',
            message: 'Explicit preview targets require one candidate per requested Entry',
            path: ['candidateCount'],
          });
        }
        const entryIds = new Set<string>();
        for (const [index, item] of data.items.entries()) {
          if (entryIds.has(item.entryId)) {
            context.addIssue({
              code: 'custom',
              message: 'Preview items must identify unique Entries',
              path: ['items', index, 'entryId'],
            });
          }
          entryIds.add(item.entryId);
          if (item.ruleSetVersion !== data.ruleSetVersion || item.evaluatedIndexGeneration !== data.indexGeneration) {
            context.addIssue({
              code: 'custom',
              message: 'Preview items must match the preview snapshot identity',
              path: ['items', index],
            });
          }
          if (data.target.kind === 'entry-ids' && !data.target.entryIds.includes(item.entryId)) {
            context.addIssue({
              code: 'custom',
              message: 'Preview items must belong to the requested target',
              path: ['items', index, 'entryId'],
            });
          }
        }
      }),
  })
  .strict();

export const ruleEvaluationRunTriggerSchema = z.enum(['feed-change', 'manual-apply', 'history-replay']);
const ruleEvaluationRunIdentitySchema = z.object({
  id: z.string().min(1),
  trigger: ruleEvaluationRunTriggerSchema,
  target: ruleEvaluationTargetSchema,
  idempotencyKey: z.string().min(1),
  inputHash: sha256HexSchema,
  retryOfRunId: z.string().min(1).nullable(),
  ruleSetVersion: z.number().int().positive().safe(),
  indexGeneration: z.string().min(1),
  queryVersions: z.tuple([z.literal(1)]),
  startedAtMs: unixTimestampMsSchema.safe(),
  completedAtMs: unixTimestampMsSchema.safe(),
});
export const ruleEvaluationRunSchema = z
  .discriminatedUnion('status', [
    ruleEvaluationRunIdentitySchema
      .merge(ruleEvaluationSummarySchema)
      .extend({
        status: z.literal('succeeded'),
        error: z.null(),
      })
      .strict(),
    ruleEvaluationRunIdentitySchema
      .extend({
        status: z.literal('failed'),
        candidateCount: z.null(),
        matchedCount: z.null(),
        keepCount: z.null(),
        excludeCount: z.null(),
        unmatchedCount: z.null(),
        error: z.object({ code: z.string().min(1), message: z.string().min(1) }).strict(),
      })
      .strict(),
  ])
  .superRefine((run, context) => {
    if (run.completedAtMs < run.startedAtMs) {
      context.addIssue({
        code: 'custom',
        message: 'Rule evaluation completion cannot precede its start',
        path: ['completedAtMs'],
      });
    }
    if (
      (run.target.kind === 'all-entries' && run.trigger !== 'history-replay') ||
      (run.target.kind === 'entry-ids' && run.trigger === 'history-replay')
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Rule evaluation trigger must match its target kind',
        path: ['trigger'],
      });
    }
    if (run.trigger === 'feed-change' && run.retryOfRunId !== null) {
      context.addIssue({
        code: 'custom',
        message: 'Automatic Rule evaluation runs cannot be explicit retries',
        path: ['retryOfRunId'],
      });
    }
    if (
      run.status === 'succeeded' &&
      run.target.kind === 'entry-ids' &&
      run.candidateCount !== run.target.entryIds.length
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Explicit Rule evaluation runs require one candidate per requested Entry',
        path: ['candidateCount'],
      });
    }
  });
export const ruleEvaluationApplyRequestSchema = z
  .object({
    target: ruleEvaluationTargetSchema,
    idempotencyKey: z.string().min(1),
    retryOfRunId: z.string().min(1).optional(),
  })
  .strict();
export const ruleEvaluationRunResponseSchema = z
  .object({ success: z.literal(true), data: z.object({ run: ruleEvaluationRunSchema }).strict() })
  .strict();
export const ruleEvaluationHistoryQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(50),
    cursor: z.string().min(1).optional(),
  })
  .strict();
export const ruleEvaluationHistoryResponseSchema = z
  .object({
    success: z.literal(true),
    data: z
      .object({
        runs: z.array(ruleEvaluationRunSchema),
        nextCursor: z.string().min(1).nullable(),
      })
      .strict(),
  })
  .strict();
export const ruleEvaluationRunDetailResponseSchema = z
  .object({
    success: z.literal(true),
    data: z
      .object({
        run: ruleEvaluationRunSchema,
        items: z.array(ruleEvaluationItemSchema),
      })
      .strict()
      .superRefine((data, context) => {
        if (data.run.status === 'failed') {
          if (data.items.length !== 0) {
            context.addIssue({
              code: 'custom',
              message: 'Failed Rule runs cannot contain audit items',
              path: ['items'],
            });
          }
          return;
        }
        const entryIds = new Set<string>();
        let matchedCount = 0;
        let keepCount = 0;
        let excludeCount = 0;
        let unmatchedCount = 0;
        for (const [index, item] of data.items.entries()) {
          if (entryIds.has(item.entryId)) {
            context.addIssue({
              code: 'custom',
              message: 'Rule evaluation detail items must identify unique Entries',
              path: ['items', index, 'entryId'],
            });
          }
          entryIds.add(item.entryId);
          if (
            item.ruleSetVersion !== data.run.ruleSetVersion ||
            item.evaluatedIndexGeneration !== data.run.indexGeneration ||
            item.evaluatedAtMs < data.run.startedAtMs ||
            item.evaluatedAtMs > data.run.completedAtMs ||
            (data.run.target.kind === 'entry-ids' && !data.run.target.entryIds.includes(item.entryId))
          ) {
            context.addIssue({
              code: 'custom',
              message: 'Rule evaluation detail item does not belong to the run snapshot',
              path: ['items', index],
            });
          }
          if (item.status === 'matched') {
            matchedCount += 1;
            if (item.decision === 'keep') keepCount += 1;
            else excludeCount += 1;
          } else {
            unmatchedCount += 1;
          }
        }
        if (
          data.items.length > data.run.candidateCount ||
          matchedCount > data.run.matchedCount ||
          keepCount > data.run.keepCount ||
          excludeCount > data.run.excludeCount ||
          unmatchedCount > data.run.unmatchedCount
        ) {
          context.addIssue({
            code: 'custom',
            message: 'Rule evaluation detail exceeds the run summary',
            path: ['items'],
          });
        }
      }),
  })
  .strict();

export const ruleDecisionSchemaRecord = z
  .object({
    entryId: z.string().min(1),
    evaluatedRevisionId: z.string().min(1),
    evaluatedIndexGeneration: z.string().min(1),
    evaluatedRuleSetVersion: z.number().int().positive().safe(),
    ruleId: z.string().min(1),
    ruleVersion: z.number().int().positive().safe(),
    queryVersion: z.literal(1),
    decision: ruleDecisionSchema,
    runId: z.string().min(1),
    decidedAtMs: unixTimestampMsSchema.safe(),
  })
  .strict();
export const ruleDecisionStatusSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('unevaluated'), entryId: z.string().min(1) }).strict(),
  z
    .object({
      status: z.literal('pending'),
      entryId: z.string().min(1),
      revisionId: z.string().min(1),
      queuedAtMs: unixTimestampMsSchema.safe(),
    })
    .strict(),
  z
    .object({
      status: z.literal('failed'),
      entryId: z.string().min(1),
      runId: z.string().min(1),
      code: z.string().min(1),
      message: z.string().min(1),
    })
    .strict(),
  z
    .object({
      status: z.literal('unmatched'),
      entryId: z.string().min(1),
      runId: z.string().min(1),
      evaluatedAtMs: unixTimestampMsSchema.safe(),
    })
    .strict(),
  z
    .object({
      status: z.literal('current'),
      entryId: z.string().min(1),
      decision: ruleDecisionSchemaRecord,
    })
    .strict()
    .refine((value) => value.entryId === value.decision.entryId, {
      message: 'Current Rule decision must belong to the requested Entry',
      path: ['decision', 'entryId'],
    }),
  z
    .object({
      status: z.literal('stale'),
      entryId: z.string().min(1),
      decision: ruleDecisionSchemaRecord,
    })
    .strict()
    .refine((value) => value.entryId === value.decision.entryId, {
      message: 'Stale Rule decision must belong to the requested Entry',
      path: ['decision', 'entryId'],
    }),
]);
export const ruleDecisionStatusResponseSchema = z
  .object({ success: z.literal(true), data: ruleDecisionStatusSchema })
  .strict();

export const savedSearchActionResultSchema = z.union([
  savedSearchListResponseSchema,
  savedSearchResponseSchema,
  deleteSavedSearchResponseSchema,
  savedSearchExecutionResponseSchema,
  apiErrorResponseSchema,
]);
export const ruleActionResultSchema = z.union([
  ruleListResponseSchema,
  ruleResponseSchema,
  deleteRuleResponseSchema,
  ruleReorderResponseSchema,
  apiErrorResponseSchema,
]);
export const ruleEvaluationActionResultSchema = z.union([
  ruleEvaluationPreviewResponseSchema,
  ruleEvaluationRunResponseSchema,
  ruleEvaluationHistoryResponseSchema,
  ruleEvaluationRunDetailResponseSchema,
  ruleDecisionStatusResponseSchema,
  apiErrorResponseSchema,
]);

export function normalizeEntryQueryText(value: string): string {
  return value.normalize('NFKC').replace(/\s+/gu, ' ').trim();
}

export function canonicalizeEntryFilterNode(node: EntryFilterNode): EntryFilterNode {
  return entryFilterNodeSchema.parse(node);
}

export function canonicalizeEntryQueryV1(query: EntryQueryV1): CanonicalEntryQueryV1 {
  const parsed = entryQueryV1Schema.parse(query);
  const { cursor: _cursor, ...canonical } = parsed;
  return canonical;
}

export function stableEntryQueryJson(query: EntryQueryV1): string {
  return JSON.stringify(canonicalizeEntryQueryV1(query));
}

export function assertEntryQueryAllowedForRule(query: EntryQueryV1): CanonicalEntryQueryV1 {
  const canonical = canonicalizeEntryQueryV1(query);
  if (canonical.text !== null && canonical.text.retrieval !== 'lexical') {
    throw new Error('Rules only support lexical text retrieval');
  }
  return canonical;
}

function canonicalizeEntryFilterNodeUnchecked(node: EntryFilterNodeInput): EntryFilterNodeInput {
  if (node.type === 'scope' || node.type === 'tags-all') return node;
  if (node.type === 'not') {
    return { type: 'not', child: canonicalizeEntryFilterNodeUnchecked(node.child) };
  }
  const children = node.children
    .flatMap((child) => {
      const canonical = canonicalizeEntryFilterNodeUnchecked(child);
      return canonical.type === node.type ? canonical.children : [canonical];
    })
    .toSorted((left, right) => codeUnitCompare(JSON.stringify(left), JSON.stringify(right)));
  return { type: node.type, children };
}

function inspectAdvancedSearchFilterDuplicates(
  node: EntryFilterNodeInput,
  context: z.RefinementCtx,
  path: Array<string | number> = [],
): void {
  if (node.type === 'not') {
    inspectAdvancedSearchFilterDuplicates(node.child, context, [...path, 'child']);
    return;
  }
  if (node.type !== 'all' && node.type !== 'any') return;
  const canonicalChildren = node.children.flatMap((child) => {
    const canonical = canonicalizeEntryFilterNodeUnchecked(child);
    return canonical.type === node.type ? canonical.children : [canonical];
  });
  const seen = new Set<string>();
  for (const [index, child] of canonicalChildren.entries()) {
    const identity = JSON.stringify(child);
    if (seen.has(identity)) {
      context.addIssue({
        code: 'custom',
        message: 'Advanced search filter children must be unique',
        path: [...path, 'children', index],
      });
    }
    seen.add(identity);
  }
  for (const [index, child] of node.children.entries()) {
    inspectAdvancedSearchFilterDuplicates(child, context, [...path, 'children', index]);
  }
}

export const readingCountsSchema = z
  .object({
    inbox: z.number().int().nonnegative(),
    unread: z.number().int().nonnegative(),
    favorite: z.number().int().nonnegative(),
    later: z.number().int().nonnegative(),
    archive: z.number().int().nonnegative(),
  })
  .strict();

export const readingCountsResponseSchema = z
  .object({
    success: z.literal(true),
    data: readingCountsSchema,
  })
  .strict();

export const readingEntryCommandSchema = z
  .object({
    command: z.enum([
      'mark-read',
      'mark-unread',
      'star',
      'unstar',
      'save-for-later',
      'remove-from-later',
      'archive',
      'unarchive',
    ]),
  })
  .strict();
export const readingEntryCommandRequestSchema = readingEntryCommandSchema;

export const readingEntryCommandResponseSchema = z
  .object({
    success: z.literal(true),
    data: z
      .object({
        state: entryReadingStateSchema,
        counts: readingCountsSchema,
      })
      .strict(),
  })
  .strict();

export const readingBatchCommandRequestSchema = z
  .object({
    entryIds: uniqueEntryIdsSchema,
    command: readingEntryCommandSchema.shape.command,
  })
  .strict();

export const readingBatchCommandResponseSchema = z
  .object({
    success: z.literal(true),
    data: z
      .object({
        items: z.array(entryReadingStateSchema),
        affectedCount: z.number().int().nonnegative(),
        counts: readingCountsSchema,
      })
      .strict()
      .superRefine((data, context) => {
        const seen = new Set<string>();
        for (const [index, item] of data.items.entries()) {
          if (seen.has(item.entryId)) {
            context.addIssue({
              code: 'custom',
              message: 'Batch result entry ids must be unique',
              path: ['items', index],
            });
          }
          seen.add(item.entryId);
        }
        if (data.affectedCount > data.items.length) {
          context.addIssue({
            code: 'custom',
            message: 'Batch affected count cannot exceed confirmed item count',
            path: ['affectedCount'],
          });
        }
      }),
  })
  .strict();

export const readingScopeUnreadCountResponseSchema = z
  .object({
    success: z.literal(true),
    data: z.object({ unreadCount: z.number().int().nonnegative() }).strict(),
  })
  .strict();

export const readingScopeCommandRequestSchema = z
  .object({
    scope: readingScopeCommandScopeSchema,
    command: z.literal('mark-read'),
  })
  .strict();

export const readingScopeCommandPreviewResponseSchema = z
  .object({
    success: z.literal(true),
    data: z.object({ candidateCount: z.number().int().nonnegative() }).strict(),
  })
  .strict();

export const readingScopeCommandResponseSchema = z
  .object({
    success: z.literal(true),
    data: z
      .object({
        affectedCount: z.number().int().nonnegative(),
        counts: readingCountsSchema,
      })
      .strict(),
  })
  .strict();

export const BUSINESS_EVENT_VERSION = 1 as const;

const businessEventIdentitySchema = z
  .string()
  .refine((value) => !/[\r\n]/.test(value), 'Business event identities cannot contain line breaks')
  .pipe(z.string().trim().min(1));
const businessEventRequestIdSchema = z
  .string()
  .refine((value) => !/[\r\n]/.test(value), 'Business event request IDs cannot contain line breaks')
  .pipe(agentRequestIdSchema);
const businessEventEnvelopeShape = {
  version: z.literal(BUSINESS_EVENT_VERSION),
  eventId: businessEventIdentitySchema,
  sequence: z.number().int().positive(),
  occurredAtMs: unixTimestampMsSchema,
};

function readingStateConfirmsCommand(
  command: z.infer<typeof readingEntryCommandSchema>['command'],
  state: z.infer<typeof entryReadingStateSchema>,
): boolean {
  switch (command) {
    case 'mark-read':
      return state.isRead;
    case 'mark-unread':
      return !state.isRead;
    case 'star':
      return state.isStarred;
    case 'unstar':
      return !state.isStarred;
    case 'save-for-later':
      return state.isSavedForLater;
    case 'remove-from-later':
      return !state.isSavedForLater;
    case 'archive':
      return state.isArchived && state.isRead && !state.isSavedForLater;
    case 'unarchive':
      return !state.isArchived && state.isRead && !state.isSavedForLater;
  }
}

export const businessEventReadyFrameSchema = z
  .object({
    ...businessEventEnvelopeShape,
    kind: z.literal('stream.ready'),
    connectionId: businessEventIdentitySchema,
  })
  .strict();

const readingEntryBusinessEventChangeSchema = z
  .object({
    type: z.literal('entry'),
    entryId: z.string().min(1),
    command: readingEntryCommandSchema.shape.command,
    result: readingEntryCommandResponseSchema.shape.data,
  })
  .strict()
  .superRefine((change, context) => {
    if (change.entryId !== change.result.state.entryId) {
      context.addIssue({
        code: 'custom',
        message: 'Reading Entry event result must belong to the requested Entry',
        path: ['result', 'state', 'entryId'],
      });
    }
    if (!readingStateConfirmsCommand(change.command, change.result.state)) {
      context.addIssue({
        code: 'custom',
        message: 'Reading Entry event state must confirm the requested command',
        path: ['result', 'state'],
      });
    }
  });

const readingBatchBusinessEventChangeSchema = z
  .object({
    type: z.literal('batch'),
    entryIds: uniqueEntryIdsSchema,
    command: readingEntryCommandSchema.shape.command,
    result: readingBatchCommandResponseSchema.shape.data,
  })
  .strict()
  .superRefine((change, context) => {
    const requestedIds = new Set(change.entryIds);
    const resultIds = new Set(change.result.items.map((item) => item.entryId));
    if (requestedIds.size !== resultIds.size || [...requestedIds].some((entryId) => !resultIds.has(entryId))) {
      context.addIssue({
        code: 'custom',
        message: 'Reading batch event result ids must exactly match the requested Entry ids',
        path: ['result', 'items'],
      });
    }
    for (const [index, state] of change.result.items.entries()) {
      if (readingStateConfirmsCommand(change.command, state)) continue;
      context.addIssue({
        code: 'custom',
        message: 'Reading batch event states must confirm the requested command',
        path: ['result', 'items', index],
      });
    }
  });

export const readingEntriesChangedBusinessEventSchema = z
  .object({
    ...businessEventEnvelopeShape,
    kind: z.literal('reading.entries-changed'),
    requestId: businessEventRequestIdSchema,
    change: z.discriminatedUnion('type', [
      readingEntryBusinessEventChangeSchema,
      readingBatchBusinessEventChangeSchema,
    ]),
  })
  .strict();

export const readingScopeChangedBusinessEventSchema = z
  .object({
    ...businessEventEnvelopeShape,
    kind: z.literal('reading.scope-changed'),
    requestId: businessEventRequestIdSchema,
    change: z
      .object({
        scope: readingScopeCommandScopeSchema,
        command: z.literal('mark-read'),
        committedAtMs: unixTimestampMsSchema,
        result: readingScopeCommandResponseSchema.shape.data,
      })
      .strict(),
  })
  .strict();

export const businessEventSchema = z.discriminatedUnion('kind', [
  readingEntriesChangedBusinessEventSchema,
  readingScopeChangedBusinessEventSchema,
]);

export const businessEventStreamFrameSchema = z.discriminatedUnion('kind', [
  businessEventReadyFrameSchema,
  readingEntriesChangedBusinessEventSchema,
  readingScopeChangedBusinessEventSchema,
]);

export const readingEntriesActionResultSchema = z.union([readingEntriesResponseSchema, apiErrorResponseSchema]);
export const readingCountsActionResultSchema = z.union([readingCountsResponseSchema, apiErrorResponseSchema]);
export const readingEntryCommandActionResultSchema = z.union([
  readingEntryCommandResponseSchema,
  apiErrorResponseSchema,
]);
export const readingBatchCommandActionResultSchema = z.union([
  readingBatchCommandResponseSchema,
  apiErrorResponseSchema,
]);
export const readingScopeUnreadCountActionResultSchema = z.union([
  readingScopeUnreadCountResponseSchema,
  apiErrorResponseSchema,
]);
export const readingScopeCommandPreviewActionResultSchema = z.union([
  readingScopeCommandPreviewResponseSchema,
  apiErrorResponseSchema,
]);
export const readingScopeCommandActionResultSchema = z.union([
  readingScopeCommandResponseSchema,
  apiErrorResponseSchema,
]);

const agentUnreadEntryBaseSchema = z
  .object({
    entryId: z.string().min(1),
    feedId: z.string().min(1),
    sourceKey: z.string().min(1),
    title: z.string().min(1),
    author: z.string().min(1).nullable(),
    publishedAtMs: unixTimestampMsSchema.nullable(),
    state: entryReadingStateSchema,
  })
  .strict()
  .superRefine((entry, context) => {
    if (entry.entryId !== entry.state.entryId) {
      context.addIssue({
        code: 'custom',
        message: 'Agent Entry state must belong to the projected Entry',
        path: ['state', 'entryId'],
      });
    }
    if (entry.state.isRead) {
      context.addIssue({
        code: 'custom',
        message: 'Unread list results cannot contain a read Entry',
        path: ['state', 'isRead'],
      });
    }
  });

export const agentEffectiveContentSchema = z.discriminatedUnion('source', [
  z
    .object({
      contentAvailable: z.literal(true),
      source: z.literal('web-snapshot'),
      contentHtml: z.string().min(1),
      contentText: z.string().min(1),
    })
    .strict(),
  z
    .object({
      contentAvailable: z.literal(true),
      source: z.literal('feed-html'),
      contentHtml: z.string().min(1),
      contentText: z.string().min(1).nullable(),
    })
    .strict(),
  z
    .object({
      contentAvailable: z.literal(true),
      source: z.literal('feed-text'),
      contentHtml: z.null(),
      contentText: z.string().min(1),
    })
    .strict(),
  z
    .object({
      contentAvailable: z.literal(false),
      source: z.literal('none'),
      contentHtml: z.null(),
      contentText: z.null(),
    })
    .strict(),
]);

const agentUnreadEntryWithContentSchema = z
  .object({
    ...agentUnreadEntryBaseSchema.shape,
    content: agentEffectiveContentSchema,
  })
  .strict()
  .superRefine((entry, context) => {
    const { content: _content, ...baseEntry } = entry;
    const parsed = agentUnreadEntryBaseSchema.safeParse(baseEntry);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        context.addIssue({ code: 'custom', message: issue.message, path: issue.path });
      }
    }
  });

const agentListUnreadEntriesWithoutContentResultSchema = z
  .object({
    success: z.literal(true),
    data: z
      .object({
        includeContent: z.literal(false),
        entries: z.array(agentUnreadEntryBaseSchema),
        nextCursor: z.string().min(1).nullable(),
        counts: readingCountsSchema,
      })
      .strict(),
  })
  .strict();

const agentListUnreadEntriesWithContentResultSchema = z
  .object({
    success: z.literal(true),
    data: z
      .object({
        includeContent: z.literal(true),
        entries: z.array(agentUnreadEntryWithContentSchema),
        nextCursor: z.string().min(1).nullable(),
        counts: readingCountsSchema,
      })
      .strict(),
  })
  .strict();

export const agentListUnreadEntriesSuccessSchema = z.union([
  agentListUnreadEntriesWithoutContentResultSchema,
  agentListUnreadEntriesWithContentResultSchema,
]);

export const agentListUnreadEntriesResultSchema = z.union([
  agentListUnreadEntriesSuccessSchema,
  agentToolErrorEnvelopeSchema,
]);

const agentMarkEntryReadSuccessSchema = z
  .object({
    success: z.literal(true),
    data: z.object({ state: entryReadingStateSchema, counts: readingCountsSchema }).strict(),
  })
  .strict()
  .refine((result) => result.data.state.isRead, {
    message: 'Mark-read success must confirm a read Entry state',
    path: ['data', 'state', 'isRead'],
  });

const agentMarkEntryUnreadSuccessSchema = z
  .object({
    success: z.literal(true),
    data: z.object({ state: entryReadingStateSchema, counts: readingCountsSchema }).strict(),
  })
  .strict()
  .refine((result) => !result.data.state.isRead, {
    message: 'Mark-unread success must confirm an unread Entry state',
    path: ['data', 'state', 'isRead'],
  });

export const agentMarkEntryReadResultSchema = z.union([agentMarkEntryReadSuccessSchema, agentToolErrorEnvelopeSchema]);
export const agentMarkEntryUnreadResultSchema = z.union([
  agentMarkEntryUnreadSuccessSchema,
  agentToolErrorEnvelopeSchema,
]);

const agentCreateFeedSuccessSchema = z
  .object({
    success: z.literal(true),
    data: z
      .object({
        feedId: agentFeedIdSchema,
        url: nullableHttpUrlSchema.unwrap(),
        title: z.string().trim().min(1),
        format: feedFormatSchema,
        entryCount: z.number().int().nonnegative(),
        status: z.enum(['updated', 'unchanged']),
        insertedEntryCount: z.number().int().nonnegative(),
        ruleEvaluationStatus: ruleEvaluationEnqueueStatusSchema,
      })
      .strict(),
  })
  .strict();

const agentDeleteFeedPreviewSuccessSchema = z
  .object({
    success: z.literal(true),
    data: z
      .object({
        mode: z.literal('preview'),
        feed: z
          .object({
            id: agentFeedIdSchema,
            title: z.string().trim().min(1),
            url: nullableHttpUrlSchema.unwrap(),
          })
          .strict(),
        entryCount: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict();

const agentDeleteFeedCommitSuccessSchema = z
  .object({
    success: z.literal(true),
    data: z
      .object({
        mode: z.literal('deleted'),
        feedId: agentFeedIdSchema,
        deletedEntryCount: z.number().int().nonnegative(),
        deletedAtMs: unixTimestampMsSchema,
      })
      .strict(),
  })
  .strict();

export const agentCreateFeedResultSchema = z.union([agentCreateFeedSuccessSchema, agentToolErrorEnvelopeSchema]);
export const agentDeleteFeedResultSchema = z.union([
  agentDeleteFeedPreviewSuccessSchema,
  agentDeleteFeedCommitSuccessSchema,
  agentToolErrorEnvelopeSchema,
]);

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

export const createFolderRequestSchema = z
  .object({
    parentId: z.string().min(1).nullable(),
    name: folderNameSchema,
  })
  .strict();

export const renameFolderRequestSchema = z
  .object({
    folderId: z.string().min(1),
    name: folderNameSchema,
  })
  .strict();

export const moveFolderRequestSchema = z
  .object({
    folderId: z.string().min(1),
    parentId: z.string().min(1).nullable(),
  })
  .strict();

export const deleteFolderRequestSchema = z.object({ folderId: z.string().min(1) }).strict();

export const moveFeedToFolderRequestSchema = z
  .object({
    feedId: z.string().min(1),
    folderId: z.string().min(1).nullable(),
  })
  .strict();

export const folderMutationResponseSchema = z
  .object({
    success: z.literal(true),
    data: z.object({ folder: folderSchema }).strict(),
  })
  .strict();

export const deleteFolderResponseSchema = z
  .object({
    success: z.literal(true),
    data: z.object({ folderId: z.string().min(1) }).strict(),
  })
  .strict();

export const feedFolderAssignmentSchema = z
  .object({
    feedId: z.string().min(1),
    folderId: z.string().min(1).nullable(),
  })
  .strict();

export const moveFeedToFolderResponseSchema = z
  .object({
    success: z.literal(true),
    data: z.object({ assignment: feedFolderAssignmentSchema }).strict(),
  })
  .strict();

export const folderNotEmptyErrorResponseSchema = z
  .object({
    success: z.literal(false),
    error: z
      .object({
        code: z.literal('FOLDER_NOT_EMPTY'),
        message: z.string().min(1),
        requestId: z.string().min(1),
        directFeedCount: z.number().int().nonnegative(),
        directChildFolderCount: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict();

export const folderMutationActionResultSchema = z.union([folderMutationResponseSchema, apiErrorResponseSchema]);
const deleteFolderGenericErrorResponseSchema = apiErrorResponseSchema.refine(
  (response) => response.error.code !== 'FOLDER_NOT_EMPTY',
  {
    message: 'FOLDER_NOT_EMPTY errors must include direct folder blocker counts',
    path: ['error', 'code'],
  },
);
export const deleteFolderActionResultSchema = z.union([
  deleteFolderResponseSchema,
  folderNotEmptyErrorResponseSchema,
  deleteFolderGenericErrorResponseSchema,
]);
export const moveFeedToFolderActionResultSchema = z.union([moveFeedToFolderResponseSchema, apiErrorResponseSchema]);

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

const opmlExplicitFolderPathsSchema = z.array(opmlFolderPathSchema.min(1)).superRefine((paths, context) => {
  const seen = new Set<string>();
  for (let index = 0; index < paths.length; index += 1) {
    const key = JSON.stringify(paths[index]);
    if (seen.has(key)) {
      context.addIssue({
        code: 'custom',
        message: 'folderPaths must not contain duplicate paths',
        path: [index],
      });
    }
    seen.add(key);
  }
});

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
    folderPaths: opmlExplicitFolderPathsSchema,
    items: z.array(opmlPreviewItemSchema),
  })
  .refine((value) => value.summary.folderCount === value.folderPaths.length, {
    message: 'folderCount must match the number of explicit folder paths',
    path: ['summary', 'folderCount'],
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
    folderPaths: opmlExplicitFolderPathsSchema,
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
export type DesktopRuntimeSettings = z.infer<typeof desktopRuntimeSettingsSchema>;
export type UpdateDesktopRuntimeSettings = z.infer<typeof updateDesktopRuntimeSettingsSchema>;
export type CreateFeedRequest = z.infer<typeof createFeedRequestSchema>;
export type CreateFeedActionResult = z.infer<typeof createFeedActionResultSchema>;
export type CreateFeedResponse = z.infer<typeof createFeedResponseSchema>;
export type DeleteFeedRequest = z.infer<typeof deleteFeedRequestSchema>;
export type FeedDeletePreviewResponse = z.infer<typeof feedDeletePreviewResponseSchema>;
export type DeleteFeedResponse = z.infer<typeof deleteFeedResponseSchema>;
export type Entry = z.infer<typeof entrySchema>;
export type EntryRevisionSourceKind = z.infer<typeof entryRevisionSourceKindSchema>;
export type EntryRevisionSummary = z.infer<typeof entryRevisionSummarySchema>;
export type EntryRevisionSnapshot = z.infer<typeof entryRevisionSnapshotSchema>;
export type EntryRevisionDiffField = z.infer<typeof entryRevisionDiffFieldSchema>;
export type EntryRevisionDiffSegment = z.infer<typeof entryRevisionDiffSegmentSchema>;
export type EntryRevisionDiff = z.infer<typeof entryRevisionDiffSchema>;
export type EntryRevisionPage = z.infer<typeof entryRevisionPageSchema>;
export type EntryRevisionDetail = z.infer<typeof entryRevisionDetailSchema>;
export type EntryRevisionListQuery = z.infer<typeof entryRevisionListQuerySchema>;
export type EntryRevisionPageResponse = z.infer<typeof entryRevisionPageResponseSchema>;
export type EntryRevisionDetailResponse = z.infer<typeof entryRevisionDetailResponseSchema>;
export type EntryRevisionPageActionResult = z.infer<typeof entryRevisionPageActionResultSchema>;
export type EntryRevisionDetailActionResult = z.infer<typeof entryRevisionDetailActionResultSchema>;
export type ContentErrorCode = z.infer<typeof contentErrorCodeSchema>;
export type ContentError = z.infer<typeof contentErrorSchema>;
export type EntryContentSnapshot = z.infer<typeof entryContentSnapshotSchema>;
export type EntryContentExtractionState = z.infer<typeof entryContentExtractionStateSchema>;
export type EntryEffectiveContent = z.infer<typeof entryEffectiveContentSchema>;
export type EntryContentDetail = z.infer<typeof entryContentDetailSchema>;
export type EntryContentDetailResponse = z.infer<typeof entryContentDetailResponseSchema>;
export type EntryContentExtractionStatus = z.infer<typeof entryContentExtractionStatusSchema>;
export type EntryContentExtractionResponse = z.infer<typeof entryContentExtractionResponseSchema>;
export type EntryContentDetailActionResult = z.infer<typeof entryContentDetailActionResultSchema>;
export type EntryContentExtractionActionResult = z.infer<typeof entryContentExtractionActionResultSchema>;
export type EntryReadingState = z.infer<typeof entryReadingStateSchema>;
export type DuplicateGroupReason = z.infer<typeof duplicateGroupReasonSchema>;
export type DuplicateGroupSource = z.infer<typeof duplicateGroupSourceSchema>;
export type DuplicateGroupMember = z.infer<typeof duplicateGroupMemberSchema>;
export type DuplicateGroupFailure = z.infer<typeof duplicateGroupFailureSchema>;
export type DuplicateGroupFreshness = z.infer<typeof duplicateGroupFreshnessSchema>;
export type DuplicateGroupKind = z.infer<typeof duplicateGroupKindSchema>;
export type DuplicateGroup = z.infer<typeof duplicateGroupSchema>;
export type DuplicateGroupListQuery = z.infer<typeof duplicateGroupListQuerySchema>;
export type DuplicateGroupCursorPayload = z.infer<typeof duplicateGroupCursorPayloadSchema>;
export type DuplicateGroupPage = z.infer<typeof duplicateGroupPageSchema>;
export type DuplicateGroupPageResponse = z.infer<typeof duplicateGroupPageResponseSchema>;
export type DuplicateGroupPageActionResult = z.infer<typeof duplicateGroupPageActionResultSchema>;
export type DuplicateGroupUnavailableStatus = z.infer<typeof duplicateGroupUnavailableStatusSchema>;
export type DuplicateGroupAvailableStatus = z.infer<typeof duplicateGroupAvailableStatusSchema>;
export type DuplicateGroupStatus = z.infer<typeof duplicateGroupStatusSchema>;
export type DuplicateGroupStatusResponse = z.infer<typeof duplicateGroupStatusResponseSchema>;
export type DuplicateGroupRebuildRequest = z.infer<typeof duplicateGroupRebuildRequestSchema>;
export type DuplicateGroupRebuildResponse = z.infer<typeof duplicateGroupRebuildResponseSchema>;
export type DuplicateGroupStatusActionResult = z.infer<typeof duplicateGroupStatusActionResultSchema>;
export type DuplicateGroupRebuildActionResult = z.infer<typeof duplicateGroupRebuildActionResultSchema>;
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
export type RuleEvaluationEnqueueStatus = z.infer<typeof ruleEvaluationEnqueueStatusSchema>;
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
export type CreateFolderRequest = z.infer<typeof createFolderRequestSchema>;
export type RenameFolderRequest = z.infer<typeof renameFolderRequestSchema>;
export type MoveFolderRequest = z.infer<typeof moveFolderRequestSchema>;
export type DeleteFolderRequest = z.infer<typeof deleteFolderRequestSchema>;
export type MoveFeedToFolderRequest = z.infer<typeof moveFeedToFolderRequestSchema>;
export type FolderMutationResponse = z.infer<typeof folderMutationResponseSchema>;
export type FolderMutationActionResult = z.infer<typeof folderMutationActionResultSchema>;
export type DeleteFolderResponse = z.infer<typeof deleteFolderResponseSchema>;
export type FolderNotEmptyErrorResponse = z.infer<typeof folderNotEmptyErrorResponseSchema>;
export type DeleteFolderActionResult = z.infer<typeof deleteFolderActionResultSchema>;
export type FeedFolderAssignment = z.infer<typeof feedFolderAssignmentSchema>;
export type MoveFeedToFolderResponse = z.infer<typeof moveFeedToFolderResponseSchema>;
export type MoveFeedToFolderActionResult = z.infer<typeof moveFeedToFolderActionResultSchema>;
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
export type Tag = z.infer<typeof tagSchema>;
export type EntryTagAssignment = z.infer<typeof entryTagAssignmentSchema>;
export type FeedDefaultTag = z.infer<typeof feedDefaultTagSchema>;
export type EntryTagItem = z.infer<typeof entryTagItemSchema>;
export type FeedDefaultTagItem = z.infer<typeof feedDefaultTagItemSchema>;
export type CreateTagRequest = z.infer<typeof createTagRequestSchema>;
export type RenameTagRequest = z.infer<typeof renameTagRequestSchema>;
export type DeleteTagRequest = z.infer<typeof deleteTagRequestSchema>;
export type EntryTagCommand = z.infer<typeof entryTagCommandSchema>;
export type EntryTagBatchCommand = z.infer<typeof entryTagBatchCommandSchema>;
export type FeedDefaultTagCommand = z.infer<typeof feedDefaultTagCommandSchema>;
export type FeedDefaultTagBackfillRequest = z.infer<typeof feedDefaultTagBackfillRequestSchema>;
export type TagListResponse = z.infer<typeof tagListResponseSchema>;
export type TagMutationResponse = z.infer<typeof tagMutationResponseSchema>;
export type DeleteTagResponse = z.infer<typeof deleteTagResponseSchema>;
export type EntryTagListResponse = z.infer<typeof entryTagListResponseSchema>;
export type FeedDefaultTagListResponse = z.infer<typeof feedDefaultTagListResponseSchema>;
export type EntryTagCommandResponse = z.infer<typeof entryTagCommandResponseSchema>;
export type EntryTagBatchCommandResponse = z.infer<typeof entryTagBatchCommandResponseSchema>;
export type FeedDefaultTagCommandResponse = z.infer<typeof feedDefaultTagCommandResponseSchema>;
export type FeedDefaultTagBackfillPreviewResponse = z.infer<typeof feedDefaultTagBackfillPreviewResponseSchema>;
export type FeedDefaultTagBackfillResponse = z.infer<typeof feedDefaultTagBackfillResponseSchema>;
export type TagNameConflictErrorResponse = z.infer<typeof tagNameConflictErrorResponseSchema>;
export type TagVersionConflictErrorResponse = z.infer<typeof tagVersionConflictErrorResponseSchema>;
export type TagInUseErrorResponse = z.infer<typeof tagInUseErrorResponseSchema>;
export type FeedDefaultTagConflictErrorResponse = z.infer<typeof feedDefaultTagConflictErrorResponseSchema>;
export type TagActionResult = z.infer<typeof tagActionResultSchema>;
export type EntryTagListActionResult = z.infer<typeof entryTagListActionResultSchema>;
export type EntryTagCommandActionResult = z.infer<typeof entryTagCommandActionResultSchema>;
export type FeedDefaultTagListActionResult = z.infer<typeof feedDefaultTagListActionResultSchema>;
export type FeedDefaultTagCommandActionResult = z.infer<typeof feedDefaultTagCommandActionResultSchema>;
export type FeedDefaultTagBackfillPreviewActionResult = z.infer<typeof feedDefaultTagBackfillPreviewActionResultSchema>;
export type FeedDefaultTagBackfillActionResult = z.infer<typeof feedDefaultTagBackfillActionResultSchema>;
export type ReadingEntry = z.infer<typeof readingEntrySchema>;
export type ReadingScope = z.infer<typeof readingScopeSchema>;
export type EntryReadingPosition = z.infer<typeof entryReadingPositionSchema>;
export type SaveEntryReadingPositionRequest = z.infer<typeof saveEntryReadingPositionRequestSchema>;
export type EntryReadingPositionResponse = z.infer<typeof entryReadingPositionResponseSchema>;
export type EntryReadingPositionActionResult = z.infer<typeof entryReadingPositionActionResultSchema>;
export type ReadingScopePosition = z.infer<typeof readingScopePositionSchema>;
export type SaveReadingScopePositionRequest = z.infer<typeof saveReadingScopePositionRequestSchema>;
export type ReadingScopePositionResponse = z.infer<typeof readingScopePositionResponseSchema>;
export type ReadingScopePositionActionResult = z.infer<typeof readingScopePositionActionResultSchema>;
export type ReadingAnchorWindowQuery = z.infer<typeof readingAnchorWindowQuerySchema>;
export type ReadingAnchorWindow = z.infer<typeof readingAnchorWindowSchema>;
export type ReadingAnchorWindowResponse = z.infer<typeof readingAnchorWindowResponseSchema>;
export type ReadingAnchorWindowActionResult = z.infer<typeof readingAnchorWindowActionResultSchema>;
export type ReadingScopeCommandScope = z.infer<typeof readingScopeCommandScopeSchema>;
export type ReadingEntriesQuery = z.infer<typeof readingEntriesQuerySchema>;
export type ReadingEntriesResponse = z.infer<typeof readingEntriesResponseSchema>;
export type ReadingEntriesActionResult = z.infer<typeof readingEntriesActionResultSchema>;
export type SearchEntriesQuery = z.infer<typeof searchEntriesQuerySchema>;
export type SearchEntriesResponse = z.infer<typeof searchEntriesResponseSchema>;
export type SearchEntriesActionResult = z.infer<typeof searchEntriesActionResultSchema>;
export type EntryFilterNode = z.output<typeof entryFilterNodeSchema>;
export type EntrySearchRetrieval = z.infer<typeof entrySearchRetrievalSchema>;
export type EntrySearchSort = z.infer<typeof entrySearchSortSchema>;
export type EntryQueryV1 = z.input<typeof entryQueryV1Schema>;
export type CanonicalEntryQueryV1 = Omit<z.output<typeof entryQueryV1Schema>, 'cursor'>;
export type SearchField = z.infer<typeof searchFieldSchema>;
export type EntryFilterTrace = z.infer<typeof entryFilterTraceSchema>;
export type AdvancedSearchHit = z.infer<typeof advancedSearchHitSchema>;
export type SearchCapabilityStatus = z.infer<typeof searchCapabilityStatusSchema>;
export type AdvancedSearchStatus = z.infer<typeof advancedSearchStatusSchema>;
export type AdvancedSearchResponse = z.infer<typeof advancedSearchResponseSchema>;
export type AdvancedSearchStatusResponse = z.infer<typeof advancedSearchStatusResponseSchema>;
export type AdvancedSearchRebuildRequest = z.infer<typeof advancedSearchRebuildRequestSchema>;
export type AdvancedSearchRebuildResponse = z.infer<typeof advancedSearchRebuildResponseSchema>;
export type AdvancedSearchActionResult = z.infer<typeof advancedSearchActionResultSchema>;
export type AdvancedSearchStatusActionResult = z.infer<typeof advancedSearchStatusActionResultSchema>;
export type AdvancedSearchRebuildActionResult = z.infer<typeof advancedSearchRebuildActionResultSchema>;
export type AdvancedSearchCursorPayload = z.infer<typeof advancedSearchCursorPayloadSchema>;
export type AdvancedSearchErrorCode = z.infer<typeof advancedSearchErrorCodeSchema>;
export type SavedSearch = z.infer<typeof savedSearchSchema>;
export type CreateSavedSearchRequest = z.infer<typeof createSavedSearchRequestSchema>;
export type UpdateSavedSearchRequest = z.infer<typeof updateSavedSearchRequestSchema>;
export type DeleteSavedSearchRequest = z.infer<typeof deleteSavedSearchRequestSchema>;
export type SavedSearchListResponse = z.infer<typeof savedSearchListResponseSchema>;
export type SavedSearchResponse = z.infer<typeof savedSearchResponseSchema>;
export type DeleteSavedSearchResponse = z.infer<typeof deleteSavedSearchResponseSchema>;
export type SavedSearchExecutionQuery = z.infer<typeof savedSearchExecutionQuerySchema>;
export type SavedSearchExecutionResponse = z.infer<typeof savedSearchExecutionResponseSchema>;
export type SavedSearchActionResult = z.infer<typeof savedSearchActionResultSchema>;
export type RuleDecision = z.infer<typeof ruleDecisionSchema>;
export type Rule = z.infer<typeof ruleSchema>;
export type RuleSetState = z.infer<typeof ruleSetStateSchema>;
export type CreateRuleRequest = z.infer<typeof createRuleRequestSchema>;
export type UpdateRuleRequest = z.infer<typeof updateRuleRequestSchema>;
export type DeleteRuleRequest = z.infer<typeof deleteRuleRequestSchema>;
export type RuleReorderRequest = z.infer<typeof ruleReorderRequestSchema>;
export type RuleListResponse = z.infer<typeof ruleListResponseSchema>;
export type RuleResponse = z.infer<typeof ruleResponseSchema>;
export type DeleteRuleResponse = z.infer<typeof deleteRuleResponseSchema>;
export type RuleReorderResponse = z.infer<typeof ruleReorderResponseSchema>;
export type RuleActionResult = z.infer<typeof ruleActionResultSchema>;
export type RuleEvaluationTarget = z.infer<typeof ruleEvaluationTargetSchema>;
export type RuleEvaluationTextTrace = z.infer<typeof ruleEvaluationTextTraceSchema>;
export type EvaluatedRule = z.infer<typeof evaluatedRuleSchema>;
export type MatchedRuleSnapshot = z.infer<typeof matchedRuleSnapshotSchema>;
export type RuleEvaluationItem = z.infer<typeof ruleEvaluationItemSchema>;
export type RuleEvaluationPreviewRequest = z.infer<typeof ruleEvaluationPreviewRequestSchema>;
export type RuleEvaluationPreviewCursorPayload = z.infer<typeof ruleEvaluationPreviewCursorPayloadSchema>;
export type RuleEvaluationPreviewResponse = z.infer<typeof ruleEvaluationPreviewResponseSchema>;
export type RuleEvaluationRunTrigger = z.infer<typeof ruleEvaluationRunTriggerSchema>;
export type RuleEvaluationRun = z.infer<typeof ruleEvaluationRunSchema>;
export type RuleEvaluationApplyRequest = z.infer<typeof ruleEvaluationApplyRequestSchema>;
export type RuleEvaluationRunResponse = z.infer<typeof ruleEvaluationRunResponseSchema>;
export type RuleEvaluationHistoryQuery = z.infer<typeof ruleEvaluationHistoryQuerySchema>;
export type RuleEvaluationHistoryResponse = z.infer<typeof ruleEvaluationHistoryResponseSchema>;
export type RuleEvaluationRunDetailResponse = z.infer<typeof ruleEvaluationRunDetailResponseSchema>;
export type RuleDecisionRecord = z.infer<typeof ruleDecisionSchemaRecord>;
export type RuleDecisionStatus = z.infer<typeof ruleDecisionStatusSchema>;
export type RuleDecisionStatusResponse = z.infer<typeof ruleDecisionStatusResponseSchema>;
export type RuleEvaluationActionResult = z.infer<typeof ruleEvaluationActionResultSchema>;
export type ReadingCounts = z.infer<typeof readingCountsSchema>;
export type ReadingCountsResponse = z.infer<typeof readingCountsResponseSchema>;
export type ReadingCountsActionResult = z.infer<typeof readingCountsActionResultSchema>;
export type ReadingEntryCommand = z.infer<typeof readingEntryCommandSchema>;
export type ReadingEntryCommandRequest = z.infer<typeof readingEntryCommandRequestSchema>;
export type ReadingEntryCommandResponse = z.infer<typeof readingEntryCommandResponseSchema>;
export type ReadingEntryCommandActionResult = z.infer<typeof readingEntryCommandActionResultSchema>;
export type ReadingBatchCommandRequest = z.infer<typeof readingBatchCommandRequestSchema>;
export type ReadingBatchCommandResponse = z.infer<typeof readingBatchCommandResponseSchema>;
export type ReadingBatchCommandActionResult = z.infer<typeof readingBatchCommandActionResultSchema>;
export type ReadingScopeUnreadCountResponse = z.infer<typeof readingScopeUnreadCountResponseSchema>;
export type ReadingScopeUnreadCountActionResult = z.infer<typeof readingScopeUnreadCountActionResultSchema>;
export type ReadingScopeCommandRequest = z.infer<typeof readingScopeCommandRequestSchema>;
export type ReadingScopeCommandPreviewResponse = z.infer<typeof readingScopeCommandPreviewResponseSchema>;
export type ReadingScopeCommandPreviewActionResult = z.infer<typeof readingScopeCommandPreviewActionResultSchema>;
export type ReadingScopeCommandResponse = z.infer<typeof readingScopeCommandResponseSchema>;
export type ReadingScopeCommandActionResult = z.infer<typeof readingScopeCommandActionResultSchema>;
export type BusinessEventReadyFrame = z.infer<typeof businessEventReadyFrameSchema>;
export type ReadingEntriesChangedBusinessEvent = z.infer<typeof readingEntriesChangedBusinessEventSchema>;
export type ReadingScopeChangedBusinessEvent = z.infer<typeof readingScopeChangedBusinessEventSchema>;
export type BusinessEvent = z.infer<typeof businessEventSchema>;
export type BusinessEventStreamFrame = z.infer<typeof businessEventStreamFrameSchema>;
export type AgentEffectiveContent = z.infer<typeof agentEffectiveContentSchema>;
export type AgentCreateFeedInput = z.infer<typeof agentCreateFeedInputSchema>;
export type AgentCreateFeedResult = z.infer<typeof agentCreateFeedResultSchema>;
export type AgentDeleteFeedInput = z.infer<typeof agentDeleteFeedInputSchema>;
export type AgentDeleteFeedResult = z.infer<typeof agentDeleteFeedResultSchema>;
export type AgentListUnreadEntriesSuccess = z.infer<typeof agentListUnreadEntriesSuccessSchema>;
export type AgentListUnreadEntriesResult = z.infer<typeof agentListUnreadEntriesResultSchema>;
export type AgentMarkEntryReadResult = z.infer<typeof agentMarkEntryReadResultSchema>;
export type AgentMarkEntryUnreadResult = z.infer<typeof agentMarkEntryUnreadResultSchema>;
