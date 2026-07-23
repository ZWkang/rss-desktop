import { beforeEach, describe, expect, test, vi } from 'vitest';

const duplicateGroupClient = vi.hoisted(() => ({
  getStatus: vi.fn(),
  list: vi.fn(),
  rebuild: vi.fn(),
}));

vi.mock('@/ipc/manager', () => ({ ipc: { client: { duplicateGroup: duplicateGroupClient } } }));

import {
  DuplicateGroupActionError,
  getDuplicateGroupStatus,
  listDuplicateGroups,
  rebuildDuplicateGroups,
} from '@/actions/duplicate-group';

beforeEach(() => vi.clearAllMocks());

const availableStatus = {
  availability: 'available' as const,
  generationId: 'generation-a',
  algorithmVersion: 'algorithm-a',
  freshness: 'fresh' as const,
  recentFailure: null,
  groupCount: 0,
  completedAtMs: 10,
};

const page = {
  generationId: 'generation-a',
  algorithmVersion: 'algorithm-a',
  freshness: 'fresh' as const,
  recentFailure: null,
  groups: [],
  nextCursor: null,
};

describe('duplicate group renderer actions', () => {
  test('parses list, status, and rebuild success data', async () => {
    duplicateGroupClient.list.mockResolvedValueOnce({ success: true, data: page });
    duplicateGroupClient.getStatus.mockResolvedValueOnce({ success: true, data: availableStatus });
    duplicateGroupClient.rebuild.mockResolvedValueOnce({ success: true, data: availableStatus });

    await expect(listDuplicateGroups({ limit: 20 })).resolves.toEqual(page);
    await expect(getDuplicateGroupStatus()).resolves.toEqual(availableStatus);
    await expect(rebuildDuplicateGroups()).resolves.toEqual(availableStatus);
    expect(duplicateGroupClient.list).toHaveBeenCalledWith({ limit: 20 });
  });

  test('preserves request-scoped failures', async () => {
    duplicateGroupClient.list.mockResolvedValueOnce({
      success: false,
      error: {
        code: 'DUPLICATE_GROUPS_UNAVAILABLE',
        message: '尚无可用聚合结果',
        requestId: 'request-a',
      },
    });

    const error = await listDuplicateGroups({ limit: 20 }).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(DuplicateGroupActionError);
    expect(error).toMatchObject({ code: 'DUPLICATE_GROUPS_UNAVAILABLE', requestId: 'request-a' });
  });

  test('rejects load-more pages from a different generation', async () => {
    duplicateGroupClient.list.mockResolvedValueOnce({
      success: true,
      data: { ...page, generationId: 'generation-b' },
    });

    await expect(listDuplicateGroups({ limit: 20, cursor: 'opaque' }, 'generation-a')).rejects.toThrow(
      'response generation mismatch',
    );
  });

  test('rejects malformed IPC success data', async () => {
    duplicateGroupClient.getStatus.mockResolvedValueOnce({
      success: true,
      data: { ...availableStatus, freshness: 'fresh', recentFailure: { code: 'FAILED' } },
    });

    await expect(getDuplicateGroupStatus()).rejects.toThrow();
  });
});
