import { beforeEach, describe, expect, test, vi } from 'vitest';

const feedClient = vi.hoisted(() => ({
  createFeed: vi.fn(),
  getFeed: vi.fn(),
  getLocalServiceStatus: vi.fn(),
  listAllEntries: vi.fn(),
  listEntries: vi.fn(),
  listFeeds: vi.fn(),
  refreshFeed: vi.fn(),
}));

vi.mock('@/ipc/manager', () => ({ ipc: { client: { feed: feedClient } } }));

import { createFeed, FeedActionError, getLocalServiceStatus, listAllEntries, listFeeds } from '@/actions/feed';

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
