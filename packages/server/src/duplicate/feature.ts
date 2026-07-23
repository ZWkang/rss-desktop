import { createHash } from 'node:crypto';

import { extractSafeHtmlText } from '../search/document';

export const DOCUMENT_NORMALIZATION_VERSION = 'document-v1';
export const FEATURE_VERSION = 'char5-minhash128-v1';
export const CLUSTERING_VERSION = 'complete-link-v1';
export const DUPLICATE_ALGORITHM_VERSION =
  `${DOCUMENT_NORMALIZATION_VERSION}+${FEATURE_VERSION}+${CLUSTERING_VERSION}` as const;

export const MIN_EXACT_CODE_POINTS = 80;
export const MIN_NEAR_CODE_POINTS = 200;
export const MIN_NEAR_SHINGLES = 40;
export const BODY_SHINGLE_WIDTH = 5;
export const TITLE_SHINGLE_WIDTH = 2;
export const MINHASH_SIGNATURE_SIZE = 128;
export const MINHASH_BAND_COUNT = 32;
export const MINHASH_ROWS_PER_BAND = 4;
export const NEAR_JACCARD_THRESHOLD = 0.82;
export const NEAR_CONTAINMENT_THRESHOLD = 0.94;
export const NEAR_LENGTH_RATIO_THRESHOLD = 0.72;
export const TITLE_SUPPORT_THRESHOLD = 0.5;

const FORMAT_CHARACTERS = /\p{Cf}+/gu;
const PUNCTUATION_OR_SYMBOLS = /[\p{P}\p{S}]+/gu;
const CONTENT_SOURCE_RANK = {
  'web-snapshot': 3,
  'feed-text': 2,
  'feed-html': 1,
} as const;

export type DuplicateContentSource = keyof typeof CONTENT_SOURCE_RANK;

export type DuplicateDocumentSelectionInput = {
  confirmedWebText: string | null;
  feedContentText: string | null;
  feedContentHtml: string | null;
};

export type DuplicateFeatureInput = {
  revisionId: string;
  entryId: string;
  title: string;
  body: string;
  contentSource: DuplicateContentSource;
  author: string | null;
  publishedAtMs: number | null;
  createdAtMs: number;
};

export type DuplicateFeature = {
  input: DuplicateFeatureInput;
  normalizationVersion: typeof DOCUMENT_NORMALIZATION_VERSION;
  featureVersion: typeof FEATURE_VERSION;
  normalizedDocument: string;
  normalizedSimilarityText: string;
  normalizedTitle: string;
  normalizedLength: number;
  exactDigest: string | null;
  shingles: ReadonlySet<string>;
  titleShingles: ReadonlySet<string>;
  signature: readonly string[];
  bands: readonly string[];
  contentSourceRank: number;
  metadataCompleteness: number;
  effectivePublishedAtMs: number;
};

export type DuplicateCandidateSource = 'deterministic' | 'vector';

export type DuplicateCandidate = {
  key: string;
  leftRevisionId: string;
  rightRevisionId: string;
  sources: readonly DuplicateCandidateSource[];
};

export type DuplicatePairScore = {
  key: string;
  leftRevisionId: string;
  rightRevisionId: string;
  kind: 'exact' | 'near';
  score: number;
  jaccard: number;
  containment: number;
  lengthRatio: number;
  titleSupport: number;
  candidateSources: readonly DuplicateCandidateSource[];
};

export type DuplicateCluster = {
  groupId: string;
  kind: 'exact' | 'near';
  score: number;
  representativeRevisionId: string;
  representativeTimeMs: number;
  memberRevisionIds: readonly string[];
};

export type BuildDuplicateClustersOptions = {
  vectorCandidatePairs?: readonly (readonly [string, string])[];
  scoredEdges?: readonly DuplicatePairScore[];
};

