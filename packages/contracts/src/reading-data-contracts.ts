import { z } from 'zod';

const timestampMsSchema = z.number().int().nonnegative();
const portableHttpUrlSchema = z.url().refine((value) => {
  const url = new URL(value);
  return (url.protocol === 'http:' || url.protocol === 'https:') && url.username === '' && url.password === '';
}, 'Expected an HTTP(S) URL without embedded credentials');
const folderPathSegmentSchema = z
  .string()
  .min(1)
  .refine((value) => value === value.trim(), 'Folder path segments must not contain surrounding whitespace');

export const readingDataEntryIdentitySchema = z
  .object({
    feedUrl: portableHttpUrlSchema,
    sourceKey: z.string().min(1),
  })
  .strict();

export const readingDataEntryStateSchema = z
  .object({
    isRead: z.boolean(),
    readAtMs: timestampMsSchema.nullable(),
    isStarred: z.boolean(),
    starredAtMs: timestampMsSchema.nullable(),
    isSavedForLater: z.boolean(),
    savedForLaterAtMs: timestampMsSchema.nullable(),
    isArchived: z.boolean(),
    archivedAtMs: timestampMsSchema.nullable(),
  })
  .strict()
  .superRefine((state, context) => {
    for (const [booleanKey, timestampKey] of [
      ['isRead', 'readAtMs'],
      ['isStarred', 'starredAtMs'],
      ['isSavedForLater', 'savedForLaterAtMs'],
      ['isArchived', 'archivedAtMs'],
    ] as const) {
      if (state[booleanKey] !== (state[timestampKey] !== null)) {
        context.addIssue({
          code: 'custom',
          message: `${booleanKey} must agree with ${timestampKey}`,
          path: [booleanKey],
        });
      }
    }
    if (state.isArchived && (!state.isRead || state.isSavedForLater)) {
      context.addIssue({
        code: 'custom',
        message: 'Archived entries must be read and must not be saved for later',
        path: ['isArchived'],
      });
    }
  });

export const readingDataEntrySchema = z
  .object({
    identity: readingDataEntryIdentitySchema,
    state: readingDataEntryStateSchema,
    articleProgress: z.number().finite().min(0).max(1).nullable(),
  })
  .strict();

const globalReadingDataScopeSchema = z
  .object({ kind: z.enum(['inbox', 'unread', 'favorite', 'later', 'archive']) })
  .strict();
const feedReadingDataScopeSchema = z.object({ kind: z.literal('feed'), feedUrl: portableHttpUrlSchema }).strict();
const folderReadingDataScopeSchema = z
  .object({ kind: z.literal('folder'), folderPath: z.array(folderPathSegmentSchema).min(1) })
  .strict();

export const readingDataScopeSchema = z.discriminatedUnion('kind', [
  globalReadingDataScopeSchema,
  feedReadingDataScopeSchema,
  folderReadingDataScopeSchema,
]);

export const readingDataScopePositionSchema = z
  .object({
    scope: readingDataScopeSchema,
    anchorIdentity: readingDataEntryIdentitySchema.nullable(),
  })
  .strict();

export const readingDataDocumentSchema = z
  .object({
    format: z.literal('agent-collab-reading-data'),
    version: z.literal(1),
    exportedAtMs: timestampMsSchema,
    entries: z.array(readingDataEntrySchema),
    scopePositions: z.array(readingDataScopePositionSchema),
  })
  .strict()
  .superRefine((document, context) => {
    addDuplicateIssues(
      document.entries.map((entry) => canonicalizeReadingDataEntryIdentity(entry.identity)),
      'duplicate entry identity',
      'entries',
      context,
    );
    addDuplicateIssues(
      document.scopePositions.map((position) => canonicalizeReadingDataScope(position.scope)),
      'duplicate scope',
      'scopePositions',
      context,
    );
  });

export type ReadingDataEntryIdentity = z.infer<typeof readingDataEntryIdentitySchema>;
export type ReadingDataEntryState = z.infer<typeof readingDataEntryStateSchema>;
export type ReadingDataEntry = z.infer<typeof readingDataEntrySchema>;
export type ReadingDataScope = z.infer<typeof readingDataScopeSchema>;
export type ReadingDataScopePosition = z.infer<typeof readingDataScopePositionSchema>;
export type ReadingDataDocument = z.infer<typeof readingDataDocumentSchema>;

