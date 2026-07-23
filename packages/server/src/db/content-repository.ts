import { Database } from 'bun:sqlite';

import {
  contentErrorSchema,
  entryContentDetailSchema,
  entryContentSnapshotSchema,
  type ContentError,
  type EntryContentDetail,
  type EntryContentSnapshot,
  type EntryContentExtractionStatus,
} from '@agent-collab/contracts';

import { ContentOperationError } from '../content/errors';
import { markAdvancedSearchDocumentsDirty } from '../advanced-search/generation-state';
import { assertEntryRevisionIntegrity } from '../revision/materializer';

type ExtractionTargetRow = {
  entry_id: string;
  base_revision_id: string;
  source_url: string | null;
  content_html: string | null;
  content_text: string | null;
  summary: string | null;
};

type SnapshotRow = {
  id: string;
  entry_id: string;
  base_revision_id: string;
  extractor_version: string;
  source_url: string;
  final_url: string;
  title: string | null;
  byline: string | null;
  excerpt: string | null;
  content_html: string;
  content_text: string;
  content_hash: string;
  extracted_at_ms: number;
};

type StateRow = {
  base_revision_id: string;
  entry_id: string;
  status: string;
  last_extractor_version: string;
  last_attempted_at_ms: number;
  last_http_status: number | null;
  last_error_code: string | null;
  last_error_message: string | null;
  latest_snapshot_id: string | null;
};

export type EntryContentExtractionTarget = {
  entryId: string;
  baseRevisionId: string;
  sourceUrl: string | null;
  feedContentHtml: string | null;
  feedContentText: string | null;
  feedSummary: string | null;
};

export type RecordContentSuccessInput = {
  entryId: string;
  baseRevisionId: string;
  extractorVersion: string;
  snapshotId: string;
  sourceUrl: string;
  finalUrl: string;
  title: string | null;
  byline: string | null;
  excerpt: string | null;
  contentHtml: string;
  contentText: string;
  contentHash: string;
  attemptedAtMs: number;
  httpStatus: number;
};

export type RecordContentFailureInput = {
  entryId: string;
  baseRevisionId: string;
  extractorVersion: string;
  attemptedAtMs: number;
  httpStatus: number | null;
  error: ContentError;
};

export type ContentRepository = {
  getExtractionTarget: (entryId: string) => EntryContentExtractionTarget | null;
  getDetail: (entryId: string, currentExtractorVersion: string) => EntryContentDetail | null;
  recordSuccess: (input: RecordContentSuccessInput) => {
    status: EntryContentExtractionStatus;
    detail: EntryContentDetail;
  };
  recordFailure: (input: RecordContentFailureInput) => void;
};

export type EffectiveContentChangedConsumer = (context: {
  connection: Database;
  entryId: string;
  baseRevisionId: string;
  changedAtMs: number;
}) => void;

export type ContentRepositoryOptions = {
  effectiveContentChangedConsumers?: readonly EffectiveContentChangedConsumer[];
};

