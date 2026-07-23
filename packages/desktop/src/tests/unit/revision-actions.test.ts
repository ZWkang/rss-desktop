import { beforeEach, describe, expect, test, vi } from 'vitest';

const revisionClient = vi.hoisted(() => ({
  getEntryRevision: vi.fn(),
  listEntryRevisions: vi.fn(),
}));

vi.mock('@/ipc/manager', () => ({ ipc: { client: { revision: revisionClient } } }));

import { getEntryRevision, listEntryRevisions, RevisionActionError } from '@/actions/revision';

beforeEach(() => vi.clearAllMocks());

const summary = {
  id: 'revision-2',
  entryId: 'entry-1',
  sequenceNo: 2,
  sourceKind: 'feed' as const,
  sourceUpdatedAtMs: 3,
  discoveredAtMs: 4,
  isCurrent: true,
};

describe('revision renderer actions', () => {
  test('parses list and detail responses again after crossing IPC', async () => {
    revisionClient.listEntryRevisions.mockResolvedValue({
      success: true,
      data: { revisions: [summary], nextCursor: null },
    });
    revisionClient.getEntryRevision.mockResolvedValue({
      success: true,
      data: {
        revision: {
          ...summary,
          url: 'https://example.com/article',
          title: '版本二',
          author: null,
          summary: null,
          bodyText: '正文二',
          publishedAtMs: null,
          updatedAtMs: 3,
        },
        previousRevisionId: 'revision-1',
        diff: [{ field: 'body', segments: [{ kind: 'insert', text: '二' }] }],
      },
    });

    await expect(listEntryRevisions('entry-1', { limit: 20 })).resolves.toEqual({
      revisions: [summary],
      nextCursor: null,
    });
    await expect(getEntryRevision('entry-1', 'revision-2')).resolves.toMatchObject({
      revision: { id: 'revision-2', entryId: 'entry-1' },
      previousRevisionId: 'revision-1',
    });
  });

  test('rejects malformed and request-mismatched success payloads', async () => {
    revisionClient.listEntryRevisions
      .mockResolvedValueOnce({ success: true, data: { revisions: [{ ...summary, sequenceNo: 0 }], nextCursor: null } })
      .mockResolvedValueOnce({
        success: true,
        data: { revisions: [{ ...summary, entryId: 'entry-other' }], nextCursor: null },
      });

    await expect(listEntryRevisions('entry-1', { limit: 20 })).rejects.toThrow();
    await expect(listEntryRevisions('entry-1', { limit: 20 })).rejects.toThrow(/does not match/);

    revisionClient.getEntryRevision
      .mockResolvedValueOnce({
        success: true,
        data: {
          revision: {
            ...summary,
            entryId: 'entry-other',
            url: null,
            title: '标题',
            author: null,
            summary: null,
            bodyText: '',
            publishedAtMs: null,
            updatedAtMs: null,
          },
          previousRevisionId: null,
          diff: [],
        },
      })
      .mockResolvedValueOnce({
        success: true,
        data: {
          revision: {
            ...summary,
            id: 'revision-other',
            url: null,
            title: '标题',
            author: null,
            summary: null,
            bodyText: '',
            publishedAtMs: null,
            updatedAtMs: null,
          },
          previousRevisionId: null,
          diff: [],
        },
      });

    await expect(getEntryRevision('entry-1', 'revision-2')).rejects.toThrow(/entry id mismatch/);
    await expect(getEntryRevision('entry-1', 'revision-2')).rejects.toThrow(/revision id mismatch/);
  });

  test('preserves stable error code and request id', async () => {
    revisionClient.getEntryRevision.mockResolvedValue({
      success: false,
      error: {
        code: 'ENTRY_REVISION_NOT_FOUND',
        message: 'Revision not found',
        requestId: 'revision-request',
      },
    });

    const error = await getEntryRevision('entry-1', 'revision-missing').catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(RevisionActionError);
    expect(error).toMatchObject({
      code: 'ENTRY_REVISION_NOT_FOUND',
      requestId: 'revision-request',
    });
  });
});