export function selectDuplicateDocument(
  input: DuplicateDocumentSelectionInput,
): { source: DuplicateContentSource; text: string } | null {
  if (input.confirmedWebText !== null) {
    return { source: 'web-snapshot', text: input.confirmedWebText };
  }
  if (input.feedContentText !== null) {
    return { source: 'feed-text', text: input.feedContentText };
  }
  if (input.feedContentHtml !== null) {
    return { source: 'feed-html', text: extractSafeHtmlText(input.feedContentHtml) };
  }
  return null;
}

export function normalizeDuplicateDocument(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(FORMAT_CHARACTERS, '').replace(/\s+/gu, ' ').trim();
}

export function normalizeDuplicateSimilarityText(value: string): string {
  return normalizeDuplicateDocument(value).replace(PUNCTUATION_OR_SYMBOLS, ' ').replace(/\s+/gu, ' ').trim();
}

export function createCharacterShingles(value: string, width: number): ReadonlySet<string> {
  if (!Number.isInteger(width) || width <= 0) {
    throw new Error('Character shingle width must be a positive integer');
  }
  const codePoints = [...value];
  const shingles = new Set<string>();
  for (let index = 0; index + width <= codePoints.length; index += 1) {
    shingles.add(codePoints.slice(index, index + width).join(''));
  }
  return shingles;
}

export function buildDuplicateFeature(input: DuplicateFeatureInput): DuplicateFeature {
  if (input.revisionId.length === 0 || input.entryId.length === 0) {
    throw new Error('Duplicate feature requires revision and Entry identities');
  }
  if (!Number.isInteger(input.createdAtMs) || input.createdAtMs < 0) {
    throw new Error('Duplicate feature created time must be a non-negative integer');
  }
  if (input.publishedAtMs !== null && (!Number.isInteger(input.publishedAtMs) || input.publishedAtMs < 0)) {
    throw new Error('Duplicate feature published time must be null or a non-negative integer');
  }
  const normalizedDocument = normalizeDuplicateDocument(input.body);
  const normalizedSimilarityText = normalizeDuplicateSimilarityText(input.body);
  const normalizedTitle = normalizeDuplicateSimilarityText(input.title);
  const normalizedLength = [...normalizedDocument].length;
  const similarityLength = [...normalizedSimilarityText].length;
  const shingles =
    similarityLength >= MIN_NEAR_CODE_POINTS
      ? createCharacterShingles(normalizedSimilarityText, BODY_SHINGLE_WIDTH)
      : new Set<string>();
  const nearEligible = shingles.size >= MIN_NEAR_SHINGLES;
  const signature = nearEligible ? createMinHashSignature(shingles) : [];
  return {
    input: Object.freeze({ ...input }),
    normalizationVersion: DOCUMENT_NORMALIZATION_VERSION,
    featureVersion: FEATURE_VERSION,
    normalizedDocument,
    normalizedSimilarityText,
    normalizedTitle,
    normalizedLength,
    exactDigest:
      normalizedLength >= MIN_EXACT_CODE_POINTS
        ? createHash('sha256').update(normalizedDocument, 'utf8').digest('hex')
        : null,
    shingles,
    titleShingles: createCharacterShingles(normalizedTitle, TITLE_SHINGLE_WIDTH),
    signature,
    bands: nearEligible ? createMinHashBands(signature) : [],
    contentSourceRank: CONTENT_SOURCE_RANK[input.contentSource],
    metadataCompleteness:
      Number(normalizeDuplicateDocument(input.author ?? '').length > 0) + Number(input.publishedAtMs !== null),
    effectivePublishedAtMs: input.publishedAtMs ?? input.createdAtMs,
  };
}

export function createMinHashSignature(shingles: ReadonlySet<string>): readonly string[] {
  if (shingles.size === 0) return [];
  const bases = [...shingles].map(hashShingleWords);
  return MINHASH_SEEDS.map((seed, seedIndex) => {
    let minimum = 0xffff_ffff;
    for (const words of bases) {
      const base = words[seedIndex % words.length]!;
      const candidate = mixUint32(base ^ seed);
      if (candidate < minimum) minimum = candidate;
    }
    return minimum.toString(16).padStart(8, '0');
  });
}

