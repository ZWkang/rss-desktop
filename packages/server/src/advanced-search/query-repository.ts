import { createHash } from 'node:crypto';

import type { Database } from 'bun:sqlite';

import {
  advancedSearchCursorPayloadSchema,
  advancedSearchHitSchema,
  advancedSearchStatusSchema,
  assertEntryQueryAllowedForRule,
  canonicalizeEntryQueryV1,
  entryQueryV1Schema,
  type AdvancedSearchCursorPayload,
  type AdvancedSearchErrorCode,
  type AdvancedSearchHit,
  type AdvancedSearchResponse,
  type AdvancedSearchStatus,
  type CanonicalEntryQueryV1,
  type EntryFilterNode,
  type EntryFilterTrace,
  type EntryQueryV1,
  type ReadingScope,
  type SearchField,
} from '@agent-collab/contracts';

import { mapReadingRow, type ReadingRow } from '../db/reading-repository';
import {
  ADVANCED_SEARCH_CONFIG_HASH,
  ADVANCED_SEARCH_MODEL_ID,
  ADVANCED_SEARCH_MODEL_REVISION,
  ADVANCED_SEARCH_RRF_K,
} from './constants';
import {
  createLocalEmbeddingRuntime,
  embeddingFromBlob,
  exactCosineSimilarity,
  type LocalEmbeddingRuntime,
} from './embedding-runtime';
import {
  createAdvancedSearchStableError,
  markAdvancedSearchCapabilityUnavailable,
  readAdvancedSearchIndexState,
  type AdvancedSearchIndexStateRow,
} from './generation-state';
import { createLocalJiebaTokenizer, type LocalJiebaTokenizer } from './lexical-tokenizer';
import { createAdvancedSearchChunkDescriptors } from './semantic-chunks';
import { readAdvancedSearchSourceProjections, type AdvancedSearchSourceProjection } from './source-projection';

type ManifestRow = {
  build_generation: string;
  entry_id: string;
  base_revision_id: string;
  content_snapshot_id: string | null;
  content_kind: AdvancedSearchSourceProjection['contentKind'];
  source_hash: string;
  tag_ids_json: string;
  title_text: string;
  author_text: string;
  feed_title_text: string;
  summary_text: string;
  body_text: string;
  tags_text: string;
  title_tokens: string;
  author_tokens: string;
  feed_title_tokens: string;
  summary_tokens: string;
  body_tokens: string;
  tags_tokens: string;
};

type CandidateRow = ReadingRow &
  ManifestRow & {
    feed_folder_id: string | null;
  };

type LexicalScoreRow = {
  entry_id: string;
  bm25_score: number;
};

