import { afterEach, describe, expect, test } from 'bun:test';
import {
  agentCreateFeedResultSchema,
  agentDeleteFeedResultSchema,
  agentListUnreadEntriesResultSchema,
  agentMarkEntryReadResultSchema,
  agentRequestIdSchema,
  agentToolErrorEnvelopeSchema,
} from '@agent-collab/contracts';
import type { AgentCapabilityId, AgentCommandResultById, CommandExecutor } from '@agent-collab/cli/command-core';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

import { createMcpHttpApp } from './protocol';

let server: Bun.Server<undefined> | undefined;
let closeHandler: (() => Promise<void>) | undefined;

afterEach(async () => {
  if (server !== undefined) {
    await server.stop(true);
    server = undefined;
  }
  if (closeHandler !== undefined) {
    await closeHandler();
    closeHandler = undefined;
  }
});

describe('MCP command adapter', () => {
  test('passes modern and legacy calls to the same generic command executor with raw input and request id', async () => {
    const calls: Array<{ id: AgentCapabilityId; input: unknown; requestId: string }> = [];
    const executor: CommandExecutor = {
      execute: async (id, input, context) => {
        calls.push({ id, input, requestId: context.requestId });
        if (id === 'feed.create') {
          return agentCreateFeedResultSchema.parse({
            success: true,
            data: {
              feedId: 'feed-1',
              url: 'https://example.com/feed.xml',
              title: 'Example feed',
              format: 'rss',
              entryCount: 1,
              status: 'updated',
              insertedEntryCount: 1,
              ruleEvaluationStatus: 'pending',
            },
          }) as AgentCommandResultById[typeof id];
        }
        if (id === 'feed.delete') {
          const parsedInput = input as { mode?: string; feedId?: string };
          return agentDeleteFeedResultSchema.parse(
            parsedInput.mode === 'preview'
              ? {
                  success: true,
                  data: {
                    mode: 'preview',
                    feed: {
                      id: parsedInput.feedId,
                      title: 'Example feed',
                      url: 'https://example.com/feed.xml',
                    },
                    entryCount: 1,
                  },
                }
              : {
                  success: true,
                  data: { mode: 'deleted', feedId: parsedInput.feedId, deletedEntryCount: 1, deletedAtMs: 100 },
                },
          ) as AgentCommandResultById[typeof id];
        }
        if (id === 'reading.list_unread_entries') {
          return agentListUnreadEntriesResultSchema.parse({
            success: true,
            data: {
              includeContent: false,
              entries: [],
              nextCursor: null,
              counts: { inbox: 0, unread: 0, favorite: 0, later: 0, archive: 0 },
            },
          }) as AgentCommandResultById[typeof id];
        }
        if (id !== 'reading.mark_entry_read') {
          throw new Error('This fixture only accepts mark-read');
        }
        const parsedInput = typeof input === 'object' && input !== null ? input : {};
        if ('entryId' in parsedInput && parsedInput.entryId === 'wrong-request-id') {
          return agentToolErrorEnvelopeSchema.parse({
            success: false,
            error: {
              version: 1,
              code: 'ENTRY_NOT_FOUND',
              message: 'The requested Entry does not exist',
              requestId: 'different-request',
            },
          }) as AgentCommandResultById[typeof id];
        }
        if (!('entryId' in parsedInput) || parsedInput.entryId !== 'entry-1' || Object.keys(parsedInput).length !== 1) {
          return agentToolErrorEnvelopeSchema.parse({
            success: false,
            error: {
              version: 1,
              code: 'INVALID_REQUEST',
              message: 'The tool input is invalid',
              requestId: context.requestId,
            },
          }) as AgentCommandResultById[typeof id];
        }
        return agentMarkEntryReadResultSchema.parse({
          success: true,
          data: {
            state: {
              entryId: 'entry-1',
              isRead: true,
              readAtMs: 1,
              isStarred: false,
              starredAtMs: null,
              isSavedForLater: false,
              savedForLaterAtMs: null,
              isArchived: false,
              archivedAtMs: null,
            },
            counts: { inbox: 1, unread: 0, favorite: 0, later: 0, archive: 0 },
          },
        }) as AgentCommandResultById[typeof id];
      },
    };
    const mcp = createMcpHttpApp({ executor, serviceVersion: '0.1.0' });
    closeHandler = mcp.close;
    server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: (request) => mcp.app.fetch(request) });
    const endpoint = new URL(`http://127.0.0.1:${server.port}/mcp`);
    const modern = new Client(
      { name: 'modern-adapter-test', version: '1.0.0' },
      { versionNegotiation: { mode: { pin: '2026-07-28' } } },
    );
    const legacy = new Client(
      { name: 'legacy-adapter-test', version: '1.0.0' },
      { versionNegotiation: { mode: 'legacy' } },
    );

    try {
      await modern.connect(
        new StreamableHTTPClientTransport(endpoint, {
          requestInit: { headers: { 'x-request-id': 'modern-adapter-request' } },
        }),
      );
      await legacy.connect(
        new StreamableHTTPClientTransport(endpoint, {
          requestInit: { headers: { 'x-request-id': 'legacy-adapter-request' } },
        }),
      );

      await modern.callTool({ name: 'reading_list_unread_entries', arguments: {} });
      await legacy.callTool({ name: 'reading_list_unread_entries', arguments: {} });

      const modernResult = await modern.callTool({
        name: 'reading_mark_entry_read',
        arguments: { entryId: 'entry-1' },
      });
      const legacyResult = await legacy.callTool({
        name: 'reading_mark_entry_read',
        arguments: { entryId: 'entry-1' },
      });
      expect(modernResult.structuredContent).toEqual(legacyResult.structuredContent);
      expect(modernResult.content).toEqual([{ type: 'text', text: JSON.stringify(modernResult.structuredContent) }]);
      expect(legacyResult.content).toEqual([{ type: 'text', text: JSON.stringify(legacyResult.structuredContent) }]);

      const modernCreate = await modern.callTool({
        name: 'feed_create',
        arguments: { url: 'https://example.com/feed.xml' },
      });
      const legacyCreate = await legacy.callTool({
        name: 'feed_create',
        arguments: { url: 'https://example.com/feed.xml' },
      });
      expect(modernCreate.structuredContent).toEqual(legacyCreate.structuredContent);
      const modernPreview = await modern.callTool({
        name: 'feed_delete',
        arguments: { mode: 'preview', feedId: 'feed-1' },
      });
      const legacyPreview = await legacy.callTool({
        name: 'feed_delete',
        arguments: { mode: 'preview', feedId: 'feed-1' },
      });
      expect(modernPreview.structuredContent).toEqual(legacyPreview.structuredContent);

      const malformed = await modern.callTool({
        name: 'reading_mark_entry_read',
        arguments: { entryId: '', extra: true },
      });
      expect(malformed.isError).toBe(true);
      expect(agentToolErrorEnvelopeSchema.parse(malformed.structuredContent)).toMatchObject({
        success: false,
        error: { code: 'INVALID_REQUEST', requestId: 'modern-adapter-request' },
      });
      const mismatchedRequestResult = await modern.callTool({
        name: 'reading_mark_entry_read',
        arguments: { entryId: 'wrong-request-id' },
      });
      expect(mismatchedRequestResult.isError).toBe(true);
      expect(mismatchedRequestResult.structuredContent).toBeUndefined();
    } finally {
      await Promise.all([modern.close(), legacy.close()]);
    }

    expect(calls).toEqual([
      {
        id: 'reading.list_unread_entries',
        input: {},
        requestId: 'modern-adapter-request',
      },
      {
        id: 'reading.list_unread_entries',
        input: {},
        requestId: 'legacy-adapter-request',
      },
      {
        id: 'reading.mark_entry_read',
        input: { entryId: 'entry-1' },
        requestId: 'modern-adapter-request',
      },
      {
        id: 'reading.mark_entry_read',
        input: { entryId: 'entry-1' },
        requestId: 'legacy-adapter-request',
      },
      {
        id: 'feed.create',
        input: { url: 'https://example.com/feed.xml' },
        requestId: 'modern-adapter-request',
      },
      {
        id: 'feed.create',
        input: { url: 'https://example.com/feed.xml' },
        requestId: 'legacy-adapter-request',
      },
      {
        id: 'feed.delete',
        input: { mode: 'preview', feedId: 'feed-1' },
        requestId: 'modern-adapter-request',
      },
      {
        id: 'feed.delete',
        input: { mode: 'preview', feedId: 'feed-1' },
        requestId: 'legacy-adapter-request',
      },
      {
        id: 'reading.mark_entry_read',
        input: { entryId: '', extra: true },
        requestId: 'modern-adapter-request',
      },
      {
        id: 'reading.mark_entry_read',
        input: { entryId: 'wrong-request-id' },
        requestId: 'modern-adapter-request',
      },
    ]);
    for (const call of calls) expect(agentRequestIdSchema.safeParse(call.requestId).success).toBe(true);
  });
});