export function createContentRepository(
  connection: Database,
  options: ContentRepositoryOptions = {},
): ContentRepository {
  const successTransaction = connection.transaction(
    (input: RecordContentSuccessInput): { status: EntryContentExtractionStatus; detail: EntryContentDetail } => {
      const target = requireCurrentTarget(connection, input.entryId, input.baseRevisionId);
      const previousEffectiveSnapshotId =
        connection
          .query<{ latest_snapshot_id: string | null }, string>(
            'SELECT latest_snapshot_id FROM entry_content_extraction_states WHERE base_revision_id = ?',
          )
          .get(input.baseRevisionId)?.latest_snapshot_id ?? null;
      const existing = selectSnapshotByIdentity(
        connection,
        input.baseRevisionId,
        input.extractorVersion,
        input.contentHash,
      );
      const status: EntryContentExtractionStatus = existing === null ? 'created' : 'unchanged';
      const snapshotId = existing?.id ?? input.snapshotId;
      if (existing === null) {
        connection
          .query<unknown, Record<string, string | number | null>>(
            `INSERT INTO entry_content_snapshots (
              id, entry_id, base_revision_id, extractor_version,
              source_url, final_url, title, byline, excerpt,
              content_html, content_text, content_hash, extracted_at_ms
            ) VALUES (
              $id, $entryId, $baseRevisionId, $extractorVersion,
              $sourceUrl, $finalUrl, $title, $byline, $excerpt,
              $contentHtml, $contentText, $contentHash, $extractedAtMs
            )`,
          )
          .run({
            $id: input.snapshotId,
            $entryId: input.entryId,
            $baseRevisionId: input.baseRevisionId,
            $extractorVersion: input.extractorVersion,
            $sourceUrl: input.sourceUrl,
            $finalUrl: input.finalUrl,
            $title: input.title,
            $byline: input.byline,
            $excerpt: input.excerpt,
            $contentHtml: input.contentHtml,
            $contentText: input.contentText,
            $contentHash: input.contentHash,
            $extractedAtMs: input.attemptedAtMs,
          });
      } else if (existing.entry_id !== input.entryId) {
        throw new Error(`Content snapshot ownership mismatch for base revision: ${input.baseRevisionId}`);
      }

      connection
        .query<unknown, Record<string, string | number | null>>(
          `INSERT INTO entry_content_extraction_states (
            base_revision_id, entry_id, status, last_extractor_version,
            last_attempted_at_ms, last_http_status,
            last_error_code, last_error_message, latest_snapshot_id
          ) VALUES (
            $baseRevisionId, $entryId, 'succeeded', $extractorVersion,
            $attemptedAtMs, $httpStatus, NULL, NULL, $snapshotId
          )
          ON CONFLICT(base_revision_id) DO UPDATE SET
            entry_id = excluded.entry_id,
            status = excluded.status,
            last_extractor_version = excluded.last_extractor_version,
            last_attempted_at_ms = excluded.last_attempted_at_ms,
            last_http_status = excluded.last_http_status,
            last_error_code = NULL,
            last_error_message = NULL,
            latest_snapshot_id = excluded.latest_snapshot_id`,
        )
        .run({
          $baseRevisionId: input.baseRevisionId,
          $entryId: input.entryId,
          $extractorVersion: input.extractorVersion,
          $attemptedAtMs: input.attemptedAtMs,
          $httpStatus: input.httpStatus,
          $snapshotId: snapshotId,
        });

      if (previousEffectiveSnapshotId !== snapshotId) {
        markAdvancedSearchDocumentsDirty(connection, [input.entryId], 'effective-content-changed', input.attemptedAtMs);
        for (const consumer of options.effectiveContentChangedConsumers ?? []) {
          const outcome: unknown = consumer({
            connection,
            entryId: input.entryId,
            baseRevisionId: input.baseRevisionId,
            changedAtMs: input.attemptedAtMs,
          });
          if (isPromiseLike(outcome)) {
            throw new Error('Effective content changed consumers must complete synchronously');
          }
        }
      }
      const detail = getDetail(connection, target, input.extractorVersion);
      return { status, detail };
    },
  );

  const failureTransaction = connection.transaction((input: RecordContentFailureInput): void => {
    requireCurrentTarget(connection, input.entryId, input.baseRevisionId);
    const error = contentErrorSchema.parse(input.error);
    connection
      .query<unknown, Record<string, string | number | null>>(
        `INSERT INTO entry_content_extraction_states (
          base_revision_id, entry_id, status, last_extractor_version,
          last_attempted_at_ms, last_http_status,
          last_error_code, last_error_message, latest_snapshot_id
        ) VALUES (
          $baseRevisionId, $entryId, 'failed', $extractorVersion,
          $attemptedAtMs, $httpStatus, $errorCode, $errorMessage, NULL
        )
        ON CONFLICT(base_revision_id) DO UPDATE SET
          entry_id = excluded.entry_id,
          status = excluded.status,
          last_extractor_version = excluded.last_extractor_version,
          last_attempted_at_ms = excluded.last_attempted_at_ms,
          last_http_status = excluded.last_http_status,
          last_error_code = excluded.last_error_code,
          last_error_message = excluded.last_error_message`,
      )
      .run({
        $baseRevisionId: input.baseRevisionId,
        $entryId: input.entryId,
        $extractorVersion: input.extractorVersion,
        $attemptedAtMs: input.attemptedAtMs,
        $httpStatus: input.httpStatus,
        $errorCode: error.code,
        $errorMessage: error.message,
      });
  });

  return {
    getExtractionTarget: (entryId) => selectExtractionTarget(connection, entryId),
    getDetail: (entryId, currentExtractorVersion) => {
      const target = selectExtractionTarget(connection, entryId);
      return target === null ? null : getDetail(connection, target, currentExtractorVersion);
    },
    recordSuccess: (input) => successTransaction(input),
    recordFailure: (input) => failureTransaction(input),
  };
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    'then' in value &&
    typeof value.then === 'function'
  );
}

