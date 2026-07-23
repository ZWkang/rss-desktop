import { beforeEach, describe, expect, test, vi } from 'vitest';

const feedClient = vi.hoisted(() => ({
  createFeed: vi.fn(),
  discoverFeed: vi.fn(),
  getFeed: vi.fn(),
  getLocalServiceStatus: vi.fn(),
  listAllEntries: vi.fn(),
  listEntries: vi.fn(),
  listFeeds: vi.fn(),
  refreshFeed: vi.fn(),
}));

vi.mock('@/ipc/manager', () => ({ ipc: { client: { feed: feedClient } } }));

import {
  createFeed,
  discoverFeed,
  FeedActionError,
  getLocalServiceStatus,
  listAllEntries,
  listFeeds,
  refreshFeed,
} from '@/actions/feed';

beforeEach(() => vi.clearAllMocks());

describe('feed renderer actions', () => {
  test('keeps local service lifecycle status separate from feed responses', async () => {
    feedClient.getLocalServiceStatus
      .mockResolvedValueOnce({ status: 'starting' })
      .mockResolvedValueOnce({ status: 'ready' });

    await expect(getLocalServiceStatus()).resolves.toEqual({ status: 'starting' });
    await expect(getLocalServiceStatus()).resolves.toEqual({ status: 'ready' });
  });

  test('parses successful feed data again after crossing IPC', async () => {
    feedClient.listFeeds.mockResolvedValue({ success: true, data: { feeds: [] } });
    await expect(listFeeds()).resolves.toEqual([]);
  });

  test('parses discovery candidates again after crossing typed IPC', async () => {
    feedClient.discoverFeed.mockResolvedValue({
      success: true,
      data: {
        candidates: [
          { url: 'https://example.com/rss.xml', title: 'Example RSS', format: 'rss' },
          { url: 'https://example.com/feed.json', title: null, format: 'json-feed' },
        ],
      },
    });

    await expect(discoverFeed({ url: 'https://example.com/' })).resolves.toEqual({
      candidates: [
        { url: 'https://example.com/rss.xml', title: 'Example RSS', format: 'rss' },
        { url: 'https://example.com/feed.json', title: null, format: 'json-feed' },
      ],
    });
    expect(feedClient.discoverFeed).toHaveBeenCalledWith({ url: 'https://example.com/' });
  });

  test('preserves discovery errors and rejects malformed discovery IPC data', async () => {
    feedClient.discoverFeed.mockResolvedValueOnce({
      success: false,
      error: {
        code: 'FEED_DISCOVERY_NO_CANDIDATES',
        message: 'No supported feeds were declared',
        requestId: 'discovery-request',
      },
    });
    await expect(discoverFeed({ url: 'https://example.com/' })).rejects.toMatchObject({
      code: 'FEED_DISCOVERY_NO_CANDIDATES',
      requestId: 'discovery-request',
    });

    feedClient.discoverFeed.mockResolvedValueOnce({ success: true, data: { candidates: [] } });
    await expect(discoverFeed({ url: 'https://example.com/' })).rejects.toThrow();
  });

  test('parses a not-modified refresh and public diagnostics after crossing IPC', async () => {
    feedClient.refreshFeed.mockResolvedValue({
      success: true,
      data: {
        feed: {
          id: 'feed-1',
          url: 'https://example.com/feed.xml',
          siteUrl: null,
          title: 'Example',
          description: null,
          format: 'rss',
          folderId: null,
          lastCheckedAtMs: 2,
          lastSuccessfulAtMs: 2,
          lastHttpStatus: 304,
          consecutiveFailureCount: 0,
          lastError: null,
          entryCount: 1,
          createdAtMs: 1,
        },
        status: 'not-modified',
        checkedAtMs: 2,
        insertedEntryCount: 0,
        revisedEntryCount: 0,
        unchangedEntryCount: 1,
        ruleEvaluationStatus: 'not-needed',
      },
    });

    const result = await refreshFeed('feed-1');
    expect(result).toMatchObject({
      status: 'not-modified',
      feed: { lastHttpStatus: 304, consecutiveFailureCount: 0 },
    });
  });

  test('parses a global entry page through one typed IPC action', async () => {
    feedClient.listAllEntries.mockResolvedValue({ success: true, data: { entries: [], nextCursor: null } });

    await expect(listAllEntries({ limit: 25 })).resolves.toEqual({ entries: [], nextCursor: null });
    expect(feedClient.listAllEntries).toHaveBeenCalledWith({ limit: 25 });
  });

  test('preserves duplicate feed details as a typed action error', async () => {
    feedClient.createFeed.mockResolvedValue({
      success: false,
      error: {
        code: 'FEED_ALREADY_EXISTS',
        message: 'Feed already exists',
        requestId: 'duplicate-request',
        existingFeedId: 'feed-1',
      },
    });

    const error = await createFeed({ url: 'https://example.com/feed.xml' }).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(FeedActionError);
    expect(error).toMatchObject({
      code: 'FEED_ALREADY_EXISTS',
      requestId: 'duplicate-request',
      existingFeedId: 'feed-1',
    });
  });

  test('rejects malformed IPC data instead of silently substituting an empty state', async () => {
    feedClient.getLocalServiceStatus.mockResolvedValue({ status: 'connected' });
    await expect(getLocalServiceStatus()).rejects.toThrow();
  });
});