type EmbeddingChunkRow = {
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

type Candidate = {
  row: CandidateRow;
  tagIds: string[];
  filterTrace: EntryFilterTrace | null;
};

type LexicalRanking = {
  rank: number;
  bm25: number;
  matchedFields: SearchField[];
  excerpt: string | null;
};

type SemanticRanking = {
  rank: number;
  cosineSimilarity: number;
  bestChunk: {
    chunkId: string;
    ordinal: number;
    excerpt: string;
  };
};

type RankedCandidate = Candidate & {
  score: number | null;
  lexical: LexicalRanking | null;
  semantic: SemanticRanking | null;
};

export type AdvancedSearchRepositoryErrorCode =
  | AdvancedSearchErrorCode
  | 'INVALID_REQUEST'
  | 'ENTRY_NOT_FOUND'
  | 'TAG_NOT_FOUND'
  | 'FEED_NOT_FOUND'
  | 'FOLDER_NOT_FOUND';

export class AdvancedSearchRepositoryError extends Error {
  constructor(
    readonly code: AdvancedSearchRepositoryErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'AdvancedSearchRepositoryError';
  }
}

export type AdvancedSearchRepository = {
  query: (query: EntryQueryV1) => Promise<AdvancedSearchResponse['data']>;
  getStatus: () => AdvancedSearchStatus;
};

export type AdvancedSearchEntryLexicalTrace = {
  matched: boolean;
  bm25: number | null;
  matchedFields: SearchField[];
  excerpt: string | null;
};

export type AdvancedSearchEntryEvaluation = {
  entryId: string;
  query: CanonicalEntryQueryV1;
  matched: boolean;
  lexical: AdvancedSearchEntryLexicalTrace | null;
  filterTrace: EntryFilterTrace | null;
  indexedSource: AdvancedSearchHit['indexedSource'];
};

export type AdvancedSearchEntryEvaluator = {
  evaluate: (input: { entryId: string; query: EntryQueryV1 }) => AdvancedSearchEntryEvaluation;
};

export function createAdvancedSearchRepository(options: {
  connection: Database;
  resourceRoot: string;
  now?: () => number;
}): AdvancedSearchRepository {
  const now = options.now ?? Date.now;
  let embeddingRuntimePromise: Promise<LocalEmbeddingRuntime> | undefined;
  const getEmbeddingRuntime = (): Promise<LocalEmbeddingRuntime> => {
    embeddingRuntimePromise ??= createLocalEmbeddingRuntime(options.resourceRoot).catch((error) => {
      embeddingRuntimePromise = undefined;
      throw error;
    });
    return embeddingRuntimePromise;
  };
  return {
    query: (query) => queryAdvancedSearch(options.connection, options.resourceRoot, getEmbeddingRuntime, now, query),
    getStatus: () => getAdvancedSearchStatus(options.connection),
  };
}

export function createAdvancedSearchEntryEvaluator(options: {
  connection: Database;
  resourceRoot: string;
  now?: () => number;
}): AdvancedSearchEntryEvaluator {
  const now = options.now ?? Date.now;
  return {
    evaluate: ({ entryId, query }) =>
      evaluateAdvancedSearchEntry(options.connection, options.resourceRoot, now, entryId, query),
  };
}

export function getAdvancedSearchStatus(connection: Database): AdvancedSearchStatus {
  const state = readAdvancedSearchIndexState(connection);
  const indexGeneration = createIndexGeneration(state);
  const dirtyEntryCount =
    connection.query<{ count: number }, []>('SELECT COUNT(*) AS count FROM entry_search_dirty_entries').get()?.count ??
    0;
  const lexical = mapCapabilityStatus(state, 'lexical', indexGeneration);
  const semantic = mapCapabilityStatus(state, 'semantic', indexGeneration);
  let hybrid: AdvancedSearchStatus['hybrid'];
  if (lexical.status === 'ready' && semantic.status === 'ready') {
    hybrid = { status: 'ready', generation: indexGeneration, error: null };
  } else if (lexical.status === 'unavailable' || semantic.status === 'unavailable') {
    const error = lexical.error ?? semantic.error;
    hybrid = {
      status: 'unavailable',
      generation: null,
      error: {
        code: 'SEARCH_HYBRID_UNAVAILABLE',
        message: 'Hybrid search requires both local lexical and semantic capabilities',
        requestId: requireStatusError(error).requestId,
      },
    };
  } else if (lexical.status === 'failed' || semantic.status === 'failed') {
    const error = lexical.error ?? semantic.error;
    hybrid = {
      status: 'failed',
      generation: null,
      error: {
        code: 'SEARCH_INDEX_FAILED',
        message: 'Hybrid search index build failed',
        requestId: requireStatusError(error).requestId,
      },
    };
  } else {
    hybrid = { status: 'building', generation: null, error: null };
  }
  return advancedSearchStatusSchema.parse({
    indexGeneration,
    dirtyEntryCount,
    lexical,
    semantic,
    hybrid,
  });
}

function evaluateAdvancedSearchEntry(
  connection: Database,
  resourceRoot: string,
  now: () => number,
  entryId: string,
  query: EntryQueryV1,
): AdvancedSearchEntryEvaluation {
  const canonical = assertEntryQueryAllowedForRule(query);
  const status = getAdvancedSearchStatus(connection);
  assertCapabilityReady(status, 'lexical');
  const state = readAdvancedSearchIndexState(connection);
  const manifestGeneration = requireGeneration(state.active_lexical_build_generation);
  assertFilterIdentities(connection, canonical.filter);

  const lexicalTokenizer =
    canonical.text === null ? null : createRequiredLexicalTokenizer(connection, resourceRoot, now);
  try {
    const projections = readAdvancedSearchSourceProjections(connection, lexicalTokenizer ?? undefined);
    assertManifestIntegrity(connection, manifestGeneration, projections, lexicalTokenizer !== null);
    const candidateRows = readCandidates(connection, manifestGeneration);
    if (candidateRows.length !== projections.length) {
      throw new Error('Advanced search candidate coverage mismatch');
    }
    const row = candidateRows.find((candidate) => candidate.id === entryId);
    if (row === undefined) {
      throw new AdvancedSearchRepositoryError('ENTRY_NOT_FOUND', `Entry not found: ${entryId}`);
    }
    const tagIds = parseCanonicalTagIds(row.tag_ids_json);
    const filterTrace = canonical.filter === null ? null : evaluateFilter(connection, row, canonical.filter);
    const lexical =
      canonical.text === null
        ? null
        : evaluateEntryLexical(
            connection,
            manifestGeneration,
            row,
            canonical.text.value,
            requireTokenizer(lexicalTokenizer),
          );
    return {
      entryId,
      query: canonical,
      matched: (lexical?.matched ?? true) && (filterTrace?.matched ?? true),
      lexical,
      filterTrace,
      indexedSource: {
        baseRevisionId: row.base_revision_id,
        contentSnapshotId: row.content_snapshot_id,
        contentKind: row.content_kind,
        tagIds,
        indexGeneration: status.indexGeneration,
      },
    };
  } catch (error) {
    if (error instanceof AdvancedSearchRepositoryError) throw error;
    throw corruptedIndex(error);
  }
}

async function queryAdvancedSearch(
  connection: Database,
  resourceRoot: string,
  getEmbeddingRuntime: () => Promise<LocalEmbeddingRuntime>,
  now: () => number,
  query: EntryQueryV1,
): Promise<AdvancedSearchResponse['data']> {
  const parsed = entryQueryV1Schema.parse(query);
  const canonical = canonicalizeEntryQueryV1(parsed);
  const status = getAdvancedSearchStatus(connection);
  const mode = canonical.text?.retrieval ?? 'lexical';
  assertCapabilityReady(status, mode);
  const state = readAdvancedSearchIndexState(connection);
  const manifestGeneration =
    mode === 'semantic'
      ? requireGeneration(state.active_semantic_build_generation)
      : requireGeneration(state.active_lexical_build_generation);
  const semanticGeneration =
    mode === 'semantic' || mode === 'hybrid' ? requireGeneration(state.active_semantic_build_generation) : null;
  const queryHash = sha256(
    JSON.stringify({
      queryVersion: canonical.queryVersion,
      text: canonical.text,
      sort: canonical.sort,
      limit: canonical.limit,
    }),
  );
  const filterHash = sha256(JSON.stringify(canonical.filter));
  const cursor =
    parsed.cursor === undefined
      ? null
      : decodeAndValidateCursor(parsed.cursor, queryHash, filterHash, canonical, status.indexGeneration);

  assertFilterIdentities(connection, canonical.filter);

  let lexicalTokenizer: LocalJiebaTokenizer | null = null;
  if (canonical.text?.retrieval === 'lexical' || canonical.text?.retrieval === 'hybrid') {
    lexicalTokenizer = createRequiredLexicalTokenizer(connection, resourceRoot, now);
  }

  let projections: AdvancedSearchSourceProjection[];
  try {
    projections = readAdvancedSearchSourceProjections(connection, lexicalTokenizer ?? undefined);
    assertManifestIntegrity(connection, manifestGeneration, projections, lexicalTokenizer !== null);
  } catch (error) {
    if (error instanceof AdvancedSearchRepositoryError) throw error;
    throw corruptedIndex(error);
  }
  const candidates = readCandidates(connection, manifestGeneration).map((row) => ({
    row,
    tagIds: parseCanonicalTagIds(row.tag_ids_json),
    filterTrace: canonical.filter === null ? null : evaluateFilter(connection, row, canonical.filter),
  }));
  if (candidates.length !== projections.length) {
    throw corruptedIndex(new Error('Advanced search candidate coverage mismatch'));
  }
  const filtered = candidates.filter((candidate) => candidate.filterTrace?.matched ?? true);

  let ranked: RankedCandidate[];
  if (canonical.text === null) {
    if (canonical.sort.kind !== 'created-at') {
      throw new AdvancedSearchRepositoryError('INVALID_REQUEST', 'Filter-only search requires created-at sort');
    }
    ranked = rankFilterOnly(filtered, canonical.sort.direction);
  } else {
    let lexicalRanks = new Map<string, LexicalRanking>();
    if (canonical.text.retrieval === 'lexical' || canonical.text.retrieval === 'hybrid') {
      lexicalRanks = rankLexical(
        connection,
        manifestGeneration,
        filtered,
        canonical.text.value,
        requireTokenizer(lexicalTokenizer),
      );
    }
    let semanticRanks = new Map<string, SemanticRanking>();
    if (canonical.text.retrieval === 'semantic' || canonical.text.retrieval === 'hybrid') {
      let runtime: LocalEmbeddingRuntime;
      try {
        runtime = await getEmbeddingRuntime();
      } catch (error) {
        markAdvancedSearchCapabilityUnavailable(
          connection,
          'semantic',
          createAdvancedSearchStableError(
            'SEARCH_SEMANTIC_UNAVAILABLE',
            'Local semantic search resources are unavailable',
          ),
          now(),
        );
        throw new AdvancedSearchRepositoryError(
          'SEARCH_SEMANTIC_UNAVAILABLE',
          'Local semantic search resources are unavailable',
          { cause: error },
        );
      }
      try {
        semanticRanks = await rankSemantic(
          connection,
          requireGeneration(semanticGeneration),
          filtered,
          candidates,
          canonical.text.value,
          runtime,
        );
      } catch (error) {
        if (error instanceof AdvancedSearchRepositoryError) throw error;
        throw corruptedIndex(error);
      }
    }
    ranked = combineRankings(filtered, canonical.text.retrieval, lexicalRanks, semanticRanks);
  }
  const cursorOffset = validateCursorPosition(ranked, cursor);
  const page = ranked.slice(cursorOffset, cursorOffset + canonical.limit);
  const hasMore = cursorOffset + canonical.limit < ranked.length;
  const hits = page.map((candidate, pageIndex) =>
    mapSearchHit(candidate, cursorOffset + pageIndex + 1, status.indexGeneration),
  );
  const lastHit = hits.at(-1);
  return {
    query: canonical,
    queryHash,
    filterHash,
    indexGeneration: status.indexGeneration,
    hits,
    nextCursor:
      hasMore && lastHit !== undefined
        ? encodeCursor({
            version: 1,
            queryHash,
            filterHash,
            sort: canonical.sort,
            indexGeneration: status.indexGeneration,
            lastRank: lastHit.ranking.overallRank,
            lastEntryId: lastHit.entry.entry.id,
          })
        : null,
  };
}

function createIndexGeneration(state: AdvancedSearchIndexStateRow): string {
  return sha256(
    JSON.stringify({
      factRevision: state.fact_revision,
      documentRevision: state.document_revision,
      activeLexicalBuild: state.active_lexical_build_generation,
      activeSemanticBuild: state.active_semantic_build_generation,
      configHash: state.config_hash,
    }),
  );
}

function mapCapabilityStatus(
  state: AdvancedSearchIndexStateRow,
  capability: 'lexical' | 'semantic',
  indexGeneration: string,
): AdvancedSearchStatus['lexical'] {
  const rawStatus = state[`${capability}_status`];
  const activeGeneration = state[`active_${capability}_build_generation`];
  const activeDocumentRevision = state[`active_${capability}_document_revision`];
  if (rawStatus === 'ready') {
    if (activeGeneration === null || activeDocumentRevision !== state.document_revision) {
      throw corruptedIndex(new Error(`Advanced search ${capability} ready state is stale`));
    }
    return { status: 'ready', generation: indexGeneration, error: null };
  }
  if (rawStatus === 'building') return { status: 'building', generation: null, error: null };
  const error = {
    code: requireString(state[`${capability}_error_code`]),
    message: requireString(state[`${capability}_error_message`]),
    requestId: requireString(state[`${capability}_error_request_id`]),
  };
  return { status: rawStatus, generation: null, error };
}

function assertCapabilityReady(status: AdvancedSearchStatus, mode: 'lexical' | 'semantic' | 'hybrid'): void {
  const capability = status[mode];
  if (capability.status === 'ready') return;
  if (capability.status === 'building') {
    throw new AdvancedSearchRepositoryError('SEARCH_INDEX_BUILDING', 'Advanced search index is building');
  }
  if (capability.status === 'failed') {
    throw new AdvancedSearchRepositoryError('SEARCH_INDEX_FAILED', 'Advanced search index build failed');
  }
  const code =
    mode === 'lexical'
      ? 'SEARCH_LEXICAL_UNAVAILABLE'
      : mode === 'semantic'
        ? 'SEARCH_SEMANTIC_UNAVAILABLE'
        : 'SEARCH_HYBRID_UNAVAILABLE';
  throw new AdvancedSearchRepositoryError(code, capability.error?.message ?? 'Advanced search is unavailable');
}

function assertManifestIntegrity(
  connection: Database,
  generation: string,
  projections: readonly AdvancedSearchSourceProjection[],
  validateLexical: boolean,
): void {
  const entryCount = connection.query<{ count: number }, []>('SELECT COUNT(*) AS count FROM entries').get()?.count ?? 0;
  if (entryCount !== projections.length) {
    throw new Error('Advanced search current revision coverage mismatch');
  }
  const manifests = connection
    .query<ManifestRow, string>(
      `SELECT *
       FROM entry_search_index_documents
       WHERE build_generation = ?
       ORDER BY entry_id ASC`,
    )
    .all(generation);
  if (manifests.length !== projections.length) {
    throw new Error('Advanced search manifest coverage mismatch');
  }
  for (const [index, projection] of projections.entries()) {
    const manifest = manifests[index];
    if (
      manifest?.entry_id !== projection.entryId ||
      manifest.base_revision_id !== projection.baseRevisionId ||
      manifest.content_snapshot_id !== projection.contentSnapshotId ||
      manifest.content_kind !== projection.contentKind ||
      manifest.source_hash !== projection.sourceHash ||
      manifest.tag_ids_json !== JSON.stringify(projection.tagIds) ||
      manifest.title_text !== projection.titleText ||
      manifest.author_text !== projection.authorText ||
      manifest.feed_title_text !== projection.feedTitleText ||
      manifest.summary_text !== projection.summaryText ||
      manifest.body_text !== projection.bodyText ||
      manifest.tags_text !== projection.tagsText
    ) {
      throw new Error(`Advanced search manifest identity mismatch: ${projection.entryId}`);
    }
    if (
      validateLexical &&
      (manifest.title_tokens !== projection.titleTokens ||
        manifest.author_tokens !== projection.authorTokens ||
        manifest.feed_title_tokens !== projection.feedTitleTokens ||
        manifest.summary_tokens !== projection.summaryTokens ||
        manifest.body_tokens !== projection.bodyTokens ||
        manifest.tags_tokens !== projection.tagsTokens)
    ) {
      throw new Error(`Advanced search lexical manifest mismatch: ${projection.entryId}`);
    }
  }
  if (validateLexical) assertFtsIntegrity(connection, generation, projections);
}

function assertFtsIntegrity(
  connection: Database,
  generation: string,
  projections: readonly AdvancedSearchSourceProjection[],
): void {
  const rows = connection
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
    .all(generation);
  if (rows.length !== projections.length) throw new Error('Advanced search FTS coverage mismatch');
  for (const [index, projection] of projections.entries()) {
    const row = rows[index];
    if (
      row?.entry_id !== projection.entryId ||
      row.title !== projection.titleTokens ||
      row.author !== projection.authorTokens ||
      row.feed_title !== projection.feedTitleTokens ||
      row.summary !== projection.summaryTokens ||
      row.body !== projection.bodyTokens ||
      row.tags !== projection.tagsTokens
    ) {
      throw new Error(`Advanced search FTS identity mismatch: ${projection.entryId}`);
    }
  }
}

function readCandidates(connection: Database, generation: string): CandidateRow[] {
  return connection
    .query<CandidateRow, string>(
      `SELECT
         entries.*,
         reading.entry_id AS state_entry_id,
         reading.read_at_ms,
         reading.starred_at_ms,
         reading.saved_for_later_at_ms,
         reading.archived_at_ms,
         entries.created_at_ms AS sort_at_ms,
         feeds.folder_id AS feed_folder_id,
         manifests.*
       FROM entries
       JOIN feeds ON feeds.id = entries.feed_id
       JOIN entry_reading_states AS reading ON reading.entry_id = entries.id
       JOIN entry_search_index_documents AS manifests
         ON manifests.entry_id = entries.id
        AND manifests.build_generation = ?
       ORDER BY entries.id ASC`,
    )
    .all(generation);
}

function rankLexical(
  connection: Database,
  generation: string,
  candidates: readonly Candidate[],
  text: string,
  tokenizer: LocalJiebaTokenizer,
): Map<string, LexicalRanking> {
  const { expression, queryTokens } = createLexicalExpression(tokenizer, text);
  if (queryTokens.length === 0 || candidates.length === 0) return new Map();
  const candidateIds = new Set(candidates.map((candidate) => candidate.row.id));
  const candidateById = new Map(candidates.map((candidate) => [candidate.row.id, candidate]));
  const scores = readLexicalScores(connection, generation, expression, null)
    .filter((row) => candidateIds.has(row.entry_id))
    .toSorted((left, right) => {
      const scoreOrder = left.bm25_score - right.bm25_score;
      if (scoreOrder !== 0) return scoreOrder;
      const leftCandidate = requireCandidate(candidateById.get(left.entry_id));
      const rightCandidate = requireCandidate(candidateById.get(right.entry_id));
      return compareCreatedDesc(leftCandidate, rightCandidate);
    });
  return new Map(
    scores.map((score, index) => {
      const candidate = requireCandidate(candidateById.get(score.entry_id));
      const matchedFields = findMatchedFields(candidate.row, queryTokens);
      return [
        score.entry_id,
        {
          rank: index + 1,
          bm25: score.bm25_score,
          matchedFields,
          excerpt: findLexicalExcerpt(candidate.row, matchedFields),
        },
      ];
    }),
  );
}

function evaluateEntryLexical(
  connection: Database,
  generation: string,
  row: CandidateRow,
  text: string,
  tokenizer: LocalJiebaTokenizer,
): AdvancedSearchEntryLexicalTrace {
  const { expression, queryTokens } = createLexicalExpression(tokenizer, text);
  const score = queryTokens.length === 0 ? undefined : readLexicalScores(connection, generation, expression, row.id)[0];
  if (score === undefined) {
    return { matched: false, bm25: null, matchedFields: [], excerpt: null };
  }
  const matchedFields = findMatchedFields(row, queryTokens);
  return {
    matched: true,
    bm25: score.bm25_score,
    matchedFields,
    excerpt: findLexicalExcerpt(row, matchedFields),
  };
}

function createLexicalExpression(
  tokenizer: LocalJiebaTokenizer,
  text: string,
): { queryTokens: string[]; expression: string } {
  const queryTokens = tokenizer.tokenize(text);
  return {
    queryTokens,
    expression: queryTokens.map(quoteFtsToken).join(' AND '),
  };
}

function createRequiredLexicalTokenizer(
  connection: Database,
  resourceRoot: string,
  now: () => number,
): LocalJiebaTokenizer {
  try {
    return createLocalJiebaTokenizer(resourceRoot);
  } catch (error) {
    markAdvancedSearchCapabilityUnavailable(
      connection,
      'lexical',
      createAdvancedSearchStableError('SEARCH_LEXICAL_UNAVAILABLE', 'Local lexical search resources are unavailable'),
      now(),
    );
    throw new AdvancedSearchRepositoryError(
      'SEARCH_LEXICAL_UNAVAILABLE',
      'Local lexical search resources are unavailable',
      { cause: error },
    );
  }
}

function readLexicalScores(
  connection: Database,
  generation: string,
  expression: string,
  entryId: string | null,
): LexicalScoreRow[] {
  return connection
    .query<LexicalScoreRow, { $entryId: string | null; $expression: string; $generation: string }>(
      `SELECT
         entry_id,
         bm25(entry_search_lexical_fts, 0, 0, 8, 4, 3, 2, 1, 2) AS bm25_score
       FROM entry_search_lexical_fts
       WHERE build_generation = $generation
         AND ($entryId IS NULL OR entry_id = $entryId)
         AND entry_search_lexical_fts MATCH $expression`,
    )
    .all({ $entryId: entryId, $expression: expression, $generation: generation });
}

async function rankSemantic(
  connection: Database,
  generation: string,
  candidates: readonly Candidate[],
  generationCandidates: readonly Candidate[],
  text: string,
  runtime: LocalEmbeddingRuntime,
): Promise<Map<string, SemanticRanking>> {
  const candidateIds = new Set(candidates.map((candidate) => candidate.row.id));
  const candidateById = new Map(candidates.map((candidate) => [candidate.row.id, candidate]));
  const rows = connection
    .query<EmbeddingChunkRow, string>(
      `SELECT
         chunk_id, entry_id, ordinal, base_revision_id, content_snapshot_id,
         body_token_start, body_token_end, text_hash, excerpt_text,
         model_id, model_revision, config_hash, embedding
       FROM entry_search_embedding_chunks
       WHERE build_generation = ?
       ORDER BY entry_id ASC, ordinal ASC`,
    )
    .all(generation);
  assertSemanticIntegrity(rows, generationCandidates, generation, runtime);
  const queryEmbedding = await runtime.embedQuery(text);
  if (runtime.networkRequestCount() !== 0) {
    throw new AdvancedSearchRepositoryError(
      'SEARCH_SEMANTIC_UNAVAILABLE',
      'Local semantic search attempted a network request',
    );
  }
  const bestByEntry = new Map<
    string,
    { cosineSimilarity: number; chunkId: string; ordinal: number; excerpt: string }
  >();
  for (const row of rows) {
    if (!candidateIds.has(row.entry_id)) continue;
    const cosineSimilarity = exactCosineSimilarity(queryEmbedding, embeddingFromBlob(row.embedding));
    const prior = bestByEntry.get(row.entry_id);
    if (
      prior === undefined ||
      cosineSimilarity > prior.cosineSimilarity ||
      (cosineSimilarity === prior.cosineSimilarity && row.ordinal < prior.ordinal)
    ) {
      bestByEntry.set(row.entry_id, {
        cosineSimilarity,
        chunkId: row.chunk_id,
        ordinal: row.ordinal,
        excerpt: row.excerpt_text,
      });
    }
  }
  const ordered = [...bestByEntry.entries()].toSorted(([leftId, left], [rightId, right]) => {
    const scoreOrder = right.cosineSimilarity - left.cosineSimilarity;
    if (scoreOrder !== 0) return scoreOrder;
    return compareCreatedDesc(
      requireCandidate(candidateById.get(leftId)),
      requireCandidate(candidateById.get(rightId)),
    );
  });
  return new Map(
    ordered.map(([entryId, best], index) => [
      entryId,
      {
        rank: index + 1,
        cosineSimilarity: best.cosineSimilarity,
        bestChunk: {
          chunkId: best.chunkId,
          ordinal: best.ordinal,
          excerpt: best.excerpt,
        },
      },
    ]),
  );
}

function assertSemanticIntegrity(
  rows: readonly EmbeddingChunkRow[],
  candidates: readonly Candidate[],
  generation: string,
  runtime: Pick<LocalEmbeddingRuntime, 'tokenize' | 'decode'>,
): void {
  const byEntry = new Map<string, EmbeddingChunkRow[]>();
  for (const row of rows) {
    if (
      row.model_id !== ADVANCED_SEARCH_MODEL_ID ||
      row.model_revision !== ADVANCED_SEARCH_MODEL_REVISION ||
      row.config_hash !== ADVANCED_SEARCH_CONFIG_HASH ||
      !/^[0-9a-f]{64}$/u.test(row.text_hash)
    ) {
      throw new Error(`Advanced search semantic identity mismatch: ${row.entry_id}`);
    }
    const vector = embeddingFromBlob(row.embedding);
    let squaredNorm = 0;
    for (const value of vector) squaredNorm += value * value;
    if (Math.abs(Math.sqrt(squaredNorm) - 1) > 1e-4) {
      throw new Error(`Advanced search semantic embedding norm mismatch: ${row.entry_id}`);
    }
    const expectedChunkId = sha256(
      JSON.stringify({
        entryId: row.entry_id,
        baseRevisionId: row.base_revision_id,
        contentSnapshotId: row.content_snapshot_id,
        ordinal: row.ordinal,
        textHash: row.text_hash,
        modelRevision: ADVANCED_SEARCH_MODEL_REVISION,
        configHash: ADVANCED_SEARCH_CONFIG_HASH,
      }),
    );
    if (row.chunk_id !== expectedChunkId) {
      throw new Error(`Advanced search semantic chunk identity mismatch: ${row.entry_id}`);
    }
    const entryRows = byEntry.get(row.entry_id) ?? [];
    entryRows.push(row);
    byEntry.set(row.entry_id, entryRows);
  }
  for (const candidate of candidates) {
    const entryRows = byEntry.get(candidate.row.id);
    if (entryRows === undefined || entryRows.length === 0) {
      throw new Error(`Advanced search semantic coverage mismatch: ${candidate.row.id}`);
    }
    const descriptors = createAdvancedSearchChunkDescriptors(
      {
        entryId: candidate.row.id,
        baseRevisionId: candidate.row.base_revision_id,
        contentSnapshotId: candidate.row.content_snapshot_id,
        titleText: candidate.row.title_text,
        authorText: candidate.row.author_text,
        feedTitleText: candidate.row.feed_title_text,
        bodyText: candidate.row.body_text,
        tagsText: candidate.row.tags_text,
      },
      runtime,
    );
    if (entryRows.length !== descriptors.length) {
      throw new Error(`Advanced search semantic chunk coverage mismatch: ${candidate.row.id}`);
    }
    for (const [ordinal, row] of entryRows.entries()) {
      const descriptor = descriptors[ordinal];
      if (descriptor === undefined) {
        throw new Error(`Advanced search semantic descriptor coverage mismatch: ${candidate.row.id}`);
      }
      if (
        row.ordinal !== ordinal ||
        row.base_revision_id !== candidate.row.base_revision_id ||
        row.content_snapshot_id !== candidate.row.content_snapshot_id ||
        row.body_token_start !== descriptor.bodyTokenStart ||
        row.body_token_end !== descriptor.bodyTokenEnd ||
        row.text_hash !== descriptor.textHash ||
        row.chunk_id !== descriptor.chunkId ||
        row.excerpt_text !== descriptor.excerptText
      ) {
        throw new Error(`Advanced search semantic provenance mismatch: ${candidate.row.id}`);
      }
    }
  }
  if ([...byEntry.keys()].some((entryId) => !candidates.some((candidate) => candidate.row.id === entryId))) {
    throw new Error(`Advanced search semantic orphan detected: ${generation}`);
  }
}

function combineRankings(
  candidates: readonly Candidate[],
  retrieval: 'lexical' | 'semantic' | 'hybrid',
  lexical: ReadonlyMap<string, LexicalRanking>,
  semantic: ReadonlyMap<string, SemanticRanking>,
): RankedCandidate[] {
  const ranked = candidates
    .filter((candidate) => {
      if (retrieval === 'lexical') return lexical.has(candidate.row.id);
      if (retrieval === 'semantic') return semantic.has(candidate.row.id);
      return lexical.has(candidate.row.id) || semantic.has(candidate.row.id);
    })
    .map((candidate) => {
      const lexicalRanking = lexical.get(candidate.row.id) ?? null;
      const semanticRanking = semantic.get(candidate.row.id) ?? null;
      const score =
        retrieval === 'lexical'
          ? -requireLexicalRanking(lexicalRanking).bm25
          : retrieval === 'semantic'
            ? requireSemanticRanking(semanticRanking).cosineSimilarity
            : (lexicalRanking === null ? 0 : 1 / (ADVANCED_SEARCH_RRF_K + lexicalRanking.rank)) +
              (semanticRanking === null ? 0 : 1 / (ADVANCED_SEARCH_RRF_K + semanticRanking.rank));
      return { ...candidate, score, lexical: lexicalRanking, semantic: semanticRanking };
    });
  return ranked.toSorted((left, right) => {
    const scoreOrder = requireFiniteScore(right.score) - requireFiniteScore(left.score);
    if (scoreOrder !== 0) return scoreOrder;
    const lexicalOrder = compareNullableRank(left.lexical?.rank, right.lexical?.rank);
    if (lexicalOrder !== 0) return lexicalOrder;
    const semanticOrder = compareNullableRank(left.semantic?.rank, right.semantic?.rank);
    if (semanticOrder !== 0) return semanticOrder;
    return compareCreatedDesc(left, right);
  });
}

function rankFilterOnly(candidates: readonly Candidate[], direction: 'asc' | 'desc'): RankedCandidate[] {
  return candidates
    .map((candidate) => ({ ...candidate, score: null, lexical: null, semantic: null }))
    .toSorted((left, right) => {
      const createdOrder = left.row.created_at_ms - right.row.created_at_ms;
      if (createdOrder !== 0) return direction === 'asc' ? createdOrder : -createdOrder;
      const idOrder = codeUnitCompare(left.row.id, right.row.id);
      return direction === 'asc' ? idOrder : -idOrder;
    });
}

function mapSearchHit(candidate: RankedCandidate, overallRank: number, indexGeneration: string): AdvancedSearchHit {
  return advancedSearchHitSchema.parse({
    entry: mapReadingRow(candidate.row),
    ranking: {
      overallRank,
      score: candidate.score,
      lexical: candidate.lexical,
      semantic: candidate.semantic,
    },
    indexedSource: {
      baseRevisionId: candidate.row.base_revision_id,
      contentSnapshotId: candidate.row.content_snapshot_id,
      contentKind: candidate.row.content_kind,
      tagIds: candidate.tagIds,
      indexGeneration,
    },
    filterTrace: candidate.filterTrace,
  });
}

function evaluateFilter(connection: Database, row: CandidateRow, node: EntryFilterNode): EntryFilterTrace {
  if (node.type === 'scope') {
    const matched = matchesScope(connection, row, node.scope);
    return { type: 'scope', matched, scope: node.scope };
  }
  if (node.type === 'tags-all') {
    const currentTagIds = parseCanonicalTagIds(row.tag_ids_json);
    const matchedTagIds = node.tagIds.filter((tagId) => currentTagIds.includes(tagId));
    return {
      type: 'tags-all',
      matched: matchedTagIds.length === node.tagIds.length,
      tagIds: node.tagIds,
      matchedTagIds,
    };
  }
  if (node.type === 'not') {
    const child = evaluateFilter(connection, row, node.child);
    return { type: 'not', matched: !child.matched, child };
  }
  const children = node.children.map((child) => evaluateFilter(connection, row, child));
  return {
    type: node.type,
    matched: node.type === 'all' ? children.every((child) => child.matched) : children.some((child) => child.matched),
    children,
  };
}

function matchesScope(connection: Database, row: CandidateRow, scope: ReadingScope): boolean {
  switch (scope.kind) {
    case 'inbox':
      return row.archived_at_ms === null;
    case 'unread':
      return row.read_at_ms === null && row.archived_at_ms === null;
    case 'favorite':
      return row.starred_at_ms !== null;
    case 'later':
      return row.saved_for_later_at_ms !== null && row.archived_at_ms === null;
    case 'archive':
      return row.archived_at_ms !== null;
    case 'feed':
      return row.feed_id === scope.feedId && row.archived_at_ms === null;
    case 'folder':
      return (
        row.archived_at_ms === null &&
        row.feed_folder_id !== null &&
        folderContains(connection, scope.folderId, row.feed_folder_id)
      );
  }
}

function assertFilterIdentities(connection: Database, filter: EntryFilterNode | null): void {
  if (filter === null) return;
  if (filter.type === 'tags-all') {
    for (const tagId of filter.tagIds) {
      if (connection.query<{ id: string }, string>('SELECT id FROM tags WHERE id = ?').get(tagId) === null) {
        throw new AdvancedSearchRepositoryError('TAG_NOT_FOUND', `Tag not found: ${tagId}`);
      }
    }
    return;
  }
  if (filter.type === 'scope') {
    if (
      filter.scope.kind === 'feed' &&
      connection.query<{ id: string }, string>('SELECT id FROM feeds WHERE id = ?').get(filter.scope.feedId) === null
    ) {
      throw new AdvancedSearchRepositoryError('FEED_NOT_FOUND', `Feed not found: ${filter.scope.feedId}`);
    }
    if (
      filter.scope.kind === 'folder' &&
      connection.query<{ id: string }, string>('SELECT id FROM folders WHERE id = ?').get(filter.scope.folderId) ===
        null
    ) {
      throw new AdvancedSearchRepositoryError('FOLDER_NOT_FOUND', `Folder not found: ${filter.scope.folderId}`);
    }
    return;
  }
  if (filter.type === 'not') {
    assertFilterIdentities(connection, filter.child);
    return;
  }
  for (const child of filter.children) assertFilterIdentities(connection, child);
}

function folderContains(connection: Database, rootFolderId: string, candidateFolderId: string): boolean {
  return (
    connection
      .query<{ found: number }, [string, string]>(
        `WITH RECURSIVE folder_scope(id) AS (
           SELECT id FROM folders WHERE id = ?
           UNION ALL
           SELECT folders.id
           FROM folders
           JOIN folder_scope ON folders.parent_id = folder_scope.id
         )
         SELECT EXISTS(SELECT 1 FROM folder_scope WHERE id = ?) AS found`,
      )
      .get(rootFolderId, candidateFolderId)?.found === 1
  );
}

function findMatchedFields(row: CandidateRow, queryTokens: readonly string[]): SearchField[] {
  const fields: Array<[SearchField, string]> = [
    ['title', row.title_tokens],
    ['author', row.author_tokens],
    ['feed-title', row.feed_title_tokens],
    ['summary', row.summary_tokens],
    ['body', row.body_tokens],
    ['tags', row.tags_tokens],
  ];
  const matched = fields
    .filter(([, value]) => {
      const fieldTokens = new Set(value.split(' ').filter(Boolean));
      return queryTokens.some((token) => fieldTokens.has(token));
    })
    .map(([field]) => field);
  if (matched.length === 0) {
    throw new Error(`Advanced search FTS match has no matched field: ${row.id}`);
  }
  return matched;
}

function findLexicalExcerpt(row: CandidateRow, fields: readonly SearchField[]): string | null {
  for (const field of fields) {
    const text =
      field === 'title'
        ? row.title_text
        : field === 'author'
          ? row.author_text
          : field === 'feed-title'
            ? row.feed_title_text
            : field === 'summary'
              ? row.summary_text
              : field === 'body'
                ? row.body_text
                : row.tags_text;
    if (text.length > 0) return [...text].slice(0, 240).join('');
  }
  return null;
}

function decodeAndValidateCursor(
  value: string,
  queryHash: string,
  filterHash: string,
  query: CanonicalEntryQueryV1,
  indexGeneration: string,
): AdvancedSearchCursorPayload {
  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
  } catch (error) {
    throw new AdvancedSearchRepositoryError('INVALID_REQUEST', 'Invalid advanced search cursor', { cause: error });
  }
  const parsed = advancedSearchCursorPayloadSchema.safeParse(decoded);
  if (!parsed.success) {
    throw new AdvancedSearchRepositoryError('INVALID_REQUEST', 'Invalid advanced search cursor', {
      cause: parsed.error,
    });
  }
  if (
    parsed.data.queryHash !== queryHash ||
    parsed.data.filterHash !== filterHash ||
    JSON.stringify(parsed.data.sort) !== JSON.stringify(query.sort)
  ) {
    throw new AdvancedSearchRepositoryError('INVALID_REQUEST', 'Advanced search cursor does not match the query');
  }
  if (parsed.data.indexGeneration !== indexGeneration) {
    throw new AdvancedSearchRepositoryError('SEARCH_CURSOR_STALE', 'Advanced search cursor is stale');
  }
  return parsed.data;
}