export function createMinHashBands(signature: readonly string[]): readonly string[] {
  if (signature.length !== MINHASH_SIGNATURE_SIZE) {
    throw new Error(`MinHash signature must contain ${MINHASH_SIGNATURE_SIZE} rows`);
  }
  return Array.from({ length: MINHASH_BAND_COUNT }, (_, bandIndex) => {
    const start = bandIndex * MINHASH_ROWS_PER_BAND;
    const rows = signature.slice(start, start + MINHASH_ROWS_PER_BAND);
    return createHash('sha256')
      .update(`${bandIndex}\u0000${rows.join('\u0000')}`, 'utf8')
      .digest('hex');
  });
}

export function recallDeterministicCandidates(features: readonly DuplicateFeature[]): DuplicateCandidate[] {
  const candidates = new Map<string, MutableCandidate>();
  const byExactDigest = new Map<string, DuplicateFeature[]>();
  const byBand = new Map<string, DuplicateFeature[]>();

  for (const feature of features) {
    if (feature.exactDigest !== null) appendMapArray(byExactDigest, feature.exactDigest, feature);
    for (const [bandIndex, digest] of feature.bands.entries()) {
      appendMapArray(byBand, `${bandIndex}\u0000${digest}`, feature);
    }
  }
  for (const bucket of [...byExactDigest.values(), ...byBand.values()]) {
    for (let leftIndex = 0; leftIndex < bucket.length; leftIndex += 1) {
      for (let rightIndex = leftIndex + 1; rightIndex < bucket.length; rightIndex += 1) {
        addCandidate(candidates, bucket[leftIndex]!, bucket[rightIndex]!, 'deterministic');
      }
    }
  }
  return [...candidates.values()].sort(compareCandidate).map(freezeCandidate);
}

export function scoreDuplicatePair(
  left: DuplicateFeature,
  right: DuplicateFeature,
  candidateSources: readonly DuplicateCandidateSource[] = ['deterministic'],
): DuplicatePairScore | null {
  if (left.input.entryId === right.input.entryId || left.input.revisionId === right.input.revisionId) return null;
  const [leftRevisionId, rightRevisionId] = sortPair(left.input.revisionId, right.input.revisionId);
  const key = candidateKey(leftRevisionId, rightRevisionId);
  const normalizedCandidateSources = normalizeCandidateSources(candidateSources);
  if (left.exactDigest !== null && left.exactDigest === right.exactDigest) {
    return {
      key,
      leftRevisionId,
      rightRevisionId,
      kind: 'exact',
      score: 1,
      jaccard: 1,
      containment: 1,
      lengthRatio: 1,
      titleSupport: calculateJaccard(left.titleShingles, right.titleShingles),
      candidateSources: normalizedCandidateSources,
    };
  }
  if (left.shingles.size === 0 || right.shingles.size === 0) return null;
  const intersectionSize = calculateIntersectionSize(left.shingles, right.shingles);
  const unionSize = left.shingles.size + right.shingles.size - intersectionSize;
  const jaccard = unionSize === 0 ? 0 : intersectionSize / unionSize;
  const containment = intersectionSize / Math.min(left.shingles.size, right.shingles.size);
  const lengthRatio =
    Math.min(left.normalizedLength, right.normalizedLength) / Math.max(left.normalizedLength, right.normalizedLength);
  const titleSupport = calculateJaccard(left.titleShingles, right.titleShingles);
  const bodyAccepted =
    jaccard >= NEAR_JACCARD_THRESHOLD ||
    (containment >= NEAR_CONTAINMENT_THRESHOLD && lengthRatio >= NEAR_LENGTH_RATIO_THRESHOLD);
  if (titleSupport < TITLE_SUPPORT_THRESHOLD || !bodyAccepted) return null;
  return {
    key,
    leftRevisionId,
    rightRevisionId,
    kind: 'near',
    score: jaccard,
    jaccard,
    containment,
    lengthRatio,
    titleSupport,
    candidateSources: normalizedCandidateSources,
  };
}

