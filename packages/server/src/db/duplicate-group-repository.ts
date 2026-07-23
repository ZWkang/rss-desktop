import { createHash } from 'node:crypto';

import { Database } from 'bun:sqlite';
import {
  duplicateGroupCursorPayloadSchema,
  duplicateGroupPageSchema,
  duplicateGroupReasonSchema,
  duplicateGroupSourceSchema,
  readingEntrySchema,
  type DuplicateGroup,
  type DuplicateGroupFailure,
  type DuplicateGroupListQuery,
  type DuplicateGroupMember,
  type DuplicateGroupPage,
  type DuplicateGroupReason,
  type DuplicateGroupSource,
} from '@agent-collab/contracts';

import { assertEntryRevisionIntegrity } from '../revision/materializer';
import {
  CLUSTERING_VERSION,
  DOCUMENT_NORMALIZATION_VERSION,
  DUPLICATE_ALGORITHM_VERSION,
  FEATURE_VERSION,
  NEAR_CONTAINMENT_THRESHOLD,
  NEAR_JACCARD_THRESHOLD,
  NEAR_LENGTH_RATIO_THRESHOLD,
  TITLE_SUPPORT_THRESHOLD,
  buildDuplicateClusters,
  buildDuplicateFeature,
  normalizeDuplicateSimilarityText,
  normalizeDuplicateVectorCandidatePairs,
  scoreDuplicateCandidatePairs,
  selectDuplicateDocument,
  type DuplicateCandidateSource,
  type DuplicateCluster,
  type DuplicateContentSource,
  type DuplicateFeature,
  type DuplicatePairScore,
} from '../duplicate/feature';

export type DuplicateFeatureRecord = {
  feature: DuplicateFeature;
  contentSnapshotId: string | null;
  sourceHash: string;
};

export type DuplicateGenerationStatus =
  | {
      availability: 'unavailable';
      dirty: boolean;
      recentFailure: DuplicateGroupFailure | null;
    }
  | {
      availability: 'available';
      generationId: string;
      algorithmVersion: string;
      freshness: 'fresh' | 'stale';
      recentFailure: DuplicateGroupFailure | null;
      groupCount: number;
      completedAtMs: number;
    };

export type DuplicateGenerationBuild = {
  generationId: string;
  buildNumber: number;
  candidateSources: readonly DuplicateCandidateSource[];
};

export type DuplicateGroupRepositoryErrorCode =
  | 'DUPLICATE_GROUPS_UNAVAILABLE'
  | 'DUPLICATE_GROUP_GENERATION_CHANGED'
  | 'DUPLICATE_GROUP_INVALID_CURSOR'
  | 'DUPLICATE_GROUP_INTEGRITY_FAILED';

export class DuplicateGroupRepositoryError extends Error {
  constructor(
    readonly code: DuplicateGroupRepositoryErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'DuplicateGroupRepositoryError';
  }
}

export type DuplicateGroupRepository = {
  readCurrentFeatureRecords: () => DuplicateFeatureRecord[];
  beginGeneration: (
    candidateSources: readonly DuplicateCandidateSource[],
    startedAtMs: number,
  ) => DuplicateGenerationBuild;
  completeGeneration: (input: {
    generation: DuplicateGenerationBuild;
    records: readonly DuplicateFeatureRecord[];
    clusters: readonly DuplicateCluster[];
    edges: readonly DuplicatePairScore[];
    vectorCandidatePairs: readonly (readonly [string, string])[];
    completedAtMs: number;
  }) => void;
  failGeneration: (generationId: string, failure: DuplicateGroupFailure) => void;
  getStatus: () => DuplicateGenerationStatus;
  listGroups: (query: DuplicateGroupListQuery) => DuplicateGroupPage;
  markDirty: (atMs: number) => void;
  assertActiveIntegrity: () => void;
};

export type CreateDuplicateGroupRepositoryOptions = {
  candidateSources?: readonly DuplicateCandidateSource[];
};

type CurrentSourceRow = {
  entry_id: string;
  revision_id: string;
  title: string;
  author: string | null;
  content_html: string | null;
  content_text: string | null;
  published_at_ms: number | null;
  created_at_ms: number;
  latest_snapshot_id: string | null;
  snapshot_id: string | null;
  snapshot_text: string | null;
};

type StoredFeatureRow = {
  entry_revision_id: string;
  entry_id: string;
  normalization_version: string;
  feature_version: string;
  content_source: DuplicateContentSource;
  content_snapshot_id: string | null;
  normalized_length: number;
  exact_digest: string | null;
  shingles_json: string;
  signature_json: string;
  source_hash: string;
  title: string;
  author: string | null;
  content_html: string | null;
  content_text: string | null;
  published_at_ms: number | null;
  created_at_ms: number;
  snapshot_text: string | null;
};

type StateRow = {
  active_generation_id: string | null;
  last_failure_generation_id: string | null;
  dirty: number;
  dirty_at_ms: number | null;
  next_generation_number: number;
};

type GenerationRow = {
  id: string;
  build_number: number;
  normalization_version: string;
  feature_version: string;
  clustering_version: string;
  algorithm_version: string;
  candidate_sources_json: string;
  input_manifest_json: string | null;
  status: 'staging' | 'succeeded' | 'failed';
  started_at_ms: number;
  completed_at_ms: number | null;
  group_count: number | null;
  is_active: number;
  failure_code: string | null;
  failure_message: string | null;
};

type GroupRow = {
  generation_id: string;
  group_id: string;
  kind: 'exact' | 'near';
  representative_revision_id: string;
  score: number;
  representative_time_ms: number;
};

