import { createHash } from 'node:crypto';

import {
  ADVANCED_SEARCH_BODY_TOKEN_LIMIT,
  ADVANCED_SEARCH_BODY_TOKEN_OVERLAP,
  ADVANCED_SEARCH_CONFIG_HASH,
  ADVANCED_SEARCH_EXCERPT_CODE_POINT_LIMIT,
  ADVANCED_SEARCH_HEADER_TOKEN_LIMIT,
  ADVANCED_SEARCH_MODEL_REVISION,
} from './constants';
import type { LocalEmbeddingRuntime } from './embedding-runtime';

export type AdvancedSearchChunkSource = {
  entryId: string;
  baseRevisionId: string;
  contentSnapshotId: string | null;
  titleText: string;
  authorText: string;
  feedTitleText: string;
  bodyText: string;
  tagsText: string;
};

export type AdvancedSearchChunkDescriptor = {
  chunkId: string;
  entryId: string;
  ordinal: number;
  baseRevisionId: string;
  contentSnapshotId: string | null;
  bodyTokenStart: number;
  bodyTokenEnd: number;
  textHash: string;
  excerptText: string;
  chunkText: string;
};

export function createAdvancedSearchChunkDescriptors(
  source: AdvancedSearchChunkSource,
  runtime: Pick<LocalEmbeddingRuntime, 'tokenize' | 'decode'>,
): AdvancedSearchChunkDescriptor[] {
  const header = [
    `标题: ${source.titleText}`,
    `作者: ${source.authorText}`,
    `来源: ${source.feedTitleText}`,
    `标签: ${source.tagsText}`,
  ].join('\n');
  const headerTokenIds = runtime.tokenize(header).slice(0, ADVANCED_SEARCH_HEADER_TOKEN_LIMIT);
  const decodedHeader = runtime.decode(headerTokenIds);
  const bodyTokenIds = runtime.tokenize(source.bodyText);
  return createBodyWindows(bodyTokenIds.length).map((window, ordinal) => {
    const bodyText = runtime.decode(bodyTokenIds.slice(window.start, window.end));
    const chunkText = [decodedHeader, bodyText].filter((part) => part.length > 0).join('\n');
    const textHash = createHash('sha256').update(chunkText, 'utf8').digest('hex');
    const chunkIdentity = JSON.stringify({
      entryId: source.entryId,
      baseRevisionId: source.baseRevisionId,
      contentSnapshotId: source.contentSnapshotId,
      ordinal,
      textHash,
      modelRevision: ADVANCED_SEARCH_MODEL_REVISION,
      configHash: ADVANCED_SEARCH_CONFIG_HASH,
    });
    return {
      chunkId: createHash('sha256').update(chunkIdentity, 'utf8').digest('hex'),
      entryId: source.entryId,
      ordinal,
      baseRevisionId: source.baseRevisionId,
      contentSnapshotId: source.contentSnapshotId,
      bodyTokenStart: window.start,
      bodyTokenEnd: window.end,
      textHash,
      excerptText: truncateCodePoints(bodyText.length > 0 ? bodyText : decodedHeader),
      chunkText,
    };
  });
}

function createBodyWindows(tokenCount: number): Array<{ start: number; end: number }> {
  if (tokenCount === 0) return [{ start: 0, end: 0 }];
  const windows: Array<{ start: number; end: number }> = [];
  const stride = ADVANCED_SEARCH_BODY_TOKEN_LIMIT - ADVANCED_SEARCH_BODY_TOKEN_OVERLAP;
  for (let start = 0; start < tokenCount; start += stride) {
    const end = Math.min(tokenCount, start + ADVANCED_SEARCH_BODY_TOKEN_LIMIT);
    windows.push({ start, end });
    if (end === tokenCount) break;
  }
  return windows;
}

function truncateCodePoints(text: string): string {
  return [...text].slice(0, ADVANCED_SEARCH_EXCERPT_CODE_POINT_LIMIT).join('');
}