export function buildDuplicateClusters(
  features: readonly DuplicateFeature[],
  options: BuildDuplicateClustersOptions = {},
): DuplicateCluster[] {
  const featureByRevision = new Map<string, DuplicateFeature>();
  for (const feature of features) {
    if (featureByRevision.has(feature.input.revisionId)) {
      throw new Error(`Duplicate feature revision identity: ${feature.input.revisionId}`);
    }
    featureByRevision.set(feature.input.revisionId, feature);
  }
  const edges =
    options.scoredEdges === undefined
      ? scoreDuplicateCandidatePairs(features, options.vectorCandidatePairs ?? [])
      : [...options.scoredEdges];
  const edgeByKey = new Map<string, DuplicatePairScore>();
  for (const edge of edges) {
    if (edgeByKey.has(edge.key)) throw new Error(`Duplicate scored edge identity: ${edge.key}`);
    if (!featureByRevision.has(edge.leftRevisionId) || !featureByRevision.has(edge.rightRevisionId)) {
      throw new Error(`Duplicate scored edge references an unknown revision: ${edge.key}`);
    }
    edgeByKey.set(edge.key, edge);
  }

  const clusters = [...featureByRevision.values()]
    .sort((left, right) => compareCodeUnits(left.input.revisionId, right.input.revisionId))
    .map((feature) => [feature]);
  let merged = true;
  while (merged) {
    merged = false;
    clusters.sort(compareFeatureClusters);
    outer: for (let leftIndex = 0; leftIndex < clusters.length; leftIndex += 1) {
      for (let rightIndex = leftIndex + 1; rightIndex < clusters.length; rightIndex += 1) {
        const left = clusters[leftIndex]!;
        const right = clusters[rightIndex]!;
        if (!allCrossPairsQualify(left, right, edgeByKey)) continue;
        clusters[leftIndex] = [...left, ...right].sort((a, b) =>
          compareCodeUnits(a.input.revisionId, b.input.revisionId),
        );
        clusters.splice(rightIndex, 1);
        merged = true;
        break outer;
      }
    }
  }

  return clusters
    .filter((cluster) => cluster.length >= 2)
    .map((cluster) => materializeCluster(cluster, edgeByKey))
    .sort((left, right) => compareCodeUnits(left.groupId, right.groupId));
}

export function scoreDuplicateCandidatePairs(
  features: readonly DuplicateFeature[],
  vectorCandidatePairs: readonly (readonly [string, string])[],
): DuplicatePairScore[] {
  const featureByRevision = new Map(features.map((feature) => [feature.input.revisionId, feature]));
  const candidates = new Map<string, MutableCandidate>();
  for (const candidate of recallDeterministicCandidates(features)) {
    candidates.set(candidate.key, {
      key: candidate.key,
      leftRevisionId: candidate.leftRevisionId,
      rightRevisionId: candidate.rightRevisionId,
      sources: new Set(candidate.sources),
    });
  }
  for (const [leftRevisionId, rightRevisionId] of normalizeDuplicateVectorCandidatePairs(
    features,
    vectorCandidatePairs,
  )) {
    const left = featureByRevision.get(leftRevisionId);
    const right = featureByRevision.get(rightRevisionId);
    if (left === undefined || right === undefined) throw new Error('Normalized vector candidate feature is missing');
    addCandidate(candidates, left, right, 'vector');
  }
  const scores: DuplicatePairScore[] = [];
  for (const candidate of [...candidates.values()].sort(compareCandidate)) {
    const left = featureByRevision.get(candidate.leftRevisionId)!;
    const right = featureByRevision.get(candidate.rightRevisionId)!;
    const score = scoreDuplicatePair(left, right, [...candidate.sources]);
    if (score !== null) scores.push(score);
  }
  return scores;
}