type MemberRow = {
  generation_id: string;
  group_id: string;
  entry_revision_id: string;
  entry_id: string;
  score: number;
  reasons_json: string;
  feed_id: string;
  source_key: string;
  entry_created_at_ms: number;
  revision_url: string | null;
  revision_title: string;
  revision_author: string | null;
  revision_summary: string | null;
  revision_content_html: string | null;
  revision_content_text: string | null;
  revision_published_at_ms: number | null;
  revision_updated_at_ms: number | null;
  state_entry_id: string | null;
  read_at_ms: number | null;
  starred_at_ms: number | null;
  saved_for_later_at_ms: number | null;
  archived_at_ms: number | null;
  feed_title: string;
  feed_url: string;
};

type GenerationInputFeatureIdentity = ReturnType<typeof featureRecordIdentity>;

type GenerationInputManifest = {
  version: 1;
  features: readonly GenerationInputFeatureIdentity[];
  vectorCandidatePairs: readonly (readonly [string, string])[];
};

export function createDuplicateGroupRepository(
  connection: Database,
  options: CreateDuplicateGroupRepositoryOptions = {},
): DuplicateGroupRepository {
  const expectedCandidateSources = normalizeCandidateSources(options.candidateSources ?? ['deterministic']);
  const beginGenerationTransaction = connection.transaction(
    (candidateSources: readonly DuplicateCandidateSource[], startedAtMs: number): DuplicateGenerationBuild => {
      const state = requireState(connection);
      const buildNumber = state.next_generation_number;
      const generationId = createHash('sha256')
        .update(`${DUPLICATE_ALGORITHM_VERSION}\u0000${candidateSources.join('+')}\u0000${buildNumber}`, 'utf8')
        .digest('hex');
      connection
        .query(
          `INSERT INTO duplicate_group_generations (
             id, build_number, normalization_version, feature_version, clustering_version,
             algorithm_version, candidate_sources_json, input_manifest_json,
             status, started_at_ms, completed_at_ms, group_count, is_active,
             failure_code, failure_message
           ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 'staging', ?, NULL, NULL, 0, NULL, NULL)`,
        )
        .run(
          generationId,
          buildNumber,
          DOCUMENT_NORMALIZATION_VERSION,
          FEATURE_VERSION,
          CLUSTERING_VERSION,
          DUPLICATE_ALGORITHM_VERSION,
          JSON.stringify(candidateSources),
          startedAtMs,
        );
      const changed = connection
        .query(
          `UPDATE duplicate_group_state
           SET next_generation_number = next_generation_number + 1
           WHERE singleton_id = 1 AND next_generation_number = ?`,
        )
        .run(buildNumber);
      if (changed.changes !== 1) throw new Error('Duplicate generation counter changed concurrently');
      return { generationId, buildNumber, candidateSources };
    },
  );

  const completeGenerationTransaction = connection.transaction(
    (input: {
      generation: DuplicateGenerationBuild;
      records: readonly DuplicateFeatureRecord[];
      clusters: readonly DuplicateCluster[];
      edges: readonly DuplicatePairScore[];
      vectorCandidatePairs: readonly (readonly [string, string])[];
      completedAtMs: number;
    }): void => {
      const generation = requireGeneration(connection, input.generation.generationId);
      if (generation.status !== 'staging') {
        throw new Error(`Duplicate generation is not staging: ${generation.id}`);
      }
      assertBuildRecordsStillCurrent(connection, input.records);
      if (!sameCandidateSources(readGenerationCandidateSources(generation), input.generation.candidateSources)) {
        throw new Error(`Duplicate generation candidate source identity changed: ${generation.id}`);
      }
      const inputManifestJson = createGenerationInputManifest(input.records, input.vectorCandidatePairs);
      for (const record of input.records) persistFeatureRecord(connection, record);
      persistClusters(connection, input.generation.generationId, input.records, input.clusters, input.edges);
      connection.query('UPDATE duplicate_group_generations SET is_active = 0 WHERE is_active = 1').run();
      const completed = connection
        .query(
          `UPDATE duplicate_group_generations
           SET status = 'succeeded',
               completed_at_ms = ?,
               group_count = ?,
               input_manifest_json = ?,
               is_active = 1
           WHERE id = ? AND status = 'staging'`,
        )
        .run(input.completedAtMs, input.clusters.length, inputManifestJson, input.generation.generationId);
      if (completed.changes !== 1)
        throw new Error(`Duplicate generation completion coverage mismatch: ${generation.id}`);
      assertGenerationIntegrity(connection, input.generation.generationId);
      const switched = connection
        .query(
          `UPDATE duplicate_group_state
           SET active_generation_id = ?,
               last_failure_generation_id = NULL,
               dirty = 0,
               dirty_at_ms = NULL
           WHERE singleton_id = 1`,
        )
        .run(input.generation.generationId);
      if (switched.changes !== 1) throw new Error('Duplicate active generation state is missing');
    },
  );

  const failGenerationTransaction = connection.transaction(
    (generationId: string, failure: DuplicateGroupFailure): void => {
      const failed = connection
        .query(
          `UPDATE duplicate_group_generations
         SET status = 'failed',
             completed_at_ms = ?,
             failure_code = ?,
             failure_message = ?
         WHERE id = ? AND status = 'staging'`,
        )
        .run(failure.failedAtMs, failure.code, failure.message, generationId);
      if (failed.changes !== 1) throw new Error(`Duplicate staging generation cannot be failed: ${generationId}`);
      const state = connection
        .query(
          `UPDATE duplicate_group_state
         SET last_failure_generation_id = ?,
             dirty = 1,
             dirty_at_ms = ?
         WHERE singleton_id = 1`,
        )
        .run(generationId, failure.failedAtMs);
      if (state.changes !== 1) throw new Error('Duplicate group state is missing');
    },
  );

  return {
    readCurrentFeatureRecords: () => readCurrentFeatureRecords(connection),
    beginGeneration: (candidateSources, startedAtMs) => {
      const normalizedCandidateSources = normalizeCandidateSources(candidateSources);
      if (!sameCandidateSources(normalizedCandidateSources, expectedCandidateSources)) {
        throw new Error('Duplicate generation candidate sources do not match the configured repository');
      }
      return beginGenerationTransaction(normalizedCandidateSources, startedAtMs);
    },
    completeGeneration: (input) => completeGenerationTransaction(input),
    failGeneration: (generationId, failure) => failGenerationTransaction(generationId, failure),
    getStatus: () => getStatus(connection, expectedCandidateSources),
    listGroups: (query) => listGroups(connection, query, expectedCandidateSources),
    markDirty: (atMs) => {
      const result = connection
        .query(
          `UPDATE duplicate_group_state
           SET dirty = 1, dirty_at_ms = ?
           WHERE singleton_id = 1`,
        )
        .run(atMs);
      if (result.changes !== 1) throw new Error('Duplicate group state is missing');
    },
    assertActiveIntegrity: () => {
      const state = requireState(connection);
      if (state.active_generation_id !== null) assertGenerationIntegrity(connection, state.active_generation_id);
    },
  };
}

