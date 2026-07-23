import { describe, expect, test } from 'bun:test';

import {
  CLUSTERING_VERSION,
  DOCUMENT_NORMALIZATION_VERSION,
  DUPLICATE_ALGORITHM_VERSION,
  FEATURE_VERSION,
  MINHASH_BAND_COUNT,
  MINHASH_SEEDS,
  MINHASH_SIGNATURE_SIZE,
  buildDuplicateClusters,
  buildDuplicateFeature,
  createCharacterShingles,
  normalizeDuplicateDocument,
  normalizeDuplicateSimilarityText,
  recallDeterministicCandidates,
  scoreDuplicatePair,
  selectDuplicateDocument,
  type DuplicateFeatureInput,
  type DuplicatePairScore,
} from './feature';

function longBody(prefix: string): string {
  return Array.from(
    { length: 90 },
    (_, index) => `${prefix} 第${index}段包含稳定事实${index * 17}与英文token${index}.`,
  ).join(' ');
}

function feature(revisionId: string, body: string, overrides: Partial<DuplicateFeatureInput> = {}) {
  return buildDuplicateFeature({
    revisionId,
    entryId: `entry-${revisionId}`,
    title: '同一篇稳定标题',
    body,
    contentSource: 'feed-text',
    author: '作者',
    publishedAtMs: 10,
    createdAtMs: 20,
    ...overrides,
  });
}

