import { beforeEach, describe, expect, test, vi } from 'vitest';

const readingDataClient = vi.hoisted(() => ({
  cancelImport: vi.fn(),
  confirmImport: vi.fn(),
  exportToFile: vi.fn(),
  selectImportFile: vi.fn(),
}));

vi.mock('@/ipc/manager', () => ({ ipc: { client: { readingData: readingDataClient } } }));

import {
  cancelReadingDataImport,
  confirmReadingDataImport,
  exportReadingDataToFile,
  ReadingDataActionError,
  selectReadingDataImportFile,
} from '@/actions/reading-data';
import { readingDataSessionInputSchema } from '@/ipc/reading-data/schemas';

const PREVIEW = {
  summary: { matchedCount: 1, changedCount: 1, unchangedCount: 0, unmatchedCount: 1 },
  entries: [
    {
      identity: { feedUrl: 'https://example.com/feed', sourceKey: 'changed' },
      status: 'changed' as const,
    },
    {
      identity: { feedUrl: 'https://example.com/feed', sourceKey: 'missing' },
      status: 'unmatched' as const,
    },
  ],
  scopePositions: [],
};

beforeEach(() => vi.clearAllMocks());

describe('reading data renderer actions', () => {
  test('uses opaque sessions and rejects renderer paths or raw documents', async () => {
    readingDataClient.selectImportFile.mockResolvedValue({
      status: 'selected',
      session: { sessionId: 'reading-session', fileName: 'reading.json', preview: PREVIEW },
    });
    await expect(selectReadingDataImportFile()).resolves.toMatchObject({
      status: 'selected',
      session: { sessionId: 'reading-session', fileName: 'reading.json' },
    });
    expect(readingDataClient.selectImportFile).toHaveBeenCalledWith();
    expect(() =>
      readingDataSessionInputSchema.parse({ sessionId: 'reading-session', path: '/tmp/x', document: '{}' }),
    ).toThrow();
  });

  test('parses confirm/cancel/export results and preserves structured failures', async () => {
    readingDataClient.confirmImport.mockResolvedValueOnce({ success: true, data: PREVIEW }).mockResolvedValueOnce({
      success: false,
      error: { code: 'RESTORE_FAILED', message: 'failed', requestId: 'request-1' },
    });
    readingDataClient.cancelImport.mockResolvedValue({ status: 'canceled' });
    readingDataClient.exportToFile.mockResolvedValue({ status: 'saved', fileName: 'reading.json' });

    await expect(confirmReadingDataImport('reading-session')).resolves.toEqual(PREVIEW);
    await expect(cancelReadingDataImport('reading-session')).resolves.toEqual({ status: 'canceled' });
    await expect(exportReadingDataToFile()).resolves.toEqual({ status: 'saved', fileName: 'reading.json' });
    const error = await confirmReadingDataImport('reading-session').catch((reason) => reason);
    expect(error).toBeInstanceOf(ReadingDataActionError);
    expect(error).toMatchObject({ code: 'RESTORE_FAILED', requestId: 'request-1' });
    expect(readingDataClient.confirmImport).toHaveBeenCalledWith({ sessionId: 'reading-session' });
  });

  test('rejects malformed IPC successes instead of leaking paths', async () => {
    readingDataClient.selectImportFile.mockResolvedValue({
      status: 'selected',
      path: '/private/reading.json',
      document: '{}',
    });
    readingDataClient.exportToFile.mockResolvedValue({ status: 'saved', fileName: '' });
    await expect(selectReadingDataImportFile()).rejects.toThrow();
    await expect(exportReadingDataToFile()).rejects.toThrow();
  });
});