export function normalizeDuplicateVectorCandidatePairs(
  features: readonly DuplicateFeature[],
  vectorCandidatePairs: readonly (readonly [string, string])[],
): readonly (readonly [string, string])[] {
  const featureByRevision = new Map<string, DuplicateFeature>();
  for (const feature of features) {
    if (featureByRevision.has(feature.input.revisionId)) {
      throw new Error(`Duplicate feature revision identity: ${feature.input.revisionId}`);
    }
    featureByRevision.set(feature.input.revisionId, feature);
  }
  const normalized = new Map<string, readonly [string, string]>();
  for (const [leftRevisionId, rightRevisionId] of vectorCandidatePairs) {
    const left = featureByRevision.get(leftRevisionId);
    const right = featureByRevision.get(rightRevisionId);
    if (left === undefined || right === undefined) {
      throw new Error(`Vector candidate references an unknown revision: ${leftRevisionId}, ${rightRevisionId}`);
    }
    if (left.input.entryId === right.input.entryId || leftRevisionId === rightRevisionId) continue;
    const pair = sortPair(leftRevisionId, rightRevisionId);
    normalized.set(candidateKey(pair[0], pair[1]), pair);
  }
  return [...normalized.entries()].sort(([left], [right]) => compareCodeUnits(left, right)).map(([, pair]) => pair);
}

function materializeCluster(
  cluster: readonly DuplicateFeature[],
  edgeByKey: ReadonlyMap<string, DuplicatePairScore>,
): DuplicateCluster {
  const memberRevisionIds = cluster.map((feature) => feature.input.revisionId);
  const pairScores: DuplicatePairScore[] = [];
  for (let leftIndex = 0; leftIndex < cluster.length; leftIndex += 1) {
    for (let rightIndex = leftIndex + 1; rightIndex < cluster.length; rightIndex += 1) {
      pairScores.push(
        edgeByKey.get(candidateKey(cluster[leftIndex]!.input.revisionId, cluster[rightIndex]!.input.revisionId))!,
      );
    }
  }
  const representative = [...cluster].sort(compareRepresentative)[0]!;
  return {
    groupId: createHash('sha256')
      .update(`${CLUSTERING_VERSION}\u0000${memberRevisionIds.join('\u0000')}`, 'utf8')
      .digest('hex'),
    kind: pairScores.every((score) => score.kind === 'exact') ? 'exact' : 'near',
    score: Math.min(...pairScores.map((score) => score.score)),
    representativeRevisionId: representative.input.revisionId,
    representativeTimeMs: representative.effectivePublishedAtMs,
    memberRevisionIds,
  };
}

function compareRepresentative(left: DuplicateFeature, right: DuplicateFeature): number {
  if (left.contentSourceRank !== right.contentSourceRank) return right.contentSourceRank - left.contentSourceRank;
  if (left.normalizedLength !== right.normalizedLength) return right.normalizedLength - left.normalizedLength;
  if (left.metadataCompleteness !== right.metadataCompleteness) {
    return right.metadataCompleteness - left.metadataCompleteness;
  }
  if (left.effectivePublishedAtMs !== right.effectivePublishedAtMs) {
    return left.effectivePublishedAtMs - right.effectivePublishedAtMs;
  }
  return compareCodeUnits(left.input.revisionId, right.input.revisionId);
}

function allCrossPairsQualify(
  left: readonly DuplicateFeature[],
  right: readonly DuplicateFeature[],
  edgeByKey: ReadonlyMap<string, DuplicatePairScore>,
): boolean {
  return left.every((leftFeature) =>
    right.every((rightFeature) =>
      edgeByKey.has(candidateKey(leftFeature.input.revisionId, rightFeature.input.revisionId)),
    ),
  );
}

