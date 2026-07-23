import type { Database } from 'bun:sqlite';
import type { DuplicateGroupListQuery, DuplicateGroupPage } from '@agent-collab/contracts';

import {
  createDuplicateGroupRepository,
  DuplicateGroupRepositoryError,
  type DuplicateGenerationStatus,
  type DuplicateGroupRepository,
} from '../db/duplicate-group-repository';
import {
  buildDuplicateClusters,
  normalizeDuplicateVectorCandidatePairs,
  scoreDuplicateCandidatePairs,
  type DuplicateFeature,
} from './feature';

export type DuplicateVectorCandidateAdapter = {
  recallCandidates: (
    features: readonly DuplicateFeature[],
  ) => Promise<readonly (readonly [string, string])[]> | readonly (readonly [string, string])[];
};

export type CreateDuplicateGroupServiceOptions = {
  connection: Database;
  now?: () => number;
  vectorAdapter?: DuplicateVectorCandidateAdapter;
};

export type DuplicateGroupServiceErrorCode =
  | 'DUPLICATE_GROUPS_UNAVAILABLE'
  | 'DUPLICATE_GROUP_GENERATION_CHANGED'
  | 'INVALID_REQUEST'
  | 'DUPLICATE_GROUP_INTEGRITY_FAILED'
  | 'DUPLICATE_REBUILD_FAILED';

export class DuplicateGroupServiceError extends Error {
  constructor(
    readonly code: DuplicateGroupServiceErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'DuplicateGroupServiceError';
  }
}

export type DuplicateGroupService = {
  rebuild: () => Promise<DuplicateGenerationStatus>;
  getStatus: () => DuplicateGenerationStatus;
  listGroups: (query: DuplicateGroupListQuery) => DuplicateGroupPage;
  markDirty: (atMs?: number) => void;
  assertReady: () => void;
};

export function createDuplicateGroupService(options: CreateDuplicateGroupServiceOptions): DuplicateGroupService {
  const candidateSources =
    options.vectorAdapter === undefined ? (['deterministic'] as const) : (['deterministic', 'vector'] as const);
  const repository = createDuplicateGroupRepository(options.connection, { candidateSources });
  return createDuplicateGroupServiceWithRepository({
    repository,
    now: options.now,
    vectorAdapter: options.vectorAdapter,
  });
}

function createDuplicateGroupServiceWithRepository(options: {
  repository: DuplicateGroupRepository;
  now?: () => number;
  vectorAdapter?: DuplicateVectorCandidateAdapter;
}): DuplicateGroupService {
  const now = options.now ?? Date.now;
  const getStatus = (): DuplicateGenerationStatus => {
    try {
      options.repository.assertActiveIntegrity();
      return options.repository.getStatus();
    } catch (error) {
      throw mapRepositoryError(error);
    }
  };

  return {
    rebuild: async () => {
      const candidateSources =
        options.vectorAdapter === undefined ? (['deterministic'] as const) : (['deterministic', 'vector'] as const);
      const generation = options.repository.beginGeneration(candidateSources, now());
      try {
        const records = options.repository.readCurrentFeatureRecords();
        const features = records.map((record) => record.feature);
        const recalledVectorCandidates =
          options.vectorAdapter === undefined ? [] : await options.vectorAdapter.recallCandidates(features);
        const vectorCandidates = normalizeDuplicateVectorCandidatePairs(features, recalledVectorCandidates);
        const edges = scoreDuplicateCandidatePairs(features, vectorCandidates);
        const clusters = buildDuplicateClusters(features, { scoredEdges: edges });
        options.repository.completeGeneration({
          generation,
          records,
          clusters,
          edges,
          vectorCandidatePairs: vectorCandidates,
          completedAtMs: now(),
        });
        return getStatus();
      } catch (error) {
        const failedAtMs = now();
        const message = error instanceof Error ? error.message : 'Duplicate group rebuild failed';
        try {
          options.repository.failGeneration(generation.generationId, {
            code: 'DUPLICATE_REBUILD_FAILED',
            message,
            failedAtMs,
          });
        } catch (failureRecordingError) {
          throw new DuplicateGroupServiceError(
            'DUPLICATE_REBUILD_FAILED',
            'Duplicate group rebuild and failure recording both failed',
            { cause: new AggregateError([error, failureRecordingError]) },
          );
        }
        throw new DuplicateGroupServiceError('DUPLICATE_REBUILD_FAILED', message, { cause: error });
      }
    },
    getStatus,
    listGroups: (query) => {
      try {
        return options.repository.listGroups(query);
      } catch (error) {
        throw mapRepositoryError(error);
      }
    },
    markDirty: (atMs = now()) => options.repository.markDirty(atMs),
    assertReady: () => {
      try {
        options.repository.assertActiveIntegrity();
      } catch (error) {
        throw mapRepositoryError(error);
      }
    },
  };
}

function mapRepositoryError(error: unknown): Error {
  if (!(error instanceof DuplicateGroupRepositoryError))
    return error instanceof Error ? error : new Error(String(error));
  switch (error.code) {
    case 'DUPLICATE_GROUPS_UNAVAILABLE':
      return new DuplicateGroupServiceError('DUPLICATE_GROUPS_UNAVAILABLE', error.message, { cause: error });
    case 'DUPLICATE_GROUP_GENERATION_CHANGED':
      return new DuplicateGroupServiceError('DUPLICATE_GROUP_GENERATION_CHANGED', error.message, { cause: error });
    case 'DUPLICATE_GROUP_INVALID_CURSOR':
      return new DuplicateGroupServiceError('INVALID_REQUEST', error.message, { cause: error });
    case 'DUPLICATE_GROUP_INTEGRITY_FAILED':
      return new DuplicateGroupServiceError('DUPLICATE_GROUP_INTEGRITY_FAILED', error.message, { cause: error });
  }
}