function validateCursorPosition(
  ranked: readonly RankedCandidate[],
  cursor: AdvancedSearchCursorPayload | null,
): number {
  if (cursor === null) return 0;
  const expected = ranked[cursor.lastRank - 1];
  if (expected?.row.id !== cursor.lastEntryId) {
    throw new AdvancedSearchRepositoryError('SEARCH_CURSOR_STALE', 'Advanced search cursor rank is stale');
  }
  return cursor.lastRank;
}

function encodeCursor(cursor: AdvancedSearchCursorPayload): string {
  return Buffer.from(JSON.stringify(advancedSearchCursorPayloadSchema.parse(cursor)), 'utf8').toString('base64url');
}

function parseCanonicalTagIds(value: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch (error) {
    throw new Error('Advanced search manifest Tag ids are invalid JSON', { cause: error });
  }
  if (
    !Array.isArray(parsed) ||
    !parsed.every((item) => typeof item === 'string' && item.length > 0) ||
    parsed.some((item, index) => index > 0 && parsed[index - 1] >= item)
  ) {
    throw new Error('Advanced search manifest Tag ids are not canonical');
  }
  return parsed;
}

function quoteFtsToken(token: string): string {
  return `"${token.replaceAll('"', '""')}"`;
}

function compareCreatedDesc(left: Candidate, right: Candidate): number {
  const createdOrder = right.row.created_at_ms - left.row.created_at_ms;
  return createdOrder !== 0 ? createdOrder : -codeUnitCompare(left.row.id, right.row.id);
}

