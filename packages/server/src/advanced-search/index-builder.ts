import type { Database } from 'bun:sqlite';

import { ADVANCED_SEARCH_CONFIG_HASH, ADVANCED_SEARCH_MODEL_ID, ADVANCED_SEARCH_MODEL_REVISION } from './constants';
import {
  createLocalEmbeddingRuntime,
  embeddingFromBlob,
  embeddingToBlob,
  type LocalEmbeddingRuntime,
} from './embedding-runtime';
import {
  claimAdvancedSearchBuild,
  createAdvancedSearchStableError,
  failAdvancedSearchBuild,
  markAdvancedSearchBuildUnavailable,
  publishAdvancedSearchLexicalBuild,
  publishAdvancedSearchSemanticBuild,
  type AdvancedSearchBuildClaim,
} from './generation-state';
import { createLocalJiebaTokenizer, type LocalJiebaTokenizer } from './lexical-tokenizer';
import { AdvancedSearchResourceError } from './resource-manifest';
import { createAdvancedSearchChunkDescriptors } from './semantic-chunks';
import { readAdvancedSearchSourceProjections, type AdvancedSearchSourceProjection } from './source-projection';

type StoredManifestRow = {
  entry_id: string;
  source_hash: string;
};

type StoredChunkRow = {
  chunk_id: string;
  entry_id: string;
  ordinal: number;
  base_revision_id: string;
  content_snapshot_id: string | null;
  body_token_start: number;
  body_token_end: number;
  text_hash: string;
  excerpt_text: string;
  model_id: string;
  model_revision: string;
  config_hash: string;
  embedding: Uint8Array;
};

type PreparedChunk = {
  chunkId: string;
  entryId: string;
  ordinal: number;
  baseRevisionId: string;
  contentSnapshotId: string | null;
  bodyTokenStart: number;
  bodyTokenEnd: number;
  textHash: string;
  excerptText: string;
  modelId: string;
  modelRevision: string;
  configHash: string;
  embedding: Uint8Array;
};

export type AdvancedSearchBuildResult = {
  buildGeneration: string;
  documentRevision: number;
  documentCount: number;
  chunkCount: number;
  reusedEmbeddingEntryCount: number;
};

export type AdvancedSearchIndexBuilder = {
  rebuild: (options?: { retryTerminal?: boolean }) => Promise<AdvancedSearchBuildResult>;
};

export type CreateAdvancedSearchIndexBuilderOptions = {
  connection: Database;
  resourceRoot: string;
  now?: () => number;
};

export class AdvancedSearchBuildStaleError extends Error {
  constructor(readonly buildGeneration: string) {
    super(`Advanced search build became stale before publish: ${buildGeneration}`);
    this.name = 'AdvancedSearchBuildStaleError';
  }
}

export class AdvancedSearchBuildIncompleteError extends Error {
  constructor(readonly buildGeneration: string) {
    super(`Advanced search build completed with a non-ready capability: ${buildGeneration}`);
    this.name = 'AdvancedSearchBuildIncompleteError';
  }
}

export function createAdvancedSearchIndexBuilder(
  options: CreateAdvancedSearchIndexBuilderOptions,
): AdvancedSearchIndexBuilder {
  const now = options.now ?? Date.now;
  let inFlight: Promise<AdvancedSearchBuildResult> | null = null;
  return {
    rebuild: (buildOptions) => {
      inFlight ??= runBuild(options.connection, options.resourceRoot, now, buildOptions?.retryTerminal ?? true).finally(
        () => {
          inFlight = null;
        },
      );
      return inFlight;
    },
  };
}