function selectExtractionTarget(connection: Database, entryId: string): EntryContentExtractionTarget | null {
  const entryExists = connection.query<{ id: string }, string>('SELECT id FROM entries WHERE id = ?').get(entryId);
  if (entryExists === null) return null;
  assertEntryRevisionIntegrity(connection, entryId);
  const row = connection
    .query<ExtractionTargetRow, string>(
      `SELECT
        entries.id AS entry_id,
        entry_revisions.id AS base_revision_id,
        entry_revisions.url AS source_url,
        entry_revisions.content_html,
        entry_revisions.content_text,
        entry_revisions.summary
      FROM entries
      JOIN entry_revisions
        ON entry_revisions.entry_id = entries.id
       AND entry_revisions.is_current = 1
      WHERE entries.id = ?`,
    )
    .get(entryId);
  if (row === null) {
    throw new Error(`Current revision missing for entry: ${entryId}`);
  }
  return {
    entryId: row.entry_id,
    baseRevisionId: row.base_revision_id,
    sourceUrl: row.source_url,
    feedContentHtml: row.content_html,
    feedContentText: row.content_text,
    feedSummary: row.summary,
  };
}

function requireCurrentTarget(
  connection: Database,
  entryId: string,
  expectedBaseRevisionId: string,
): EntryContentExtractionTarget {
  const target = selectExtractionTarget(connection, entryId);
  if (target === null) {
    throw new ContentOperationError('CONTENT_ENTRY_NOT_FOUND', `Entry not found: ${entryId}`);
  }
  if (target.baseRevisionId !== expectedBaseRevisionId) {
    throw new ContentOperationError(
      'CONTENT_BASE_REVISION_CHANGED',
      `Entry base revision changed during content extraction: ${entryId}`,
    );
  }
  return target;
}

function getDetail(
  connection: Database,
  target: EntryContentExtractionTarget,
  currentExtractorVersion: string,
): EntryContentDetail {
  const revisionSnapshots = selectSnapshotsByRevision(connection, target.baseRevisionId).map(mapSnapshotRow);
  for (const snapshot of revisionSnapshots) {
    if (snapshot.entryId !== target.entryId || snapshot.baseRevisionId !== target.baseRevisionId) {
      throw new Error(`Content snapshot ownership mismatch for entry: ${target.entryId}`);
    }
  }
  const state = connection
    .query<StateRow, string>('SELECT * FROM entry_content_extraction_states WHERE base_revision_id = ?')
    .get(target.baseRevisionId);
  if (state === null && revisionSnapshots.length > 0) {
    throw new Error(`Content snapshots exist without extraction state for revision: ${target.baseRevisionId}`);
  }
  let latestSnapshot: EntryContentSnapshot | null = null;
  if (state?.latest_snapshot_id !== null && state?.latest_snapshot_id !== undefined) {
    latestSnapshot = revisionSnapshots.find((snapshot) => snapshot.id === state.latest_snapshot_id) ?? null;
    if (latestSnapshot === null) {
      throw new Error(`Content extraction state references a missing snapshot: ${state.latest_snapshot_id}`);
    }
  } else if (revisionSnapshots.length > 0) {
    throw new Error(`Content extraction state lost its latest snapshot for revision: ${target.baseRevisionId}`);
  }

  if (state !== null && (state.entry_id !== target.entryId || state.base_revision_id !== target.baseRevisionId)) {
    throw new Error(`Content extraction state ownership mismatch for entry: ${target.entryId}`);
  }
  if (
    latestSnapshot !== null &&
    (latestSnapshot.entryId !== target.entryId || latestSnapshot.baseRevisionId !== target.baseRevisionId)
  ) {
    throw new Error(`Content snapshot ownership mismatch for entry: ${target.entryId}`);
  }

  const extractionState =
    state === null
      ? {
          status: 'not-requested' as const,
          baseRevisionId: target.baseRevisionId,
          currentExtractorVersion,
          latestSnapshot: null,
        }
      : mapStateRow(state, latestSnapshot);

  const effectiveContent =
    latestSnapshot !== null
      ? {
          source: 'web-snapshot' as const,
          contentHtml: latestSnapshot.contentHtml,
          contentText: latestSnapshot.contentText,
          snapshotId: latestSnapshot.id,
        }
      : target.feedContentHtml !== null
        ? {
            source: 'feed-html' as const,
            contentHtml: target.feedContentHtml,
            contentText: target.feedContentText,
            snapshotId: null,
          }
        : target.feedContentText !== null
          ? {
              source: 'feed-text' as const,
              contentHtml: null,
              contentText: target.feedContentText,
              snapshotId: null,
            }
          : target.feedSummary !== null
            ? {
                source: 'feed-summary' as const,
                contentHtml: null,
                contentText: target.feedSummary,
                snapshotId: null,
              }
            : { source: 'none' as const, contentHtml: null, contentText: null, snapshotId: null };

  return entryContentDetailSchema.parse({
    entryId: target.entryId,
    baseRevisionId: target.baseRevisionId,
    currentExtractorVersion,
    sourceUrl: publicContentUrl(target.sourceUrl),
    extractionState,
    effectiveContent,
  });
}