function compareFeatureClusters(left: readonly DuplicateFeature[], right: readonly DuplicateFeature[]): number {
  return compareCodeUnits(left[0]!.input.revisionId, right[0]!.input.revisionId);
}

function calculateJaccard(left: ReadonlySet<string>, right: ReadonlySet<string>): number {
  if (left.size === 0 || right.size === 0) return 0;
  const intersectionSize = calculateIntersectionSize(left, right);
  return intersectionSize / (left.size + right.size - intersectionSize);
}

function calculateIntersectionSize(left: ReadonlySet<string>, right: ReadonlySet<string>): number {
  const [smaller, larger] = left.size <= right.size ? [left, right] : [right, left];
  let count = 0;
  for (const value of smaller) {
    if (larger.has(value)) count += 1;
  }
  return count;
}

function appendMapArray<Key, Value>(map: Map<Key, Value[]>, key: Key, value: Value): void {
  const current = map.get(key);
  if (current === undefined) map.set(key, [value]);
  else current.push(value);
}

type MutableCandidate = {
  key: string;
  leftRevisionId: string;
  rightRevisionId: string;
  sources: Set<DuplicateCandidateSource>;
};

function addCandidate(
  candidates: Map<string, MutableCandidate>,
  left: DuplicateFeature,
  right: DuplicateFeature,
  source: DuplicateCandidateSource,
): void {
  if (left.input.entryId === right.input.entryId || left.input.revisionId === right.input.revisionId) return;
  const [leftRevisionId, rightRevisionId] = sortPair(left.input.revisionId, right.input.revisionId);
  const key = candidateKey(leftRevisionId, rightRevisionId);
  const existing = candidates.get(key);
  if (existing === undefined) {
    candidates.set(key, { key, leftRevisionId, rightRevisionId, sources: new Set([source]) });
  } else {
    existing.sources.add(source);
  }
}

function freezeCandidate(candidate: MutableCandidate): DuplicateCandidate {
  return {
    key: candidate.key,
    leftRevisionId: candidate.leftRevisionId,
    rightRevisionId: candidate.rightRevisionId,
    sources: normalizeCandidateSources([...candidate.sources]),
  };
}

function compareCandidate(
  left: MutableCandidate | DuplicateCandidate,
  right: MutableCandidate | DuplicateCandidate,
): number {
  return compareCodeUnits(left.key, right.key);
}

function normalizeCandidateSources(sources: readonly DuplicateCandidateSource[]): readonly DuplicateCandidateSource[] {
  return [...new Set(sources)].sort((left, right) => compareCodeUnits(left, right));
}

function sortPair(left: string, right: string): [string, string] {
  return compareCodeUnits(left, right) <= 0 ? [left, right] : [right, left];
}

function candidateKey(leftRevisionId: string, rightRevisionId: string): string {
  const [left, right] = sortPair(leftRevisionId, rightRevisionId);
  return `${left}\u0000${right}`;
}

function compareCodeUnits(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function hashShingleWords(shingle: string): readonly number[] {
  const digest = createHash('sha256').update(shingle, 'utf8').digest();
  return Array.from({ length: 8 }, (_, index) => digest.readUInt32BE(index * 4));
}

function mixUint32(value: number): number {
  let mixed = value >>> 0;
  mixed ^= mixed >>> 16;
  mixed = Math.imul(mixed, 0x7feb_352d);
  mixed ^= mixed >>> 15;
  mixed = Math.imul(mixed, 0x846c_a68b);
  mixed ^= mixed >>> 16;
  return mixed >>> 0;
}

function createFixedMinHashSeeds(): readonly number[] {
  let state = 0x9e37_79b9;
  const seeds: number[] = [];
  for (let index = 0; index < MINHASH_SIGNATURE_SIZE; index += 1) {
    state = mixUint32((state + 0x6d2b_79f5 + index) >>> 0);
    seeds.push(state);
  }
  return Object.freeze(seeds);
}

export const MINHASH_SEEDS = createFixedMinHashSeeds();