function assertBuildRecordsStillCurrent(
  connection: Database,
  expectedRecords: readonly DuplicateFeatureRecord[],
): void {
  const currentRecords = readCurrentFeatureRecords(connection);
  if (
    JSON.stringify(currentRecords.map(featureRecordIdentity)) !==
    JSON.stringify(expectedRecords.map(featureRecordIdentity))
  ) {
    throw new Error('Duplicate generation input changed during rebuild');
  }
}

function featureRecordIdentity(record: DuplicateFeatureRecord): {
  revisionId: string;
  entryId: string;
  contentSnapshotId: string | null;
  sourceHash: string;
} {
  return {
    revisionId: record.feature.input.revisionId,
    entryId: record.feature.input.entryId,
    contentSnapshotId: record.contentSnapshotId,
    sourceHash: record.sourceHash,
  };
}

function createGenerationInputManifest(
  records: readonly DuplicateFeatureRecord[],
  vectorCandidatePairs: readonly (readonly [string, string])[],
): string {
  const sortedRecords = [...records].sort((left, right) =>
    compareCodeUnits(left.feature.input.revisionId, right.feature.input.revisionId),
  );
  const features = sortedRecords.map(featureRecordIdentity);
  for (let index = 0; index < features.length; index += 1) {
    if (index > 0 && compareCodeUnits(features[index - 1]!.revisionId, features[index]!.revisionId) >= 0) {
      throw new Error(`Duplicate generation input revision identity: ${features[index]!.revisionId}`);
    }
  }
  const canonicalVectorPairs = normalizeDuplicateVectorCandidatePairs(
    sortedRecords.map((record) => record.feature),
    vectorCandidatePairs,
  );
  return JSON.stringify({
    version: 1,
    features,
    vectorCandidatePairs: canonicalVectorPairs,
  } satisfies GenerationInputManifest);
}