describe('duplicate feature pipeline', () => {
  test('fixes every deterministic version, MinHash width, and band layout', () => {
    expect(DOCUMENT_NORMALIZATION_VERSION).toBe('document-v1');
    expect(FEATURE_VERSION).toBe('char5-minhash128-v1');
    expect(CLUSTERING_VERSION).toBe('complete-link-v1');
    expect(DUPLICATE_ALGORITHM_VERSION).toBe('document-v1+char5-minhash128-v1+complete-link-v1');
    expect(MINHASH_SIGNATURE_SIZE).toBe(128);
    expect(MINHASH_BAND_COUNT).toBe(32);
    expect([MINHASH_SEEDS[0], MINHASH_SEEDS[1], MINHASH_SEEDS[127]]).toEqual([
      320_700_260, 1_465_676_234, 1_655_111_363,
    ]);

    const fixed = feature('revision-fixed-minhash', longBody('固定种子'));
    expect([fixed.signature[0], fixed.signature[1], fixed.signature[127]]).toEqual([
      '00258b4f',
      '00e9ffc9',
      '003b5469',
    ]);
    expect([fixed.bands[0], fixed.bands[31]]).toEqual([
      '1a8cd7edc45043ecb2ef570ee6e1598feb0b93b8129e1c2120b5037e3fe95f56',
      '81c8365c04f0d1f4e1bb534651e971c420d1e41b4f1e41b63ffbeaa0701f3b29',
    ]);
  });

  test('selects confirmed web, then feed text, then safe HTML, and never summary', () => {
    expect(
      selectDuplicateDocument({
        confirmedWebText: '网页正文',
        feedContentText: 'Feed 文本',
        feedContentHtml: '<p>Feed HTML</p>',
      }),
    ).toEqual({ source: 'web-snapshot', text: '网页正文' });
    expect(
      selectDuplicateDocument({
        confirmedWebText: null,
        feedContentText: 'Feed 文本',
        feedContentHtml: '<p>Feed HTML</p>',
      }),
    ).toEqual({ source: 'feed-text', text: 'Feed 文本' });
    expect(
      selectDuplicateDocument({
        confirmedWebText: null,
        feedContentText: null,
        feedContentHtml:
          '<article>正文&nbsp;内容<script>secret()</script><style>.x{}</style><template>模板</template><noscript>备用</noscript></article>',
      }),
    ).toEqual({ source: 'feed-html', text: '正文 内容' });
    expect(
      selectDuplicateDocument({
        confirmedWebText: null,
        feedContentText: null,
        feedContentHtml: null,
      }),
    ).toBeNull();
  });

  test('normalizes Unicode deterministically while exact content keeps punctuation order', () => {
    expect(normalizeDuplicateDocument('  Ａ\u200BＢ\tCafe\u0301。\n中文！  ')).toBe('ab café。 中文!');
    expect(normalizeDuplicateSimilarityText('  Ａ\u200BＢ\tCafe\u0301。\n中文！  ')).toBe('ab café 中文');
    expect([...createCharacterShingles('中文ABCDE', 5)]).toEqual(['中文ABC', '文ABCD', 'ABCDE']);
  });

  test('creates stable exact digest, unique char-5 shingles, signature, and bands', () => {
    const body = longBody('确定性');
    const first = feature('revision-a', body);
    const second = feature('revision-b', body);
    expect(first.exactDigest).toBe(second.exactDigest);
    expect(first.shingles.size).toBeGreaterThan(40);
    expect(first.signature).toHaveLength(128);
    expect(first.bands).toHaveLength(32);
    expect(first.signature).toEqual(second.signature);
    expect(first.bands).toEqual(second.bands);
    expect(buildDuplicateFeature({ ...first.input, revisionId: 'revision-c' }).bands).toEqual(first.bands);
  });

  test('keeps short text out of unsupported exact and near grouping', () => {
    const underExact = feature('revision-short-a', '短正文'.repeat(10));
    const sameUnderExact = feature('revision-short-b', '短正文'.repeat(10));
    expect(underExact.exactDigest).toBeNull();
    expect(underExact.signature).toEqual([]);
    expect(scoreDuplicatePair(underExact, sameUnderExact)).toBeNull();

    const exactOnlyBody = '精确正文内容'.repeat(18);
    const exactOnlyA = feature('revision-exact-only-a', exactOnlyBody);
    const exactOnlyB = feature('revision-exact-only-b', exactOnlyBody);
    expect(exactOnlyA.exactDigest).not.toBeNull();
    expect(exactOnlyA.signature).toEqual([]);
    expect(scoreDuplicatePair(exactOnlyA, exactOnlyB)?.kind).toBe('exact');
  });

  test('recalls exact and near candidates but full score rejects same-title unrelated bodies', () => {
    const originalBody = longBody('原文');
    const nearBody = originalBody.replace('第12段包含稳定事实204', '第12段补充校正事实204');
    const unrelatedBody = longBody('完全不同');
    const original = feature('revision-a', originalBody);
    const near = feature('revision-b', nearBody);
    const unrelated = feature('revision-c', unrelatedBody);
    const exact = feature('revision-d', originalBody);

    const candidates = recallDeterministicCandidates([unrelated, exact, near, original]);
    expect(candidates.map((candidate) => candidate.key)).toEqual(
      candidates.map((candidate) => candidate.key).toSorted(),
    );
    expect(
      candidates.some(
        (candidate) => candidate.leftRevisionId === 'revision-a' && candidate.rightRevisionId === 'revision-d',
      ),
    ).toBe(true);
    expect(
      candidates.some(
        (candidate) => candidate.leftRevisionId === 'revision-a' && candidate.rightRevisionId === 'revision-b',
      ),
    ).toBe(true);
    expect(scoreDuplicatePair(original, exact)).toMatchObject({ kind: 'exact', score: 1 });
    expect(scoreDuplicatePair(original, near)).toMatchObject({ kind: 'near' });
    expect(scoreDuplicatePair(original, unrelated)).toBeNull();
  });

  test('requires title support and deterministic full score even for an injected vector candidate', () => {
    const body = longBody('正文');
    const first = feature('revision-a', body, { title: '甲标题完全不同' });
    const second = feature('revision-b', body.replace('第20段', '第20段补充'), { title: '乙主题毫无交集' });
    expect(scoreDuplicatePair(first, second, ['vector'])).toBeNull();
  });

  test('uses complete-link instead of chain connectivity and remains insertion-order stable', () => {
    const inputs = [
      feature('revision-a', longBody('A')),
      feature('revision-b', longBody('B')),
      feature('revision-c', longBody('C')),
    ];
    const edge = (leftRevisionId: string, rightRevisionId: string, score: number): DuplicatePairScore => ({
      key: [leftRevisionId, rightRevisionId].sort().join('\u0000'),
      leftRevisionId: [leftRevisionId, rightRevisionId].sort()[0]!,
      rightRevisionId: [leftRevisionId, rightRevisionId].sort()[1]!,
      kind: 'near',
      score,
      jaccard: score,
      containment: score,
      lengthRatio: 1,
      titleSupport: 1,
      candidateSources: ['deterministic'],
    });
    const edges = [edge('revision-a', 'revision-b', 0.9), edge('revision-b', 'revision-c', 0.9)];

    const forward = buildDuplicateClusters(inputs, { scoredEdges: edges });
    const reversed = buildDuplicateClusters([...inputs].reverse(), { scoredEdges: [...edges].reverse() });
    expect(forward).toEqual(reversed);
    expect(forward).toHaveLength(1);
    expect(forward[0]?.memberRevisionIds).toEqual(['revision-a', 'revision-b']);
  });

  test('selects a representative and identities without reading state, query time, or insertion order', () => {
    const body = longBody('代表项');
    const features = [
      feature('revision-feed-html', body, {
        contentSource: 'feed-html',
        publishedAtMs: 5,
        createdAtMs: 5,
      }),
      feature('revision-feed-text', body, {
        contentSource: 'feed-text',
        publishedAtMs: 4,
        createdAtMs: 4,
      }),
      feature('revision-web', body, {
        contentSource: 'web-snapshot',
        publishedAtMs: 30,
        createdAtMs: 30,
      }),
    ];
    const first = buildDuplicateClusters(features);
    const second = buildDuplicateClusters([features[2]!, features[0]!, features[1]!]);

    expect(first).toEqual(second);
    expect(first[0]?.representativeRevisionId).toBe('revision-web');
    expect(first[0]?.groupId).toMatch(/^[0-9a-f]{64}$/);
    expect(first[0]?.score).toBe(1);
    expect(first[0]?.kind).toBe('exact');
  });
});
