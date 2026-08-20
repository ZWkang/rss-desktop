import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Database } from 'bun:sqlite';
import { afterEach, describe, expect, test } from 'bun:test';
import {
  agentListUnreadEntriesResultSchema,
  agentCreateFeedResultSchema,
  agentDeleteFeedResultSchema,
  agentMarkEntryReadResultSchema,
  agentMarkEntryUnreadResultSchema,
  businessEventStreamFrameSchema,
  type BusinessEventStreamFrame,
} from '@agent-collab/contracts';
import { startServer } from '@agent-collab/server/server';

import { createBusinessCommandExecutor } from '../src/command-core';

const noop = (): void => {};
const logger = { debug: noop, info: noop, warn: noop, error: noop, child: () => logger };
const inertTimer = { setTimeout: () => Symbol('timer'), clearTimeout: noop };

let feedFixture: Bun.Server<undefined> | undefined;
let businessServer: Awaited<ReturnType<typeof startServer>> | undefined;
let businessEventReader: ReturnType<typeof createBusinessEventReader> | undefined;
let temporaryDirectory: string | undefined;

afterEach(async () => {
  if (businessEventReader !== undefined) {
    await businessEventReader.cancel();
    businessEventReader = undefined;
  }
  if (businessServer !== undefined) {
    await businessServer.close();
    businessServer = undefined;
  }
  if (feedFixture !== undefined) {
    await feedFixture.stop(true);
    feedFixture = undefined;
  }
  if (temporaryDirectory !== undefined) {
    rmSync(temporaryDirectory, { recursive: true, force: true });
    temporaryDirectory = undefined;
  }
});