function parseGenerationInputManifest(value: string | null, generationId: string): GenerationInputManifest {
  if (value === null) throw new Error(`Duplicate generation input manifest is missing: ${generationId}`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch (error) {
    throw new Error(`Duplicate generation input manifest is not valid JSON: ${generationId}`, { cause: error });
  }
  if (!isRecord(parsed) || parsed.version !== 1 || !Array.isArray(parsed.features)) {
    throw new Error(`Duplicate generation input manifest is invalid: ${generationId}`);
  }
  const features: GenerationInputFeatureIdentity[] = parsed.features.map((item) => {
    if (
      !isRecord(item) ||
      typeof item.revisionId !== 'string' ||
      item.revisionId.length === 0 ||
      typeof item.entryId !== 'string' ||
      item.entryId.length === 0 ||
      (item.contentSnapshotId !== null &&
        (typeof item.contentSnapshotId !== 'string' || item.contentSnapshotId.length === 0)) ||
      typeof item.sourceHash !== 'string' ||
      !/^[0-9a-f]{64}$/.test(item.sourceHash)
    ) {
      throw new Error(`Duplicate generation feature identity is invalid: ${generationId}`);
    }
    return {
      revisionId: item.revisionId,
      entryId: item.entryId,
      contentSnapshotId: item.contentSnapshotId,
      sourceHash: item.sourceHash,
    };
  });
  const featureByRevision = new Map<string, GenerationInputFeatureIdentity>();
  const entryIds = new Set<string>();
  for (const [index, feature] of features.entries()) {
    if (
      (index > 0 && compareCodeUnits(features[index - 1]!.revisionId, feature.revisionId) >= 0) ||
      featureByRevision.has(feature.revisionId) ||
      entryIds.has(feature.entryId)
    ) {
      throw new Error(`Duplicate generation feature identities are not canonical: ${generationId}`);
    }
    featureByRevision.set(feature.revisionId, feature);
    entryIds.add(feature.entryId);
  }
  if (!Array.isArray(parsed.vectorCandidatePairs)) {
    throw new Error(`Duplicate generation vector candidates are invalid: ${generationId}`);
  }
  const vectorCandidatePairs: Array<readonly [string, string]> = parsed.vectorCandidatePairs.map((item) => {
    if (
      !Array.isArray(item) ||
      item.length !== 2 ||
      typeof item[0] !== 'string' ||
      typeof item[1] !== 'string' ||
      compareCodeUnits(item[0], item[1]) >= 0 ||
      !featureByRevision.has(item[0]) ||
      !featureByRevision.has(item[1]) ||
      featureByRevision.get(item[0])!.entryId === featureByRevision.get(item[1])!.entryId
    ) {
      throw new Error(`Duplicate generation vector candidate is invalid: ${generationId}`);
    }
    return [item[0], item[1]];
  });
  for (let index = 1; index < vectorCandidatePairs.length; index += 1) {
    if (comparePair(vectorCandidatePairs[index - 1]!, vectorCandidatePairs[index]!) >= 0) {
      throw new Error(`Duplicate generation vector candidates are not canonical: ${generationId}`);
    }
  }
  const manifest = { version: 1, features, vectorCandidatePairs } satisfies GenerationInputManifest;
  if (JSON.stringify(manifest) !== value) {
    throw new Error(`Duplicate generation input manifest is not canonical: ${generationId}`);
  }
  return manifest;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function comparePair(left: readonly [string, string], right: readonly [string, string]): number {
  return compareCodeUnits(`${left[0]}\u0000${left[1]}`, `${right[0]}\u0000${right[1]}`);
}

function readCurrentFeatureRecords(connection: Database): DuplicateFeatureRecord[] {
  assertEntryRevisionIntegrity(connection);
  const rows = connection
    .query<CurrentSourceRow, []>(
      `SELECT
         entries.id AS entry_id,
         revisions.id AS revision_id,
         revisions.title,
         revisions.author,
         revisions.content_html,
         revisions.content_text,
         revisions.published_at_ms,
         entries.created_at_ms,
         extraction.latest_snapshot_id,
         snapshots.id AS snapshot_id,
         snapshots.content_text AS snapshot_text
       FROM entries
       JOIN entry_revisions AS revisions
         ON revisions.entry_id = entries.id
        AND revisions.is_current = 1
       LEFT JOIN entry_content_extraction_states AS extraction
         ON extraction.base_revision_id = revisions.id
        AND extraction.entry_id = entries.id
       LEFT JOIN entry_content_snapshots AS snapshots
         ON snapshots.id = extraction.latest_snapshot_id
        AND snapshots.base_revision_id = revisions.id
        AND snapshots.entry_id = entries.id
       ORDER BY revisions.id ASC`,
    )
    .all();
  const entryCount = connection.query<{ count: number }, []>('SELECT COUNT(*) AS count FROM entries').get()?.count ?? 0;
  if (rows.length !== entryCount) {
    throw new Error('Duplicate source projection does not cover every current Entry revision');
  }
  const records: DuplicateFeatureRecord[] = [];
  for (const row of rows) {
    if (row.latest_snapshot_id !== null && row.snapshot_id === null) {
      throw new Error(`Duplicate source latest content snapshot provenance mismatch: ${row.revision_id}`);
    }
    const selection = selectDuplicateDocument({
      confirmedWebText: row.snapshot_text,
      feedContentText: row.content_text,
      feedContentHtml: row.content_html,
    });
    if (selection === null) continue;
    const feature = buildDuplicateFeature({
      revisionId: row.revision_id,
      entryId: row.entry_id,
      title: row.title,
      body: selection.text,
      contentSource: selection.source,
      author: row.author,
      publishedAtMs: row.published_at_ms,
      createdAtMs: row.created_at_ms,
    });
    const contentSnapshotId = selection.source === 'web-snapshot' ? row.snapshot_id : null;
    records.push({
      feature,
      contentSnapshotId,
      sourceHash: createFeatureSourceHash(feature, contentSnapshotId),
    });
  }
  return records;
}

function persistFeatureRecord(connection: Database, record: DuplicateFeatureRecord): void {
  const feature = record.feature;
  connection
    .query(
      `INSERT INTO entry_duplicate_features (
         entry_revision_id, feature_version, entry_id, normalization_version,
         content_source, content_snapshot_id, normalized_length, exact_digest,
         shingles_json, signature_json, source_hash
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(entry_revision_id, feature_version) DO UPDATE SET
         entry_id = excluded.entry_id,
         normalization_version = excluded.normalization_version,
         content_source = excluded.content_source,
         content_snapshot_id = excluded.content_snapshot_id,
         normalized_length = excluded.normalized_length,
         exact_digest = excluded.exact_digest,
         shingles_json = excluded.shingles_json,
         signature_json = excluded.signature_json,
         source_hash = excluded.source_hash`,
    )
    .run(
      feature.input.revisionId,
      feature.featureVersion,
      feature.input.entryId,
      feature.normalizationVersion,
      feature.input.contentSource,
      record.contentSnapshotId,
      feature.normalizedLength,
      feature.exactDigest,
      JSON.stringify([...feature.shingles].sort(compareCodeUnits)),
      JSON.stringify(feature.signature),
      record.sourceHash,
    );
  connection
    .query('DELETE FROM entry_duplicate_feature_bands WHERE entry_revision_id = ? AND feature_version = ?')
    .run(feature.input.revisionId, feature.featureVersion);
  const insertBand = connection.query(
    `INSERT INTO entry_duplicate_feature_bands (
       entry_revision_id, feature_version, band_index, band_digest
     ) VALUES (?, ?, ?, ?)`,
  );
  for (const [bandIndex, digest] of feature.bands.entries()) {
    insertBand.run(feature.input.revisionId, feature.featureVersion, bandIndex, digest);
  }
}

function persistClusters(
  connection: Database,
  generationId: string,
  records: readonly DuplicateFeatureRecord[],
  clusters: readonly DuplicateCluster[],
  edges: readonly DuplicatePairScore[],
): void {
  const recordByRevision = new Map(records.map((record) => [record.feature.input.revisionId, record]));
  const edgeByKey = new Map(edges.map((edge) => [edge.key, edge]));
  const insertGroup = connection.query(
    `INSERT INTO duplicate_groups (
       generation_id, group_id, kind, representative_revision_id, score, representative_time_ms
     ) VALUES (?, ?, ?, ?, ?, ?)`,
  );
  const insertMember = connection.query(
    `INSERT INTO duplicate_group_members (
       generation_id, group_id, entry_revision_id, entry_id, score, reasons_json
     ) VALUES (?, ?, ?, ?, ?, ?)`,
  );
  for (const cluster of clusters) {
    insertGroup.run(
      generationId,
      cluster.groupId,
      cluster.kind,
      cluster.representativeRevisionId,
      cluster.score,
      cluster.representativeTimeMs,
    );
    const representative = recordByRevision.get(cluster.representativeRevisionId)?.feature;
    if (representative === undefined) throw new Error(`Duplicate representative feature missing: ${cluster.groupId}`);
    for (const revisionId of cluster.memberRevisionIds) {
      const member = recordByRevision.get(revisionId)?.feature;
      if (member === undefined) throw new Error(`Duplicate member feature missing: ${revisionId}`);
      const score =
        revisionId === cluster.representativeRevisionId
          ? createSelfScore(cluster.kind, representative)
          : edgeByKey.get(pairKey(cluster.representativeRevisionId, revisionId));
      if (score === undefined) throw new Error(`Duplicate representative edge missing: ${revisionId}`);
      insertMember.run(
        generationId,
        cluster.groupId,
        revisionId,
        member.input.entryId,
        score.score,
        JSON.stringify(createReasons(score, representative.exactDigest)),
      );
    }
  }
}

function listGroups(
  connection: Database,
  query: DuplicateGroupListQuery,
  expectedCandidateSources: readonly DuplicateCandidateSource[],
): DuplicateGroupPage {
  const status = getStatus(connection, expectedCandidateSources);
  if (status.availability === 'unavailable') {
    throw new DuplicateGroupRepositoryError('DUPLICATE_GROUPS_UNAVAILABLE', 'Duplicate groups are not available');
  }
  assertGenerationIntegrity(connection, status.generationId);
  const cursor = query.cursor === undefined ? null : decodeCursor(query.cursor);
  if (cursor !== null && cursor.generationId !== status.generationId) {
    throw new DuplicateGroupRepositoryError('DUPLICATE_GROUP_GENERATION_CHANGED', 'Duplicate group generation changed');
  }
  const rows =
    cursor === null
      ? connection
          .query<GroupRow, [string, number]>(
            `SELECT * FROM duplicate_groups
             WHERE generation_id = ?
             ORDER BY representative_time_ms DESC, group_id DESC
             LIMIT ?`,
          )
          .all(status.generationId, query.limit + 1)
      : connection
          .query<GroupRow, [string, number, number, string, number]>(
            `SELECT * FROM duplicate_groups
             WHERE generation_id = ?
               AND (
                 representative_time_ms < ?
                 OR (representative_time_ms = ? AND group_id < ?)
               )
             ORDER BY representative_time_ms DESC, group_id DESC
             LIMIT ?`,
          )
          .all(
            status.generationId,
            cursor.representativeTimeMs,
            cursor.representativeTimeMs,
            cursor.groupId,
            query.limit + 1,
          );
  const pageRows = rows.slice(0, query.limit);
  const groups = pageRows.map((row) => mapGroup(connection, row, status));
  const last = pageRows.at(-1);
  return duplicateGroupPageSchema.parse({
    generationId: status.generationId,
    algorithmVersion: status.algorithmVersion,
    freshness: status.freshness,
    recentFailure: status.recentFailure,
    groups,
    nextCursor:
      rows.length > query.limit && last !== undefined
        ? encodeCursor({
            generationId: status.generationId,
            representativeTimeMs: last.representative_time_ms,
            groupId: last.group_id,
          })
        : null,
  });
}

function mapGroup(
  connection: Database,
  row: GroupRow,
  status: Extract<DuplicateGenerationStatus, { availability: 'available' }>,
): DuplicateGroup {
  const members = readGroupMembers(connection, row.generation_id, row.group_id);
  const representative = members.find((member) => member.revisionId === row.representative_revision_id);
  if (representative === undefined) {
    throw new DuplicateGroupRepositoryError(
      'DUPLICATE_GROUP_INTEGRITY_FAILED',
      `Duplicate group representative is missing: ${row.group_id}`,
    );
  }
  const sources = members
    .map((member) => member.source)
    .sort((left, right) => compareCodeUnits(sourceIdentity(left), sourceIdentity(right)));
  return {
    groupId: row.group_id,
    generationId: row.generation_id,
    algorithmVersion: status.algorithmVersion,
    kind: row.kind,
    score: row.score,
    representativeTimeMs: row.representative_time_ms,
    representative,
    members,
    sources,
    freshness: status.freshness,
    recentFailure: status.recentFailure,
  };
}

function readGroupMembers(connection: Database, generationId: string, groupId: string): DuplicateGroupMember[] {
  const rows = connection
    .query<MemberRow, [string, string]>(
      `SELECT
         members.generation_id,
         members.group_id,
         members.entry_revision_id,
         members.entry_id,
         members.score,
         members.reasons_json,
         entries.feed_id,
         entries.source_key,
         entries.created_at_ms AS entry_created_at_ms,
         revisions.url AS revision_url,
         revisions.title AS revision_title,
         revisions.author AS revision_author,
         revisions.summary AS revision_summary,
         revisions.content_html AS revision_content_html,
         revisions.content_text AS revision_content_text,
         revisions.published_at_ms AS revision_published_at_ms,
         revisions.updated_at_ms AS revision_updated_at_ms,
         reading.entry_id AS state_entry_id,
         reading.read_at_ms,
         reading.starred_at_ms,
         reading.saved_for_later_at_ms,
         reading.archived_at_ms,
         feeds.title AS feed_title,
         feeds.url AS feed_url
       FROM duplicate_group_members AS members
       JOIN entry_revisions AS revisions ON revisions.id = members.entry_revision_id
       JOIN entries ON entries.id = members.entry_id
       JOIN feeds ON feeds.id = entries.feed_id
       LEFT JOIN entry_reading_states AS reading ON reading.entry_id = entries.id
       WHERE members.generation_id = ? AND members.group_id = ?
       ORDER BY members.entry_revision_id ASC`,
    )
    .all(generationId, groupId);
  return rows.map((row) => {
    if (row.state_entry_id === null) {
      throw new DuplicateGroupRepositoryError(
        'DUPLICATE_GROUP_INTEGRITY_FAILED',
        `Duplicate member reading state is missing: ${row.entry_id}`,
      );
    }
    const readingEntry = readingEntrySchema.parse({
      entry: {
        id: row.entry_id,
        feedId: row.feed_id,
        sourceKey: row.source_key,
        url: row.revision_url,
        title: row.revision_title,
        author: row.revision_author,
        summary: row.revision_summary,
        contentHtml: row.revision_content_html,
        contentText: row.revision_content_text,
        publishedAtMs: row.revision_published_at_ms,
        updatedAtMs: row.revision_updated_at_ms,
        createdAtMs: row.entry_created_at_ms,
      },
      state: {
        entryId: row.state_entry_id,
        isRead: row.read_at_ms !== null,
        readAtMs: row.read_at_ms,
        isStarred: row.starred_at_ms !== null,
        starredAtMs: row.starred_at_ms,
        isSavedForLater: row.saved_for_later_at_ms !== null,
        savedForLaterAtMs: row.saved_for_later_at_ms,
        isArchived: row.archived_at_ms !== null,
        archivedAtMs: row.archived_at_ms,
      },
    });
    const source = duplicateGroupSourceSchema.parse({
      feedId: row.feed_id,
      feedTitle: row.feed_title,
      feedUrl: row.feed_url,
      entryId: row.entry_id,
      sourceKey: row.source_key,
      entryUrl: row.revision_url,
    });
    return {
      readingEntry,
      revisionId: row.entry_revision_id,
      source,
      score: row.score,
      reasons: parseReasons(row.reasons_json),
    };
  });
}

function getStatus(
  connection: Database,
  expectedCandidateSources: readonly DuplicateCandidateSource[],
): DuplicateGenerationStatus {
  const state = requireState(connection);
  const recentFailure =
    state.last_failure_generation_id === null
      ? null
      : mapFailure(requireGeneration(connection, state.last_failure_generation_id));
  if (state.active_generation_id === null) {
    return { availability: 'unavailable', dirty: state.dirty === 1, recentFailure };
  }
  const generation = requireGeneration(connection, state.active_generation_id);
  if (
    generation.status !== 'succeeded' ||
    generation.is_active !== 1 ||
    generation.completed_at_ms === null ||
    generation.group_count === null
  ) {
    throw new DuplicateGroupRepositoryError(
      'DUPLICATE_GROUP_INTEGRITY_FAILED',
      'Duplicate active generation status is invalid',
    );
  }
  if (
    generation.normalization_version !== DOCUMENT_NORMALIZATION_VERSION ||
    generation.feature_version !== FEATURE_VERSION ||
    generation.clustering_version !== CLUSTERING_VERSION ||
    generation.algorithm_version !== DUPLICATE_ALGORITHM_VERSION
  ) {
    throw new DuplicateGroupRepositoryError(
      'DUPLICATE_GROUP_INTEGRITY_FAILED',
      'Duplicate active generation algorithm version is incompatible',
    );
  }
  const candidateSourcesChanged = !sameCandidateSources(
    readGenerationCandidateSources(generation),
    expectedCandidateSources,
  );
  return {
    availability: 'available',
    generationId: generation.id,
    algorithmVersion: generation.algorithm_version,
    freshness: state.dirty === 1 || recentFailure !== null || candidateSourcesChanged ? 'stale' : 'fresh',
    recentFailure,
    groupCount: generation.group_count,
    completedAtMs: generation.completed_at_ms,
  };
}

function assertGenerationIntegrity(connection: Database, generationId: string): void {
  try {
    const generation = requireGeneration(connection, generationId);
    if (generation.status !== 'succeeded' || generation.group_count === null) {
      throw new Error(`Duplicate generation is not complete: ${generationId}`);
    }
    const candidateSources = readGenerationCandidateSources(generation);
    const manifest = parseGenerationInputManifest(generation.input_manifest_json, generationId);
    if (!candidateSources.includes('vector') && manifest.vectorCandidatePairs.length > 0) {
      throw new Error(`Deterministic duplicate generation contains vector candidates: ${generationId}`);
    }
    const records = manifest.features.map((identity) => {
      const record = readStoredFeatureRecord(connection, identity.revisionId);
      if (JSON.stringify(featureRecordIdentity(record)) !== JSON.stringify(identity)) {
        throw new Error(`Duplicate generation feature identity mismatch: ${identity.revisionId}`);
      }
      return record;
    });
    const features = records.map((record) => record.feature);
    const edges = scoreDuplicateCandidatePairs(features, manifest.vectorCandidatePairs);
    const expectedClusters = buildDuplicateClusters(features, { scoredEdges: edges });
    const groupRows = connection
      .query<GroupRow, string>('SELECT * FROM duplicate_groups WHERE generation_id = ? ORDER BY group_id')
      .all(generationId);
    if (generation.group_count !== groupRows.length || groupRows.length !== expectedClusters.length) {
      throw new Error(`Duplicate generation group count mismatch: ${generationId}`);
    }
    const recordByRevision = new Map(records.map((record) => [record.feature.input.revisionId, record]));
    const edgeByKey = new Map(edges.map((edge) => [edge.key, edge]));
    for (const [index, expected] of expectedClusters.entries()) {
      const stored = groupRows[index]!;
      if (
        stored.group_id !== expected.groupId ||
        stored.kind !== expected.kind ||
        stored.score !== expected.score ||
        stored.representative_revision_id !== expected.representativeRevisionId ||
        stored.representative_time_ms !== expected.representativeTimeMs
      ) {
        throw new Error(`Duplicate group derived identity mismatch: ${expected.groupId}`);
      }
      assertGroupMembersMatch(connection, generationId, expected, recordByRevision, edgeByKey);
    }
  } catch (error) {
    if (error instanceof DuplicateGroupRepositoryError) throw error;
    throw new DuplicateGroupRepositoryError(
      'DUPLICATE_GROUP_INTEGRITY_FAILED',
      `Duplicate generation integrity failed: ${generationId}`,
      { cause: error },
    );
  }
}

function assertGroupMembersMatch(
  connection: Database,
  generationId: string,
  cluster: DuplicateCluster,
  recordByRevision: ReadonlyMap<string, DuplicateFeatureRecord>,
  edgeByKey: ReadonlyMap<string, DuplicatePairScore>,
): void {
  const storedMembers = connection
    .query<{ entry_revision_id: string; entry_id: string; score: number; reasons_json: string }, [string, string]>(
      `SELECT entry_revision_id, entry_id, score, reasons_json
       FROM duplicate_group_members
       WHERE generation_id = ? AND group_id = ?
       ORDER BY entry_revision_id`,
    )
    .all(generationId, cluster.groupId);
  if (
    JSON.stringify(storedMembers.map((member) => member.entry_revision_id)) !==
    JSON.stringify(cluster.memberRevisionIds)
  ) {
    throw new Error(`Duplicate group member coverage mismatch: ${cluster.groupId}`);
  }
  const representative = recordByRevision.get(cluster.representativeRevisionId)?.feature;
  if (representative === undefined) {
    throw new Error(`Duplicate representative feature missing: ${cluster.groupId}`);
  }
  for (const member of storedMembers) {
    const feature = recordByRevision.get(member.entry_revision_id)?.feature;
    if (feature === undefined || feature.input.entryId !== member.entry_id) {
      throw new Error(`Duplicate member feature ownership mismatch: ${member.entry_revision_id}`);
    }
    const parsedReasons = parseReasons(member.reasons_json);
    const score =
      member.entry_revision_id === cluster.representativeRevisionId
        ? createSelfScore(cluster.kind, representative)
        : edgeByKey.get(pairKey(cluster.representativeRevisionId, member.entry_revision_id));
    if (score === undefined) throw new Error(`Duplicate representative edge missing: ${member.entry_revision_id}`);
    if (
      member.score !== score.score ||
      JSON.stringify(parsedReasons) !== JSON.stringify(createReasons(score, representative.exactDigest))
    ) {
      throw new Error(`Duplicate member score or reasons mismatch: ${member.entry_revision_id}`);
    }
  }
}

function readStoredFeatureRecord(connection: Database, revisionId: string): DuplicateFeatureRecord {
  const row = connection
    .query<StoredFeatureRow, [string, string]>(
      `SELECT
         features.*,
         revisions.title,
         revisions.author,
         revisions.content_html,
         revisions.content_text,
         revisions.published_at_ms,
         entries.created_at_ms,
         snapshots.content_text AS snapshot_text
       FROM entry_duplicate_features AS features
       JOIN entry_revisions AS revisions ON revisions.id = features.entry_revision_id
       JOIN entries ON entries.id = features.entry_id
       LEFT JOIN entry_content_snapshots AS snapshots ON snapshots.id = features.content_snapshot_id
       WHERE features.entry_revision_id = ? AND features.feature_version = ?`,
    )
    .get(revisionId, FEATURE_VERSION);
  if (row === null) throw new Error(`Duplicate stored feature is missing: ${revisionId}`);
  const body =
    row.content_source === 'web-snapshot'
      ? row.snapshot_text
      : row.content_source === 'feed-text'
        ? row.content_text
        : row.content_html === null
          ? null
          : (selectDuplicateDocument({
              confirmedWebText: null,
              feedContentText: null,
              feedContentHtml: row.content_html,
            })?.text ?? null);
  if (body === null) throw new Error(`Duplicate stored feature source is missing: ${revisionId}`);
  const feature = buildDuplicateFeature({
    revisionId: row.entry_revision_id,
    entryId: row.entry_id,
    title: row.title,
    body,
    contentSource: row.content_source,
    author: row.author,
    publishedAtMs: row.published_at_ms,
    createdAtMs: row.created_at_ms,
  });
  const expectedSourceHash = createFeatureSourceHash(feature, row.content_snapshot_id);
  const storedShingles = parseStringArray(row.shingles_json, 'Duplicate shingles');
  const storedSignature = parseStringArray(row.signature_json, 'Duplicate signature');
  if (
    row.normalization_version !== DOCUMENT_NORMALIZATION_VERSION ||
    row.feature_version !== FEATURE_VERSION ||
    row.normalized_length !== feature.normalizedLength ||
    row.exact_digest !== feature.exactDigest ||
    JSON.stringify(storedShingles) !== JSON.stringify([...feature.shingles].sort(compareCodeUnits)) ||
    JSON.stringify(storedSignature) !== JSON.stringify(feature.signature) ||
    row.source_hash !== expectedSourceHash
  ) {
    throw new Error(`Duplicate stored feature content mismatch: ${revisionId}`);
  }
  const bands = connection
    .query<{ band_index: number; band_digest: string }, [string, string]>(
      `SELECT band_index, band_digest
       FROM entry_duplicate_feature_bands
       WHERE entry_revision_id = ? AND feature_version = ?
       ORDER BY band_index`,
    )
    .all(revisionId, FEATURE_VERSION);
  if (
    JSON.stringify(bands) !==
    JSON.stringify(feature.bands.map((band_digest, band_index) => ({ band_index, band_digest })))
  ) {
    throw new Error(`Duplicate stored feature bands mismatch: ${revisionId}`);
  }
  return { feature, contentSnapshotId: row.content_snapshot_id, sourceHash: row.source_hash };
}

function createReasons(score: DuplicatePairScore, representativeDigest: string | null): DuplicateGroupReason[] {
  if (score.kind === 'exact') {
    if (representativeDigest === null) throw new Error('Exact duplicate reason requires a digest');
    return [{ kind: 'exact-content', digest: representativeDigest }];
  }
  const reasons: DuplicateGroupReason[] = [
    { kind: 'near-jaccard', score: score.jaccard, threshold: NEAR_JACCARD_THRESHOLD },
    { kind: 'near-containment', score: score.containment, threshold: NEAR_CONTAINMENT_THRESHOLD },
    { kind: 'near-length-ratio', score: score.lengthRatio, threshold: NEAR_LENGTH_RATIO_THRESHOLD },
    { kind: 'title-support', score: score.titleSupport, threshold: TITLE_SUPPORT_THRESHOLD },
  ];
  if (score.candidateSources.includes('vector')) reasons.push({ kind: 'candidate-source', source: 'vector' });
  return reasons;
}

function createSelfScore(kind: 'exact' | 'near', feature: DuplicateFeature): DuplicatePairScore {
  return {
    key: pairKey(feature.input.revisionId, feature.input.revisionId),
    leftRevisionId: feature.input.revisionId,
    rightRevisionId: feature.input.revisionId,
    kind,
    score: 1,
    jaccard: 1,
    containment: 1,
    lengthRatio: 1,
    titleSupport: 1,
    candidateSources: ['deterministic'],
  };
}

function createFeatureSourceHash(feature: DuplicateFeature, contentSnapshotId: string | null): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        algorithmVersion: DUPLICATE_ALGORITHM_VERSION,
        revisionId: feature.input.revisionId,
        contentSource: feature.input.contentSource,
        contentSnapshotId,
        normalizedDocument: feature.normalizedDocument,
        normalizedTitle: normalizeDuplicateSimilarityText(feature.input.title),
        contentSourceRank: feature.contentSourceRank,
        normalizedLength: feature.normalizedLength,
        metadataCompleteness: feature.metadataCompleteness,
        effectivePublishedAtMs: feature.effectivePublishedAtMs,
        author: feature.input.author,
        publishedAtMs: feature.input.publishedAtMs,
        createdAtMs: feature.input.createdAtMs,
      }),
      'utf8',
    )
    .digest('hex');
}