function compareNullableRank(left: number | undefined, right: number | undefined): number {
  if (left === undefined) return right === undefined ? 0 : 1;
  if (right === undefined) return -1;
  return left - right;
}

function codeUnitCompare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function requireString(value: string | null): string {
  if (value === null || value.length === 0) throw corruptedIndex(new Error('Advanced search state error is missing'));
  return value;
}

function requireGeneration(value: string | null): string {
  if (value === null) throw corruptedIndex(new Error('Advanced search active generation is missing'));
  return value;
}

function requireStatusError(
  value: AdvancedSearchStatus['lexical']['error'],
): NonNullable<AdvancedSearchStatus['lexical']['error']> {
  if (value === null) throw corruptedIndex(new Error('Advanced search capability error is missing'));
  return value;
}

function requireCandidate(value: Candidate | undefined): Candidate {
  if (value === undefined) throw new Error('Advanced search ranking candidate is missing');
  return value;
}

function requireTokenizer(value: LocalJiebaTokenizer | null): LocalJiebaTokenizer {
  if (value === null) throw new Error('Advanced search lexical tokenizer is missing');
  return value;
}

function requireLexicalRanking(value: LexicalRanking | null): LexicalRanking {
  if (value === null) throw new Error('Advanced search lexical ranking is missing');
  return value;
}

function requireSemanticRanking(value: SemanticRanking | null): SemanticRanking {
  if (value === null) throw new Error('Advanced search semantic ranking is missing');
  return value;
}

function requireFiniteScore(value: number | null): number {
  if (value === null || !Number.isFinite(value)) throw new Error('Advanced search ranking score is invalid');
  return value;
}

function corruptedIndex(cause: unknown): AdvancedSearchRepositoryError {
  return new AdvancedSearchRepositoryError('SEARCH_INDEX_CORRUPTED', 'Advanced search index is corrupted', {
    cause,
  });
}
