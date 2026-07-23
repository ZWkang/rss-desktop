import { beforeEach, describe, expect, test, vi } from 'vitest';

const contentClient = vi.hoisted(() => ({
  getEntryContent: vi.fn(),
  extractEntryContent: vi.fn(),
}));

vi.mock('@/ipc/manager', () => ({ ipc: { client: { content: contentClient } } }));

import { ContentActionError, extractEntryContent, getEntryContent } from '@/actions/content';

const snapshot = {
  id: 'snapshot-1',
  entryId: 'entry-1',
  baseRevisionId: 'revision-1',
  extractorVersion: 'readability-v1',
  sourceUrl: 'https://example.com/posts/1',
  finalUrl: 'https://example.com/posts/1',
  title: null,
  byline: null,
  excerpt: null,
  contentHtml: '<p>网页正文</p>',
  contentText: '网页正文',
  contentHash: 'a'.repeat(64),
  extractedAtMs: 2_000,
};

const detail = {
  entryId: 'entry-1',
  baseRevisionId: 'revision-1',
  currentExtractorVersion: 'readability-v1',
  sourceUrl: snapshot.sourceUrl,
  extractionState: {
    status: 'succeeded' as const,
    baseRevisionId: 'revision-1',
    lastExtractorVersion: 'readability-v1',
    lastAttemptedAtMs: 2_000,
    lastHttpStatus: 200,
    latestSnapshot: snapshot,
  },
  effectiveContent: {
    source: 'web-snapshot' as const,
    contentHtml: snapshot.contentHtml,
    contentText: snapshot.contentText,
    snapshotId: snapshot.id,
  },
};

beforeEach(() => vi.clearAllMocks());

describe('content renderer actions', () => {
  test('parses GET and extraction responses again after crossing IPC', async () => {
    contentClient.getEntryContent.mockResolvedValue({ success: true, data: detail });
    contentClient.extractEntryContent.mockResolvedValue({
      success: true,
      data: { status: 'created', detail },
    });

    await expect(getEntryContent('entry-1')).resolves.toEqual(detail);
    await expect(extractEntryContent('entry-1')).resolves.toEqual({ status: 'created', detail });
    expect(contentClient.getEntryContent).toHaveBeenCalledWith({ entryId: 'entry-1' });
    expect(contentClient.extractEntryContent).toHaveBeenCalledWith({ entryId: 'entry-1' });
  });

  test('rejects malformed and Entry-mismatched success payloads', async () => {
    contentClient.getEntryContent
      .mockResolvedValueOnce({ success: true, data: { ...detail, currentExtractorVersion: '' } })
      .mockResolvedValueOnce({
        success: true,
        data: {
          ...detail,
          entryId: 'entry-other',
          extractionState: {
            ...detail.extractionState,
            latestSnapshot: { ...snapshot, entryId: 'entry-other' },
          },
        },
      });
    await expect(getEntryContent('entry-1')).rejects.toThrow();
    await expect(getEntryContent('entry-1')).rejects.toThrow(/entry id mismatch/i);

    contentClient.extractEntryContent.mockResolvedValue({
      success: true,
      data: {
        status: 'created',
        detail: {
          ...detail,
          entryId: 'entry-other',
          extractionState: {
            ...detail.extractionState,
            latestSnapshot: { ...snapshot, entryId: 'entry-other' },
          },
        },
      },
    });
    await expect(extractEntryContent('entry-1')).rejects.toThrow(/entry id mismatch/i);
  });

  test('preserves content error code, message, and request id', async () => {
    contentClient.extractEntryContent.mockResolvedValue({
      success: false,
      error: {
        code: 'CONTENT_FETCH_FAILED',
        message: '正文获取失败',
        requestId: 'content-request',
      },
    });
    const error = await extractEntryContent('entry-1').catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(ContentActionError);
    expect(error).toMatchObject({
      code: 'CONTENT_FETCH_FAILED',
      message: '正文获取失败',
      requestId: 'content-request',
    });
  });
});