function requireState(connection: Database): StateRow {
  const row = connection.query<StateRow, []>('SELECT * FROM duplicate_group_state WHERE singleton_id = 1').get();
  if (row === null) throw new Error('Duplicate group state is missing');
  return row;
}

function requireGeneration(connection: Database, generationId: string): GenerationRow {
  const row = connection
    .query<GenerationRow, string>('SELECT * FROM duplicate_group_generations WHERE id = ?')
    .get(generationId);
  if (row === null) throw new Error(`Duplicate generation is missing: ${generationId}`);
  return row;
}

function mapFailure(generation: GenerationRow): DuplicateGroupFailure {
  if (generation.status !== 'failed' || generation.completed_at_ms === null || generation.failure_code === null) {
    throw new DuplicateGroupRepositoryError(
      'DUPLICATE_GROUP_INTEGRITY_FAILED',
      `Duplicate failure generation is invalid: ${generation.id}`,
    );
  }
  return {
    code: generation.failure_code,
    message: generation.failure_message ?? 'Duplicate group rebuild failed',
    failedAtMs: generation.completed_at_ms,
  };
}

function parseReasons(value: string): DuplicateGroupReason[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch (error) {
    throw new Error('Duplicate member reasons are not valid JSON', { cause: error });
  }
  return duplicateGroupReasonSchema.array().min(1).parse(parsed);
}

