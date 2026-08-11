import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Database } from 'bun:sqlite';

import { afterEach, describe, expect, test } from 'bun:test';
import {
  agentListUnreadEntriesResultSchema,
  agentMarkEntryReadResultSchema,
  agentMarkEntryUnreadResultSchema,
  createFeedResponseSchema,
} from '@agent-collab/contracts';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { startServer } from '@agent-collab/server/server';

import { createBusinessApiClient, createMcpHttpApp, createReadingToolExecutor } from './index';

const noop = (): void => {};
const logger = { debug: noop, info: noop, warn: noop, error: noop, child: () => logger };
const inertTimer = { setTimeout: () => Symbol('timer'), clearTimeout: noop };

let feedFixture: Bun.Server<undefined> | undefined;
let businessServer: Awaited<ReturnType<typeof startServer>> | undefined;
let mcpServer: Bun.Server<undefined> | undefined;
let mcpClient: Client | undefined;
let closeMcpHandler: (() => Promise<void>) | undefined;
let temporaryDirectory: string | undefined;

afterEach(async () => {
  if (mcpClient !== undefined) {
    await mcpClient.close();
    mcpClient = undefined;
  }
  if (mcpServer !== undefined) {
    await mcpServer.stop(true);
    mcpServer = undefined;
  }
  if (closeMcpHandler !== undefined) {
    await closeMcpHandler();
    closeMcpHandler = undefined;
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

describe('Reading tool executor over the real business API', () => {
  test('completes unread → read twice → reread → unread twice → reread against temporary SQLite', async () => {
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
              <title>MCP fixture</title><description>fixture</description>
              <item>
                <guid>with-content</guid><title>With content</title><author>Reader</author>
                <content:encoded><![CDATA[<p>Persisted body</p>]]></content:encoded>
              </item>
              <item><guid>without-content</guid><title>Without content</title></item>
            </channel>
          </rss>`,
          { headers: { 'content-type': 'application/rss+xml' } },
        );
      },
    });
    temporaryDirectory = mkdtempSync(join(tmpdir(), 'agent-collab-mcp-'));
    const token = 'mcp-business-token';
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
    const createResponse = await fetch(`${businessOrigin}/api/feeds`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ url: `http://127.0.0.1:${feedFixture.port}/feed.xml` }),
    });
    expect(createResponse.status).toBe(201);
    createFeedResponseSchema.parse(await createResponse.json());
    const feedRequestsAfterSetup = feedRequestCount;

    const executor = createReadingToolExecutor({
      client: createBusinessApiClient({ baseUrl: new URL(businessOrigin), localApiToken: token }),
    });
    const mcp = createMcpHttpApp({ executor, serviceVersion: '0.1.0' });
    closeMcpHandler = mcp.close;
    mcpServer = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: (request) => mcp.app.fetch(request) });
    mcpClient = new Client(
      { name: 'reading-closure-client', version: '1.0.0' },
      { versionNegotiation: { mode: { pin: '2026-07-28' } } },
    );
    await mcpClient.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${mcpServer.port}/mcp`)));

    const initial = agentListUnreadEntriesResultSchema.parse(
      (
        await mcpClient.callTool({
          name: 'reading_list_unread_entries',
          arguments: {},
        })
      ).structuredContent,
    );
    expect(initial).toMatchObject({
      success: true,
      data: { includeContent: false, counts: { unread: 2 } },
    });
    if (!initial.success) throw new Error('Expected initial unread success');
    expect(initial.data.entries.map((item) => item.title).toSorted()).toEqual(['With content', 'Without content']);
    for (const item of initial.data.entries) {
      expect(Object.keys(item).toSorted()).toEqual([
        'author',
        'entryId',
        'feedId',
        'publishedAtMs',
        'sourceKey',
        'state',
        'title',
      ]);
    }

    const explicitWithoutContent = agentListUnreadEntriesResultSchema.parse(
      (
        await mcpClient.callTool({
          name: 'reading_list_unread_entries',
          arguments: { includeContent: false },
        })
      ).structuredContent,
    );
    expect(explicitWithoutContent).toEqual(initial);

    const firstPage = agentListUnreadEntriesResultSchema.parse(
      (
        await mcpClient.callTool({
          name: 'reading_list_unread_entries',
          arguments: { limit: 1 },
        })
      ).structuredContent,
    );
    if (!firstPage.success) throw new Error('Expected first paginated unread result');
    expect(firstPage.data.entries).toHaveLength(1);
    expect(firstPage.data.nextCursor).not.toBeNull();
    const secondPage = agentListUnreadEntriesResultSchema.parse(
      (
        await mcpClient.callTool({
          name: 'reading_list_unread_entries',
          arguments: { limit: 1, cursor: firstPage.data.nextCursor },
        })
      ).structuredContent,
    );
    if (!secondPage.success) throw new Error('Expected second paginated unread result');
    expect(secondPage.data.entries).toHaveLength(1);
    expect(secondPage.data.entries[0]?.entryId).not.toBe(firstPage.data.entries[0]?.entryId);
    expect(secondPage.data.counts).toEqual(firstPage.data.counts);

    const snapshotCountBeforeContent = readSnapshotCount(join(temporaryDirectory, 'business.sqlite'));

    const withContent = agentListUnreadEntriesResultSchema.parse(
      (
        await mcpClient.callTool({
          name: 'reading_list_unread_entries',
          arguments: { includeContent: true },
        })
      ).structuredContent,
    );
    expect(withContent).toMatchObject({ success: true, data: { includeContent: true } });
    if (!withContent.success) throw new Error('Expected content unread success');
    if (!withContent.data.includeContent) throw new Error('Expected projected Entry content');
    expect(
      withContent.data.entries
        .map((item) => ({ title: item.title, content: item.content }))
        .toSorted((left, right) => (left.title < right.title ? -1 : left.title > right.title ? 1 : 0)),
    ).toEqual([
      {
        title: 'With content',
        content: {
          contentAvailable: true,
          source: 'feed-html',
          contentHtml: '<p>Persisted body</p>',
          contentText: null,
        },
      },
      {
        title: 'Without content',
        content: { contentAvailable: false, source: 'none', contentHtml: null, contentText: null },
      },
    ]);
    expect(feedRequestCount).toBe(feedRequestsAfterSetup);
    expect(readSnapshotCount(join(temporaryDirectory, 'business.sqlite'))).toBe(snapshotCountBeforeContent);

    const targetId = withContent.data.entries.find((item) => item.title === 'With content')?.entryId;
    if (targetId === undefined) throw new Error('Expected the content fixture Entry');
    const firstRead = agentMarkEntryReadResultSchema.parse(
      (
        await mcpClient.callTool({
          name: 'reading_mark_entry_read',
          arguments: { entryId: targetId },
        })
      ).structuredContent,
    );
    const repeatedRead = agentMarkEntryReadResultSchema.parse(
      (
        await mcpClient.callTool({
          name: 'reading_mark_entry_read',
          arguments: { entryId: targetId },
        })
      ).structuredContent,
    );
    expect(firstRead).toMatchObject({ success: true, data: { state: { isRead: true }, counts: { unread: 1 } } });
    expect(repeatedRead).toEqual(firstRead);

    const afterRead = agentListUnreadEntriesResultSchema.parse(
      (
        await mcpClient.callTool({
          name: 'reading_list_unread_entries',
          arguments: {},
        })
      ).structuredContent,
    );
    expect(afterRead).toMatchObject({ success: true, data: { counts: { unread: 1 } } });
    if (!afterRead.success) throw new Error('Expected unread success after mark-read');
    expect(afterRead.data.entries.map((item) => item.entryId)).not.toContain(targetId);

    const firstUnread = agentMarkEntryUnreadResultSchema.parse(
      (
        await mcpClient.callTool({
          name: 'reading_mark_entry_unread',
          arguments: { entryId: targetId },
        })
      ).structuredContent,
    );
    const repeatedUnread = agentMarkEntryUnreadResultSchema.parse(
      (
        await mcpClient.callTool({
          name: 'reading_mark_entry_unread',
          arguments: { entryId: targetId },
        })
      ).structuredContent,
    );
    expect(firstUnread).toMatchObject({ success: true, data: { state: { isRead: false }, counts: { unread: 2 } } });
    expect(repeatedUnread).toEqual(firstUnread);

    const restored = agentListUnreadEntriesResultSchema.parse(
      (
        await mcpClient.callTool({
          name: 'reading_list_unread_entries',
          arguments: {},
        })
      ).structuredContent,
    );
    expect(restored).toMatchObject({ success: true, data: { counts: { unread: 2 } } });
    if (!restored.success) throw new Error('Expected restored unread success');
    expect(restored.data.entries.map((item) => item.entryId)).toContain(targetId);
    expect(feedRequestCount).toBe(feedRequestsAfterSetup);

    const invalidCursorCall = await mcpClient.callTool({
      name: 'reading_list_unread_entries',
      arguments: { cursor: 'not-a-reading-cursor' },
    });
    expect(invalidCursorCall.isError).toBe(true);
    expect(agentListUnreadEntriesResultSchema.parse(invalidCursorCall.structuredContent)).toMatchObject({
      success: false,
      error: { code: 'INVALID_REQUEST' },
    });

    const missingEntryCall = await mcpClient.callTool({
      name: 'reading_mark_entry_read',
      arguments: { entryId: 'missing-entry' },
    });
    expect(missingEntryCall.isError).toBe(true);
    expect(agentMarkEntryReadResultSchema.parse(missingEntryCall.structuredContent)).toMatchObject({
      success: false,
      error: { code: 'ENTRY_NOT_FOUND' },
    });
    const malformedWrite = await mcpClient.callTool({
      name: 'reading_mark_entry_read',
      arguments: { entryId: '', command: 'mark-read' },
    });
    expect(malformedWrite.isError).toBe(true);
    const afterFailedWrites = agentListUnreadEntriesResultSchema.parse(
      (
        await mcpClient.callTool({
          name: 'reading_list_unread_entries',
          arguments: {},
        })
      ).structuredContent,
    );
    expect(afterFailedWrites).toMatchObject({ success: true, data: { counts: { unread: 2 } } });
    if (!afterFailedWrites.success) throw new Error('Expected unchanged unread facts after failed writes');
    expect(afterFailedWrites.data.entries.map((item) => item.entryId)).toContain(targetId);

    const corruptDatabase = new Database(join(temporaryDirectory, 'business.sqlite'));
    try {
      corruptDatabase.query('DELETE FROM entry_revisions WHERE entry_id = ?').run(targetId);
    } finally {
      corruptDatabase.close();
    }
    const failedContentCall = await mcpClient.callTool({
      name: 'reading_list_unread_entries',
      arguments: { includeContent: true },
    });
    expect(failedContentCall.isError).toBe(true);
    expect(agentListUnreadEntriesResultSchema.parse(failedContentCall.structuredContent)).toMatchObject({
      success: false,
      error: { code: 'BUSINESS_API_ERROR' },
    });

    await businessServer.close();
    businessServer = undefined;
    const unavailableCall = await mcpClient.callTool({
      name: 'reading_list_unread_entries',
      arguments: {},
    });
    expect(unavailableCall.isError).toBe(true);
    expect(agentListUnreadEntriesResultSchema.parse(unavailableCall.structuredContent)).toMatchObject({
      success: false,
    });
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
