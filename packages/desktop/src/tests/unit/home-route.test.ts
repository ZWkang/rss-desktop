import { beforeEach, describe, expect, test, vi } from 'vitest';

const actions = vi.hoisted(() => ({
  getAppMetadata: vi.fn(),
  getLocalServiceStatus: vi.fn(),
  listFeeds: vi.fn(),
  listFolders: vi.fn(),
}));

vi.mock('@/actions/app', () => ({ getAppMetadata: actions.getAppMetadata }));
vi.mock('@/actions/feed', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/actions/feed')>();
  return { ...original, getLocalServiceStatus: actions.getLocalServiceStatus, listFeeds: actions.listFeeds };
});
vi.mock('@/actions/folder', () => ({ listFolders: actions.listFolders }));

import { loadHomePageData } from '@/routes/index';

const metadata = { productName: 'Agent Collab', version: '0.1.0', platform: 'darwin' } as const;

beforeEach(() => {
  vi.clearAllMocks();
  actions.getAppMetadata.mockResolvedValue(metadata);
  actions.getLocalServiceStatus.mockResolvedValue({ status: 'ready' });
  actions.listFolders.mockResolvedValue([]);
});

describe('home route loader', () => {
  test('keeps a source-list failure visible without rejecting the route', async () => {
    actions.listFeeds.mockRejectedValue(new Error('list feeds request failed'));

    await expect(loadHomePageData()).resolves.toEqual({
      feeds: [],
      folders: [],
      initialFolderError: null,
      initialMonitorError: {
        kind: 'feed-list',
        title: '无法读取来源列表',
        message: 'list feeds request failed',
      },
      metadata,
      status: { status: 'ready' },
    });
  });

  test('keeps a folder-list failure visible without hiding a successful source list', async () => {
    actions.listFeeds.mockResolvedValue([]);
    actions.listFolders.mockRejectedValue(new Error('list folders request failed'));

    await expect(loadHomePageData()).resolves.toEqual({
      feeds: [],
      folders: [],
      initialFolderError: 'list folders request failed',
      initialMonitorError: null,
      metadata,
      status: { status: 'ready' },
    });
  });
});