function parseStringArray(value: string, label: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch (error) {
    throw new Error(`${label} are not valid JSON`, { cause: error });
  }
  if (!Array.isArray(parsed) || !parsed.every((item) => typeof item === 'string')) {
    throw new Error(`${label} must be a string array`);
  }
  return parsed;
}

function encodeCursor(cursor: { generationId: string; representativeTimeMs: number; groupId: string }): string {
  return Buffer.from(JSON.stringify(duplicateGroupCursorPayloadSchema.parse(cursor)), 'utf8').toString('base64url');
}

function decodeCursor(value: string) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
  } catch (error) {
    throw new DuplicateGroupRepositoryError('DUPLICATE_GROUP_INVALID_CURSOR', 'Invalid duplicate group cursor', {
      cause: error,
    });
  }
  const cursor = duplicateGroupCursorPayloadSchema.safeParse(parsed);
  if (!cursor.success) {
    throw new DuplicateGroupRepositoryError('DUPLICATE_GROUP_INVALID_CURSOR', 'Invalid duplicate group cursor');
  }
  return cursor.data;
}

function normalizeCandidateSources(sources: readonly DuplicateCandidateSource[]): readonly DuplicateCandidateSource[] {
  const normalized = [...new Set(sources)].sort(compareCodeUnits);
  if (
    normalized[0] !== 'deterministic' ||
    normalized.some((source) => source !== 'deterministic' && source !== 'vector')
  ) {
    throw new Error('Duplicate generation requires deterministic candidate recall');
  }
  return normalized;
}