export function canonicalizeReadingDataEntryIdentity(identity: ReadingDataEntryIdentity): string {
  const parsed = readingDataEntryIdentitySchema.parse(identity);
  return JSON.stringify([parsed.feedUrl, parsed.sourceKey]);
}

export function canonicalizeReadingDataScope(scope: ReadingDataScope): string {
  const parsed = readingDataScopeSchema.parse(scope);
  if (parsed.kind === 'feed') return JSON.stringify([parsed.kind, parsed.feedUrl]);
  if (parsed.kind === 'folder') return JSON.stringify([parsed.kind, parsed.folderPath]);
  return JSON.stringify([parsed.kind]);
}

export function parseReadingDataDocument(source: string): ReadingDataDocument {
  let candidate: unknown;
  try {
    candidate = JSON.parse(source);
  } catch (error) {
    throw new Error('Reading data document must be valid JSON', { cause: error });
  }
  return readingDataDocumentSchema.parse(candidate);
}

export function serializeReadingDataDocument(document: ReadingDataDocument): string {
  const parsed = readingDataDocumentSchema.parse(document);
  const entries = [...parsed.entries]
    .sort((left, right) =>
      compareCanonicalKeys(
        canonicalizeReadingDataEntryIdentity(left.identity),
        canonicalizeReadingDataEntryIdentity(right.identity),
      ),
    )
    .map((entry) => ({
      identity: { feedUrl: entry.identity.feedUrl, sourceKey: entry.identity.sourceKey },
      state: {
        isRead: entry.state.isRead,
        readAtMs: entry.state.readAtMs,
        isStarred: entry.state.isStarred,
        starredAtMs: entry.state.starredAtMs,
        isSavedForLater: entry.state.isSavedForLater,
        savedForLaterAtMs: entry.state.savedForLaterAtMs,
        isArchived: entry.state.isArchived,
        archivedAtMs: entry.state.archivedAtMs,
      },
      articleProgress: entry.articleProgress,
    }));
  const scopePositions = [...parsed.scopePositions]
    .sort((left, right) =>
      compareCanonicalKeys(canonicalizeReadingDataScope(left.scope), canonicalizeReadingDataScope(right.scope)),
    )
    .map((position) => ({
      scope: orderedScope(position.scope),
      anchorIdentity:
        position.anchorIdentity === null
          ? null
          : { feedUrl: position.anchorIdentity.feedUrl, sourceKey: position.anchorIdentity.sourceKey },
    }));

  return `${JSON.stringify(
    {
      format: 'agent-collab-reading-data',
      version: 1,
      exportedAtMs: parsed.exportedAtMs,
      entries,
      scopePositions,
    },
    null,
    2,
  )}\n`;
}

export const readingDataDocumentRequestSchema = z.object({ document: z.string().min(1) }).strict();

export const readingDataEntryPreviewItemSchema = z
  .object({
    identity: readingDataEntryIdentitySchema,
    status: z.enum(['changed', 'unchanged', 'unmatched']),
  })
  .strict();
export const readingDataScopePreviewItemSchema = z
  .object({
    scope: readingDataScopeSchema,
    anchorIdentity: readingDataEntryIdentitySchema.nullable(),
    status: z.enum(['changed', 'unchanged', 'unmatched-scope', 'unmatched-anchor']),
  })
  .strict();
export const readingDataPreviewSummarySchema = z
  .object({
    matchedCount: z.number().int().nonnegative(),
    changedCount: z.number().int().nonnegative(),
    unchangedCount: z.number().int().nonnegative(),
    unmatchedCount: z.number().int().nonnegative(),
  })
  .strict();