function mapStateRow(state: StateRow, latestSnapshot: EntryContentSnapshot | null) {
  if (state.status === 'succeeded') {
    if (latestSnapshot === null || state.last_error_code !== null || state.last_error_message !== null) {
      throw new Error(`Invalid succeeded content extraction state for revision: ${state.base_revision_id}`);
    }
    return {
      status: 'succeeded' as const,
      baseRevisionId: state.base_revision_id,
      lastExtractorVersion: state.last_extractor_version,
      lastAttemptedAtMs: state.last_attempted_at_ms,
      lastHttpStatus: state.last_http_status,
      latestSnapshot,
    };
  }
  if (state.status === 'failed') {
    if (state.last_error_code === null || state.last_error_message === null) {
      throw new Error(`Invalid failed content extraction state for revision: ${state.base_revision_id}`);
    }
    return {
      status: 'failed' as const,
      baseRevisionId: state.base_revision_id,
      lastExtractorVersion: state.last_extractor_version,
      lastAttemptedAtMs: state.last_attempted_at_ms,
      lastHttpStatus: state.last_http_status,
      lastError: contentErrorSchema.parse({
        code: state.last_error_code,
        message: state.last_error_message,
      }),
      latestSnapshot,
    };
  }
  throw new Error(`Invalid content extraction status: ${state.status}`);
}

function selectSnapshotByIdentity(
  connection: Database,
  baseRevisionId: string,
  extractorVersion: string,
  contentHash: string,
): SnapshotRow | null {
  return connection
    .query<SnapshotRow, [string, string, string]>(
      `SELECT * FROM entry_content_snapshots
       WHERE base_revision_id = ? AND extractor_version = ? AND content_hash = ?`,
    )
    .get(baseRevisionId, extractorVersion, contentHash);
}

function selectSnapshotsByRevision(connection: Database, baseRevisionId: string): SnapshotRow[] {
  return connection
    .query<SnapshotRow, string>(
      `SELECT * FROM entry_content_snapshots
       WHERE base_revision_id = ?
       ORDER BY extracted_at_ms DESC, id DESC`,
    )
    .all(baseRevisionId);
}

function mapSnapshotRow(row: SnapshotRow): EntryContentSnapshot {
  return entryContentSnapshotSchema.parse({
    id: row.id,
    entryId: row.entry_id,
    baseRevisionId: row.base_revision_id,
    extractorVersion: row.extractor_version,
    sourceUrl: row.source_url,
    finalUrl: row.final_url,
    title: row.title,
    byline: row.byline,
    excerpt: row.excerpt,
    contentHtml: row.content_html,
    contentText: row.content_text,
    contentHash: row.content_hash,
    extractedAtMs: row.extracted_at_ms,
  });
}

function publicContentUrl(value: string | null): string | null {
  if (value === null || !URL.canParse(value)) return null;
  const url = new URL(value);
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username.length > 0 || url.password.length > 0) {
    return null;
  }
  return url.toString();
}