function readGenerationCandidateSources(generation: GenerationRow): readonly DuplicateCandidateSource[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(generation.candidate_sources_json);
  } catch (error) {
    throw new Error(`Duplicate generation candidate sources are not valid JSON: ${generation.id}`, { cause: error });
  }
  if (!Array.isArray(parsed) || !parsed.every((source) => source === 'deterministic' || source === 'vector')) {
    throw new Error(`Duplicate generation candidate sources are invalid: ${generation.id}`);
  }
  const normalized = normalizeCandidateSources(parsed as DuplicateCandidateSource[]);
  if (JSON.stringify(normalized) !== generation.candidate_sources_json) {
    throw new Error(`Duplicate generation candidate sources are not canonical: ${generation.id}`);
  }
  return normalized;
}

function sameCandidateSources(
  left: readonly DuplicateCandidateSource[],
  right: readonly DuplicateCandidateSource[],
): boolean {
  return left.length === right.length && left.every((source, index) => source === right[index]);
}

function pairKey(left: string, right: string): string {
  return compareCodeUnits(left, right) <= 0 ? `${left}\u0000${right}` : `${right}\u0000${left}`;
}

function sourceIdentity(source: DuplicateGroupSource): string {
  return JSON.stringify([source.feedId, source.entryId, source.sourceKey]);
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
