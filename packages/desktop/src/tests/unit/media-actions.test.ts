import { beforeEach, describe, expect, test, vi } from 'vitest';

const mediaClient = vi.hoisted(() => ({ clearCache: vi.fn(), getCacheStatus: vi.fn() }));

vi.mock('@/ipc/manager', () => ({ ipc: { client: { media: mediaClient } } }));

import { clearMediaCache, getMediaCacheStatus } from '@/actions/media';

beforeEach(() => vi.clearAllMocks());

describe('media renderer actions', () => {
  test('parses cache status and clear responses at the IPC boundary', async () => {
    mediaClient.getCacheStatus.mockResolvedValue({
      success: true,
      data: { byteCount: 1024, entryCount: 2, maxByteCount: 1_073_741_824 },
    });
    mediaClient.clearCache.mockResolvedValue({
      success: true,
      data: { byteCount: 0, entryCount: 0, maxByteCount: 1_073_741_824 },
    });

    await expect(getMediaCacheStatus()).resolves.toMatchObject({ byteCount: 1024, entryCount: 2 });
    await expect(clearMediaCache()).resolves.toMatchObject({ byteCount: 0, entryCount: 0 });
  });

  test('rejects malformed cache data instead of displaying a fake empty cache', async () => {
    mediaClient.getCacheStatus.mockResolvedValue({
      success: true,
      data: { byteCount: -1, entryCount: 0, maxByteCount: 1_073_741_824 },
    });

    await expect(getMediaCacheStatus()).rejects.toThrow();
  });
});