async function runBuild(
  connection: Database,
  resourceRoot: string,
  now: () => number,
  retryTerminal: boolean,
): Promise<AdvancedSearchBuildResult> {
  const claim = claimAdvancedSearchBuild(connection, now(), { retryTerminal });
  let projections: AdvancedSearchSourceProjection[];
  try {
    projections = readAdvancedSearchSourceProjections(connection);
  } catch (error) {
    if (claim.buildLexical) {
      failAdvancedSearchBuild(
        connection,
        'lexical',
        claim,
        createAdvancedSearchStableError('SEARCH_LEXICAL_BUILD_FAILED', 'Local lexical index source projection failed'),
        now(),
      );
    }
    if (claim.buildSemantic) {
      failAdvancedSearchBuild(
        connection,
        'semantic',
        claim,
        createAdvancedSearchStableError(
          'SEARCH_SEMANTIC_BUILD_FAILED',
          'Local semantic index source projection failed',
        ),
        now(),
      );
    }
    throw error;
  }

  let incomplete = false;
  let chunkCount = 0;
  let reusedEmbeddingEntryCount = 0;
  let lexicalPublished = false;
  if (claim.buildLexical) {
    try {
      const tokenizer = createLocalJiebaTokenizer(resourceRoot);
      const lexicalProjections = tokenizeProjections(projections, tokenizer);
      replaceLexicalGeneration(connection, claim, lexicalProjections);
      assertLexicalGenerationIntegrity(connection, claim, lexicalProjections);
      if (!publishAdvancedSearchLexicalBuild(connection, claim, now())) {
        throw new AdvancedSearchBuildStaleError(claim.buildGeneration);
      }
      lexicalPublished = true;
    } catch (error) {
      if (error instanceof AdvancedSearchBuildStaleError) throw error;
      incomplete = true;
      if (error instanceof AdvancedSearchResourceError) {
        markAdvancedSearchBuildUnavailable(
          connection,
          'lexical',
          claim,
          createAdvancedSearchStableError(
            'SEARCH_LEXICAL_UNAVAILABLE',
            'Local lexical search resources are unavailable',
          ),
          now(),
        );
      } else {
        failAdvancedSearchBuild(
          connection,
          'lexical',
          claim,
          createAdvancedSearchStableError(
            'SEARCH_LEXICAL_BUILD_FAILED',
            'Local lexical search resources or index build failed',
          ),
          now(),
        );
      }
    }
  }

  if (claim.buildSemantic) {
    try {
      if (!lexicalPublished) replaceManifestGeneration(connection, claim, projections);
      const runtime = await createLocalEmbeddingRuntime(resourceRoot);
      const prepared = await prepareSemanticChunks(connection, claim, projections, runtime);
      chunkCount = prepared.chunks.length;
      reusedEmbeddingEntryCount = prepared.reusedEmbeddingEntryCount;
      if (runtime.networkRequestCount() !== 0) {
        throw new AdvancedSearchResourceError('Advanced search build attempted a network request');
      }
      replaceSemanticGeneration(connection, claim, prepared.chunks);
      assertSemanticGenerationIntegrity(connection, claim, projections.length);
      if (!publishAdvancedSearchSemanticBuild(connection, claim, now())) {
        throw new AdvancedSearchBuildStaleError(claim.buildGeneration);
      }
    } catch (error) {
      if (error instanceof AdvancedSearchBuildStaleError) throw error;
      incomplete = true;
      if (error instanceof AdvancedSearchResourceError) {
        markAdvancedSearchBuildUnavailable(
          connection,
          'semantic',
          claim,
          createAdvancedSearchStableError(
            'SEARCH_SEMANTIC_UNAVAILABLE',
            'Local semantic search resources are unavailable',
          ),
          now(),
        );
      } else {
        failAdvancedSearchBuild(
          connection,
          'semantic',
          claim,
          createAdvancedSearchStableError(
            'SEARCH_SEMANTIC_BUILD_FAILED',
            'Local semantic search resources or index build failed',
          ),
          now(),
        );
      }
    }
  }

  if (incomplete) throw new AdvancedSearchBuildIncompleteError(claim.buildGeneration);
  return {
    buildGeneration: claim.buildGeneration,
    documentRevision: claim.targetDocumentRevision,
    documentCount: projections.length,
    chunkCount,
    reusedEmbeddingEntryCount,
  };
}

function replaceManifestGeneration(
  connection: Database,
  claim: AdvancedSearchBuildClaim,
  projections: readonly AdvancedSearchSourceProjection[],
): void {
  connection.transaction(() => {
    connection.query('DELETE FROM entry_search_embedding_chunks WHERE build_generation = ?').run(claim.buildGeneration);
    connection.query('DELETE FROM entry_search_lexical_fts WHERE build_generation = ?').run(claim.buildGeneration);
    connection.query('DELETE FROM entry_search_index_documents WHERE build_generation = ?').run(claim.buildGeneration);
    const insert = createManifestInsert(connection);
    for (const projection of projections) insertManifestProjection(insert, claim, projection);
  })();
}