describe('CLI command core over the real business API', () => {
  test('completes unread → read twice → reread → unread twice → reread with SQLite and SSE facts', async () => {
    let feedRequestCount = 0;
    feedFixture = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: () => {
        feedRequestCount += 1;
        return new Response(
          `<?xml version="1.0"?>
          <rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
            <channel>
              <title>CLI fixture</title><description>fixture</description>
              <item>
                <guid>with-content</guid><title>With content</title><author>Reader</author>
                <content:encoded><![CDATA[<p>Persisted body</p>]]></content:encoded>
              </item>
            </channel>
          </rss>`,
          { headers: { 'content-type': 'application/rss+xml' } },
        );
      },
    });
    temporaryDirectory = mkdtempSync(join(tmpdir(), 'agent-collab-cli-core-'));
    const token = 'cli-business-token';
    businessServer = await startServer(
      {
        host: '127.0.0.1',
        port: 0,
        environment: 'test',
        serviceName: '@agent-collab/server',
        serviceVersion: '0.1.0',
        databasePath: join(temporaryDirectory, 'business.sqlite'),
        mediaCachePath: join(temporaryDirectory, 'media-cache'),
        localApiToken: token,
      },
      {
        logger,
        feedAddressPolicy: { assertAllowed: async () => {} },
        contentAddressPolicy: { assertAllowed: async () => {} },
        scheduler: { timer: inertTimer },
      },
    );
    const businessOrigin = `http://127.0.0.1:${businessServer.server.port}`;
    const executor = createBusinessCommandExecutor({
      businessApiBaseUrl: new URL(businessOrigin),
      localApiToken: token,
    });
    const created = agentCreateFeedResultSchema.parse(
      await executor.execute(
        'feed.create',
        { url: `http://127.0.0.1:${feedFixture.port}/feed.xml` },
        { requestId: 'cli-create-feed' },
      ),
    );
    expect(created).toMatchObject({ success: true, data: { entryCount: 1, insertedEntryCount: 1 } });
    if (!created.success) throw new Error('Expected Feed creation success');
    const feedRequestsAfterSetup = feedRequestCount;
    const snapshotCountBeforeContent = readSnapshotCount(join(temporaryDirectory, 'business.sqlite'));

    const businessEventAbort = new AbortController();
    const eventResponse = await fetch(`${businessOrigin}/api/events`, {
      headers: { authorization: `Bearer ${token}` },
      signal: businessEventAbort.signal,
    });
    expect(eventResponse.status).toBe(200);
    if (eventResponse.body === null) throw new Error('Expected the authenticated business event stream body');
    businessEventReader = createBusinessEventReader(eventResponse.body, () => businessEventAbort.abort());
    expect(await businessEventReader.next()).toMatchObject({ kind: 'stream.ready', sequence: 1 });

    const initial = agentListUnreadEntriesResultSchema.parse(
      await executor.execute('reading.list_unread_entries', {}, { requestId: 'cli-list-initial' }),
    );
    expect(initial).toMatchObject({ success: true, data: { includeContent: false, counts: { unread: 1 } } });
    if (!initial.success) throw new Error('Expected initial unread success');
    expect(initial.data.entries).toHaveLength(1);
    expect(Object.keys(initial.data.entries[0]!).toSorted()).toEqual([
      'author',
      'entryId',
      'feedId',
      'publishedAtMs',
      'sourceKey',
      'state',
      'title',
    ]);
    const targetId = initial.data.entries[0]!.entryId;

    const withContent = agentListUnreadEntriesResultSchema.parse(
      await executor.execute(
        'reading.list_unread_entries',
        { includeContent: true },
        { requestId: 'cli-list-content' },
      ),
    );
    expect(withContent).toMatchObject({
      success: true,
      data: {
        includeContent: true,
        entries: [
          {
            entryId: targetId,
            content: {
              contentAvailable: true,
              source: 'feed-html',
              contentHtml: '<p>Persisted body</p>',
              contentText: null,
            },
          },
        ],
      },
    });
    expect(feedRequestCount).toBe(feedRequestsAfterSetup);
    expect(readSnapshotCount(join(temporaryDirectory, 'business.sqlite'))).toBe(snapshotCountBeforeContent);

    const firstRead = agentMarkEntryReadResultSchema.parse(
      await executor.execute('reading.mark_entry_read', { entryId: targetId }, { requestId: 'cli-mark-read-1' }),
    );
    const repeatedRead = agentMarkEntryReadResultSchema.parse(
      await executor.execute('reading.mark_entry_read', { entryId: targetId }, { requestId: 'cli-mark-read-2' }),
    );
    expect(firstRead).toMatchObject({ success: true, data: { state: { isRead: true }, counts: { unread: 0 } } });
    expect(repeatedRead).toEqual(firstRead);
    expect(await businessEventReader.next()).toMatchObject({
      kind: 'reading.entries-changed',
      sequence: 2,
      requestId: 'cli-mark-read-1',
      change: { entryId: targetId, command: 'mark-read' },
    });
    expect(await businessEventReader.next()).toMatchObject({
      kind: 'reading.entries-changed',
      sequence: 3,
      requestId: 'cli-mark-read-2',
      change: { entryId: targetId, command: 'mark-read' },
    });

    const afterRead = agentListUnreadEntriesResultSchema.parse(
      await executor.execute('reading.list_unread_entries', {}, { requestId: 'cli-list-after-read' }),
    );
    expect(afterRead).toMatchObject({ success: true, data: { entries: [], counts: { unread: 0 } } });

    const firstUnread = agentMarkEntryUnreadResultSchema.parse(
      await executor.execute('reading.mark_entry_unread', { entryId: targetId }, { requestId: 'cli-mark-unread-1' }),
    );
    const repeatedUnread = agentMarkEntryUnreadResultSchema.parse(
      await executor.execute('reading.mark_entry_unread', { entryId: targetId }, { requestId: 'cli-mark-unread-2' }),
    );
    expect(firstUnread).toMatchObject({ success: true, data: { state: { isRead: false }, counts: { unread: 1 } } });
    expect(repeatedUnread).toEqual(firstUnread);
    expect(await businessEventReader.next()).toMatchObject({
      kind: 'reading.entries-changed',
      sequence: 4,
      requestId: 'cli-mark-unread-1',
      change: { entryId: targetId, command: 'mark-unread' },
    });
    expect(await businessEventReader.next()).toMatchObject({
      kind: 'reading.entries-changed',
      sequence: 5,
      requestId: 'cli-mark-unread-2',
      change: { entryId: targetId, command: 'mark-unread' },
    });

    const restored = agentListUnreadEntriesResultSchema.parse(
      await executor.execute('reading.list_unread_entries', {}, { requestId: 'cli-list-restored' }),
    );
    expect(restored).toMatchObject({ success: true, data: { counts: { unread: 1 } } });
    if (!restored.success) throw new Error('Expected restored unread success');
    expect(restored.data.entries.map((entry) => entry.entryId)).toEqual([targetId]);

    const missing = agentMarkEntryReadResultSchema.parse(
      await executor.execute(
        'reading.mark_entry_read',
        { entryId: 'missing-entry' },
        { requestId: 'cli-mark-missing' },
      ),
    );
    expect(missing).toMatchObject({ success: false, error: { code: 'ENTRY_NOT_FOUND' } });

    const previewInput = { mode: 'preview' as const, feedId: created.data.feedId };
    const preview = agentDeleteFeedResultSchema.parse(
      await executor.execute('feed.delete', previewInput, { requestId: 'cli-delete-preview' }),
    );
    expect(preview).toMatchObject({ success: true, data: { mode: 'preview', entryCount: 1 } });

    const commitInput = {
      mode: 'commit' as const,
      feedId: created.data.feedId,
      confirmFeedId: created.data.feedId,
      expectedEntryCount: 1,
    };
    const deleted = agentDeleteFeedResultSchema.parse(
      await executor.execute('feed.delete', commitInput, { requestId: 'cli-delete-commit' }),
    );
    expect(deleted).toMatchObject({ success: true, data: { mode: 'deleted', deletedEntryCount: 1 } });
    expect(
      agentDeleteFeedResultSchema.parse(
        await executor.execute('feed.delete', commitInput, { requestId: 'cli-delete-commit' }),
      ),
    ).toEqual(deleted);
    expect(
      agentDeleteFeedResultSchema.parse(
        await executor.execute('feed.delete', previewInput, { requestId: 'cli-delete-missing' }),
      ),
    ).toMatchObject({ success: false, error: { code: 'FEED_NOT_FOUND' } });
    expect(feedRequestCount).toBe(feedRequestsAfterSetup);
  }, 20_000);
});