export const readingDataPreviewSchema = z
  .object({
    summary: readingDataPreviewSummarySchema,
    entries: z.array(readingDataEntryPreviewItemSchema),
    scopePositions: z.array(readingDataScopePreviewItemSchema),
  })
  .strict()
  .superRefine((preview, context) => {
    const statuses = [
      ...preview.entries.map((item) => item.status),
      ...preview.scopePositions.map((item) => item.status),
    ];
    const changedCount = statuses.filter((status) => status === 'changed').length;
    const unchangedCount = statuses.filter((status) => status === 'unchanged').length;
    const unmatchedCount = statuses.filter((status) => status.startsWith('unmatched')).length;
    if (preview.summary.changedCount !== changedCount) addSummaryIssue(context, 'changedCount');
    if (preview.summary.unchangedCount !== unchangedCount) addSummaryIssue(context, 'unchangedCount');
    if (preview.summary.unmatchedCount !== unmatchedCount) addSummaryIssue(context, 'unmatchedCount');
    if (preview.summary.matchedCount !== changedCount + unchangedCount) addSummaryIssue(context, 'matchedCount');
  });

const apiErrorSchema = z
  .object({
    success: z.literal(false),
    error: z.object({ code: z.string().min(1), message: z.string().min(1), requestId: z.string().min(1) }).strict(),
  })
  .strict();
export const readingDataPreviewResponseSchema = z
  .object({ success: z.literal(true), data: readingDataPreviewSchema })
  .strict();
export const readingDataRestoreResponseSchema = z
  .object({ success: z.literal(true), data: readingDataPreviewSchema })
  .strict();
export const readingDataExportSchema = z
  .object({ document: z.string().min(1), suggestedFileName: z.string().min(1) })
  .strict();
export const readingDataExportResponseSchema = z
  .object({ success: z.literal(true), data: readingDataExportSchema })
  .strict();
export const readingDataPreviewActionResultSchema = z.union([readingDataPreviewResponseSchema, apiErrorSchema]);
export const readingDataRestoreActionResultSchema = z.union([readingDataRestoreResponseSchema, apiErrorSchema]);
export const readingDataExportActionResultSchema = z.union([readingDataExportResponseSchema, apiErrorSchema]);

export const readingDataImportSessionSchema = z
  .object({ sessionId: z.string().min(1), fileName: z.string().min(1), preview: readingDataPreviewSchema })
  .strict();
export const readingDataSelectImportResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('canceled') }).strict(),
  z.object({ status: z.literal('selected'), session: readingDataImportSessionSchema }).strict(),
]);
export const readingDataCancelImportResultSchema = z.object({ status: z.literal('canceled') }).strict();
export const readingDataExportFileResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('canceled') }).strict(),
  z.object({ status: z.literal('saved'), fileName: z.string().min(1) }).strict(),
]);

export type ReadingDataPreview = z.infer<typeof readingDataPreviewSchema>;
export type ReadingDataExport = z.infer<typeof readingDataExportSchema>;
export type ReadingDataImportSession = z.infer<typeof readingDataImportSessionSchema>;
export type ReadingDataSelectImportResult = z.infer<typeof readingDataSelectImportResultSchema>;
export type ReadingDataCancelImportResult = z.infer<typeof readingDataCancelImportResultSchema>;
export type ReadingDataExportFileResult = z.infer<typeof readingDataExportFileResultSchema>;

function orderedScope(scope: ReadingDataScope): ReadingDataScope {
  if (scope.kind === 'feed') return { kind: 'feed', feedUrl: scope.feedUrl };
  if (scope.kind === 'folder') return { kind: 'folder', folderPath: [...scope.folderPath] };
  return { kind: scope.kind };
}

function compareCanonicalKeys(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function addDuplicateIssues(
  keys: readonly string[],
  message: string,
  collection: 'entries' | 'scopePositions',
  context: z.RefinementCtx,
): void {
  const seen = new Set<string>();
  for (const [index, key] of keys.entries()) {
    if (seen.has(key)) context.addIssue({ code: 'custom', message, path: [collection, index] });
    seen.add(key);
  }
}

function addSummaryIssue(context: z.RefinementCtx, field: keyof z.infer<typeof readingDataPreviewSummarySchema>): void {
  context.addIssue({ code: 'custom', message: `${field} does not match preview items`, path: ['summary', field] });
}