function tokenizeProjections(
  projections: readonly AdvancedSearchSourceProjection[],
  tokenizer: LocalJiebaTokenizer,
): AdvancedSearchSourceProjection[] {
  return projections.map((projection) => ({
    ...projection,
    titleTokens: tokenizer.toFtsText(projection.titleText),
    authorTokens: tokenizer.toFtsText(projection.authorText),
    feedTitleTokens: tokenizer.toFtsText(projection.feedTitleText),
    summaryTokens: tokenizer.toFtsText(projection.summaryText),
    bodyTokens: tokenizer.toFtsText(projection.bodyText),
    tagsTokens: tokenizer.toFtsText(projection.tagsText),
  }));
}

function replaceLexicalGeneration(
  connection: Database,
  claim: AdvancedSearchBuildClaim,
  projections: readonly AdvancedSearchSourceProjection[],
): void {
  connection.transaction(() => {
    connection.query('DELETE FROM entry_search_embedding_chunks WHERE build_generation = ?').run(claim.buildGeneration);
    connection.query('DELETE FROM entry_search_lexical_fts WHERE build_generation = ?').run(claim.buildGeneration);
    connection.query('DELETE FROM entry_search_index_documents WHERE build_generation = ?').run(claim.buildGeneration);

    const insertManifest = createManifestInsert(connection);
    const insertFts = connection.query(
      `INSERT INTO entry_search_lexical_fts (
         build_generation, entry_id, title, author, feed_title, summary, body, tags
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const projection of projections) {
      insertManifestProjection(insertManifest, claim, projection);
      insertFts.run(
        claim.buildGeneration,
        projection.entryId,
        projection.titleTokens,
        projection.authorTokens,
        projection.feedTitleTokens,
        projection.summaryTokens,
        projection.bodyTokens,
        projection.tagsTokens,
      );
    }
  })();
}

function createManifestInsert(connection: Database) {
  return connection.query(
    `INSERT INTO entry_search_index_documents (
       build_generation, entry_id, base_revision_id, content_snapshot_id, content_kind,
       source_hash, tag_ids_json, title_text, author_text, feed_title_text,
       summary_text, body_text, tags_text, title_tokens, author_tokens,
       feed_title_tokens, summary_tokens, body_tokens, tags_tokens
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
}

function insertManifestProjection(
  insert: ReturnType<typeof createManifestInsert>,
  claim: AdvancedSearchBuildClaim,
  projection: AdvancedSearchSourceProjection,
): void {
  insert.run(
    claim.buildGeneration,
    projection.entryId,
    projection.baseRevisionId,
    projection.contentSnapshotId,
    projection.contentKind,
    projection.sourceHash,
    JSON.stringify(projection.tagIds),
    projection.titleText,
    projection.authorText,
    projection.feedTitleText,
    projection.summaryText,
    projection.bodyText,
    projection.tagsText,
    projection.titleTokens,
    projection.authorTokens,
    projection.feedTitleTokens,
    projection.summaryTokens,
    projection.bodyTokens,
    projection.tagsTokens,
  );
}

function assertLexicalGenerationIntegrity(
  connection: Database,
  claim: AdvancedSearchBuildClaim,
  projections: readonly AdvancedSearchSourceProjection[],
): void {
  const manifests = connection
    .query<StoredManifestRow, string>(
      `SELECT entry_id, source_hash
       FROM entry_search_index_documents
       WHERE build_generation = ?
       ORDER BY entry_id ASC`,
    )
    .all(claim.buildGeneration);
  const ftsRows = connection
    .query<
      {
        entry_id: string;
        title: string;
        author: string;
        feed_title: string;
        summary: string;
        body: string;
        tags: string;
      },
      string
    >(
      `SELECT entry_id, title, author, feed_title, summary, body, tags
       FROM entry_search_lexical_fts
       WHERE build_generation = ?
       ORDER BY entry_id ASC`,
    )
    .all(claim.buildGeneration);
  if (manifests.length !== projections.length || ftsRows.length !== projections.length) {
    throw new Error('Advanced search lexical generation coverage mismatch');
  }
  for (const [index, projection] of projections.entries()) {
    const manifest = manifests[index];
    const fts = ftsRows[index];
    if (
      manifest?.entry_id !== projection.entryId ||
      manifest.source_hash !== projection.sourceHash ||
      fts?.entry_id !== projection.entryId ||
      fts.title !== projection.titleTokens ||
      fts.author !== projection.authorTokens ||
      fts.feed_title !== projection.feedTitleTokens ||
      fts.summary !== projection.summaryTokens ||
      fts.body !== projection.bodyTokens ||
      fts.tags !== projection.tagsTokens
    ) {
      throw new Error(`Advanced search lexical generation integrity mismatch: ${projection.entryId}`);
    }
  }
}

async function prepareSemanticChunks(
  connection: Database,
  claim: AdvancedSearchBuildClaim,
  projections: readonly AdvancedSearchSourceProjection[],
  runtime: LocalEmbeddingRuntime,
): Promise<{ chunks: PreparedChunk[]; reusedEmbeddingEntryCount: number }> {
  const reusable = readReusableChunks(connection, claim.previousSemanticGeneration);
  const chunks: PreparedChunk[] = [];
  let reusedEmbeddingEntryCount = 0;
  for (const projection of projections) {
    const descriptors = createAdvancedSearchChunkDescriptors(projection, runtime);
    const prior = reusable.get(projection.entryId);
    if (prior?.sourceHash === projection.sourceHash) {
      assertReusableChunks(projection, descriptors, prior.chunks);
      chunks.push(...prior.chunks.map(mapStoredChunk));
      reusedEmbeddingEntryCount += 1;
      continue;
    }
    for (const descriptor of descriptors) {
      const embedding = await runtime.embedDocument(descriptor.chunkText);
      chunks.push({
        ...descriptor,
        modelId: ADVANCED_SEARCH_MODEL_ID,
        modelRevision: ADVANCED_SEARCH_MODEL_REVISION,
        configHash: ADVANCED_SEARCH_CONFIG_HASH,
        embedding: embeddingToBlob(embedding),
      });
    }
  }
  return { chunks, reusedEmbeddingEntryCount };
}

function assertReusableChunks(
  projection: AdvancedSearchSourceProjection,
  descriptors: ReturnType<typeof createAdvancedSearchChunkDescriptors>,
  chunks: readonly StoredChunkRow[],
): void {
  if (chunks.length !== descriptors.length) {
    throw new Error(`Advanced search reusable embedding coverage mismatch: ${projection.entryId}`);
  }
  for (const [index, descriptor] of descriptors.entries()) {
    const chunk = chunks[index];
    const embedding = embeddingFromBlob(chunk?.embedding ?? new Uint8Array());
    let squaredNorm = 0;
    for (const value of embedding) squaredNorm += value * value;
    if (
      chunk?.chunk_id !== descriptor.chunkId ||
      chunk.entry_id !== descriptor.entryId ||
      chunk.ordinal !== descriptor.ordinal ||
      chunk.base_revision_id !== descriptor.baseRevisionId ||
      chunk.content_snapshot_id !== descriptor.contentSnapshotId ||
      chunk.body_token_start !== descriptor.bodyTokenStart ||
      chunk.body_token_end !== descriptor.bodyTokenEnd ||
      chunk.text_hash !== descriptor.textHash ||
      chunk.excerpt_text !== descriptor.excerptText ||
      chunk.model_id !== ADVANCED_SEARCH_MODEL_ID ||
      chunk.model_revision !== ADVANCED_SEARCH_MODEL_REVISION ||
      chunk.config_hash !== ADVANCED_SEARCH_CONFIG_HASH ||
      Math.abs(Math.sqrt(squaredNorm) - 1) > 1e-4
    ) {
      throw new Error(`Advanced search reusable embedding integrity mismatch: ${projection.entryId}`);
    }
  }
}

function readReusableChunks(
  connection: Database,
  generation: string | null,
): Map<string, { sourceHash: string; chunks: StoredChunkRow[] }> {
  const result = new Map<string, { sourceHash: string; chunks: StoredChunkRow[] }>();
  if (generation === null) return result;
  const manifests = connection
    .query<StoredManifestRow, string>(
      `SELECT entry_id, source_hash
       FROM entry_search_index_documents
       WHERE build_generation = ?`,
    )
    .all(generation);
  const chunks = connection
    .query<StoredChunkRow, string>(
      `SELECT
         chunk_id, entry_id, ordinal, base_revision_id, content_snapshot_id,
         body_token_start, body_token_end, text_hash, excerpt_text,
         model_id, model_revision, config_hash, embedding
       FROM entry_search_embedding_chunks
       WHERE build_generation = ?
       ORDER BY entry_id ASC, ordinal ASC`,
    )
    .all(generation);
  for (const manifest of manifests) {
    result.set(manifest.entry_id, { sourceHash: manifest.source_hash, chunks: [] });
  }
  for (const chunk of chunks) {
    const entry = result.get(chunk.entry_id);
    if (entry === undefined) {
      throw new Error(`Advanced search embedding chunk has no manifest: ${chunk.entry_id}`);
    }
    entry.chunks.push(chunk);
  }
  for (const [entryId, entry] of result) {
    if (entry.chunks.length === 0) {
      throw new Error(`Advanced search manifest has no embedding chunk: ${entryId}`);
    }
  }
  return result;
}

function mapStoredChunk(chunk: StoredChunkRow): PreparedChunk {
  return {
    chunkId: chunk.chunk_id,
    entryId: chunk.entry_id,
    ordinal: chunk.ordinal,
    baseRevisionId: chunk.base_revision_id,
    contentSnapshotId: chunk.content_snapshot_id,
    bodyTokenStart: chunk.body_token_start,
    bodyTokenEnd: chunk.body_token_end,
    textHash: chunk.text_hash,
    excerptText: chunk.excerpt_text,
    modelId: chunk.model_id,
    modelRevision: chunk.model_revision,
    configHash: chunk.config_hash,
    embedding: chunk.embedding,
  };
}

function replaceSemanticGeneration(
  connection: Database,
  claim: AdvancedSearchBuildClaim,
  chunks: readonly PreparedChunk[],
): void {
  connection.transaction(() => {
    connection.query('DELETE FROM entry_search_embedding_chunks WHERE build_generation = ?').run(claim.buildGeneration);
    const insert = connection.query(
      `INSERT INTO entry_search_embedding_chunks (
         build_generation, chunk_id, entry_id, ordinal, base_revision_id,
         content_snapshot_id, body_token_start, body_token_end, text_hash,
         excerpt_text, model_id, model_revision, config_hash, embedding
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const chunk of chunks) {
      insert.run(
        claim.buildGeneration,
        chunk.chunkId,
        chunk.entryId,
        chunk.ordinal,
        chunk.baseRevisionId,
        chunk.contentSnapshotId,
        chunk.bodyTokenStart,
        chunk.bodyTokenEnd,
        chunk.textHash,
        chunk.excerptText,
        chunk.modelId,
        chunk.modelRevision,
        chunk.configHash,
        chunk.embedding,
      );
    }
  })();
}

function assertSemanticGenerationIntegrity(
  connection: Database,
  claim: AdvancedSearchBuildClaim,
  expectedEntryCount: number,
): void {
  const rows = connection
    .query<
      {
        entry_id: string;
        chunk_count: number;
        invalid_blob_count: number;
        invalid_identity_count: number;
      },
      [string, string, string, string]
    >(
      `SELECT
         entry_id,
         COUNT(*) AS chunk_count,
         SUM(CASE WHEN length(embedding) <> 2048 THEN 1 ELSE 0 END) AS invalid_blob_count,
         SUM(
           CASE WHEN model_id <> ? OR model_revision <> ? OR config_hash <> ? THEN 1 ELSE 0 END
         ) AS invalid_identity_count
       FROM entry_search_embedding_chunks
       WHERE build_generation = ?
       GROUP BY entry_id
       ORDER BY entry_id ASC`,
    )
    .all(ADVANCED_SEARCH_MODEL_ID, ADVANCED_SEARCH_MODEL_REVISION, ADVANCED_SEARCH_CONFIG_HASH, claim.buildGeneration);
  if (rows.length !== expectedEntryCount) {
    throw new Error('Advanced search semantic generation coverage mismatch');
  }
  for (const row of rows) {
    if (row.chunk_count < 1 || row.invalid_blob_count !== 0 || row.invalid_identity_count !== 0) {
      throw new Error(`Advanced search semantic generation integrity mismatch: ${row.entry_id}`);
    }
  }
}