function readSnapshotCount(databasePath: string): number {
  const database = new Database(databasePath, { readonly: true });
  try {
    return database.query<{ count: number }, []>('SELECT COUNT(*) AS count FROM entry_content_snapshots').get()!.count;
  } finally {
    database.close();
  }
}

function createBusinessEventReader(body: ReadableStream<Uint8Array>, abort: () => void) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffered = '';
  return {
    async next(): Promise<BusinessEventStreamFrame> {
      while (!buffered.includes('\n\n')) {
        const chunk = await reader.read();
        if (chunk.done) throw new Error('Business event stream ended before the next frame');
        buffered += decoder.decode(chunk.value, { stream: true }).replaceAll('\r\n', '\n');
      }
      const boundary = buffered.indexOf('\n\n');
      const block = buffered.slice(0, boundary);
      buffered = buffered.slice(boundary + 2);
      const fields = new Map(
        block.split('\n').map((line) => {
          const separator = line.indexOf(':');
          return [line.slice(0, separator), line.slice(separator + 1).trimStart()] as const;
        }),
      );
      const data = fields.get('data');
      const id = fields.get('id');
      if (data === undefined || id === undefined) throw new Error('Incomplete business event SSE frame');
      const frame = businessEventStreamFrameSchema.parse(JSON.parse(data));
      expect(id).toBe(frame.eventId);
      return frame;
    },
    cancel: async () => {
      abort();
      await reader.cancel();
    },
  };
}
