import { describe, expect, test } from 'bun:test';

import {
  AGENT_COLLAB_CLI_CLIENT_NAME,
  AGENT_CAPABILITY_REGISTRY,
  MCP_DEFAULT_PORT,
  agentCapabilityRegistrySchema,
  agentCreateFeedInputSchema,
  agentCreateFeedResultSchema,
  agentDeleteFeedInputSchema,
  agentDeleteFeedResultSchema,
  agentListUnreadEntriesInputSchema,
  agentListUnreadEntriesResultSchema,
  agentMarkEntryReadInputSchema,
  agentMarkEntryReadResultSchema,
  agentMarkEntryUnreadResultSchema,
  mcpServiceConfigV1Schema,
  mcpServiceErrorCodeSchema,
  mcpServiceErrorSchema,
  mcpServiceErrorStageSchema,
  mcpServiceStatusSchema,
  mcpSidecarFailureEventSchema,
  mcpSidecarReadyEventSchema,
  type McpServiceErrorCode,
  type McpServiceErrorStage,
} from './index';

const counts = { inbox: 1, unread: 1, favorite: 0, later: 0, archive: 0 };
const unreadState = {
  entryId: 'entry-1',
  isRead: false,
  readAtMs: null,
  isStarred: false,
  starredAtMs: null,
  isSavedForLater: false,
  savedForLaterAtMs: null,
  isArchived: false,
  archivedAtMs: null,
};

describe('public Agent and MCP contracts', () => {
  test('accepts only the documented stage set for every MCP service error code', () => {
    const allowedStages = {
      MCP_INVALID_CONFIG: ['configuration'],
      MCP_PORT_IN_USE: ['listen'],
      MCP_SIDECAR_MISSING: ['resolve-executable'],
      MCP_DEPENDENCY_UNAVAILABLE: ['dependency'],
      MCP_STARTUP_TIMEOUT: ['startup'],
      MCP_STARTUP_FAILED: ['spawn', 'listen', 'startup'],
      MCP_RUNTIME_INTERRUPTED: ['runtime'],
      MCP_STOP_TIMEOUT: ['shutdown'],
      MCP_CONFIG_READ_FAILED: ['persist'],
      MCP_CONFIG_WRITE_FAILED: ['persist'],
    } as const satisfies Record<McpServiceErrorCode, readonly McpServiceErrorStage[]>;

    expect(Object.keys(allowedStages)).toEqual(mcpServiceErrorCodeSchema.options);

    for (const code of mcpServiceErrorCodeSchema.options) {
      const validStages = allowedStages[code];
      for (const stage of mcpServiceErrorStageSchema.options) {
        const error = { code, stage, message: 'MCP service error', exitCode: null };
        if ((validStages as readonly string[]).includes(stage)) {
          expect(mcpServiceErrorSchema.safeParse(error)).toMatchObject({ success: true, data: error });
        } else {
          expect(mcpServiceErrorSchema.safeParse(error).success).toBe(false);
        }
      }
    }
  });

  test('strictly parses versioned MCP configuration and all six lifecycle states', () => {
    expect(mcpServiceConfigV1Schema.parse({ version: 1, enabled: true, port: MCP_DEFAULT_PORT })).toEqual({
      version: 1,
      enabled: true,
      port: 49_051,
    });
    expect(() => mcpServiceConfigV1Schema.parse({ version: 1, enabled: true, port: 1_023 })).toThrow();
    expect(() => mcpServiceConfigV1Schema.parse({ version: 1, enabled: true, port: 65_536 })).toThrow();
    expect(() =>
      mcpServiceConfigV1Schema.parse({ version: 1, enabled: true, port: MCP_DEFAULT_PORT, host: '0.0.0.0' }),
    ).toThrow();

    expect(mcpServiceStatusSchema.parse({ status: 'disabled' })).toEqual({ status: 'disabled' });
    expect(mcpServiceStatusSchema.parse({ status: 'starting' }).status).toBe('starting');
    expect(
      mcpServiceStatusSchema.parse({
        status: 'ready',
        endpoint: `http://127.0.0.1:${MCP_DEFAULT_PORT}/mcp`,
      }).status,
    ).toBe('ready');
    expect(mcpServiceStatusSchema.parse({ status: 'restarting' }).status).toBe('restarting');
    expect(AGENT_COLLAB_CLI_CLIENT_NAME).toBe('@agent-collab/cli');
    for (const status of ['failed', 'interrupted'] as const) {
      expect(
        mcpServiceStatusSchema.parse({
          status,
          error: {
            code: status === 'failed' ? 'MCP_STARTUP_FAILED' : 'MCP_RUNTIME_INTERRUPTED',
            stage: status === 'failed' ? 'startup' : 'runtime',
            message: status === 'failed' ? 'The MCP service failed to start' : 'The MCP service stopped unexpectedly',
            exitCode: status === 'failed' ? 1 : null,
          },
        }).status,
      ).toBe(status);
    }
    expect(() =>
      mcpServiceStatusSchema.parse({
        status: 'ready',
        endpoint: `http://127.0.0.1:${MCP_DEFAULT_PORT}/mcp`,
        error: { message: 'wrong' },
      }),
    ).toThrow();
    expect(() =>
      mcpServiceStatusSchema.parse({
        status: 'failed',
        error: {
          code: 'MCP_RUNTIME_INTERRUPTED',
          stage: 'runtime',
          message: 'The MCP service stopped unexpectedly',
          exitCode: 1,
        },
      }),
    ).toThrow();
    expect(() =>
      mcpServiceStatusSchema.parse({
        status: 'interrupted',
        error: {
          code: 'MCP_STARTUP_FAILED',
          stage: 'startup',
          message: 'The MCP service failed to start',
          exitCode: 1,
        },
      }),
    ).toThrow();
  });

  test('keeps ready and failure events independent, strict, and free of connection secrets', () => {
    expect(
      mcpSidecarReadyEventSchema.parse({
        type: 'mcp-sidecar-ready',
        protocolVersion: 1,
        host: '127.0.0.1',
        port: MCP_DEFAULT_PORT,
        pid: 123,
        serviceName: '@agent-collab/mcp',
        serviceVersion: '0.1.0',
      }),
    ).toMatchObject({ type: 'mcp-sidecar-ready', host: '127.0.0.1' });
    expect(
      mcpSidecarFailureEventSchema.parse({
        type: 'mcp-sidecar-failure',
        protocolVersion: 1,
        stage: 'listen',
        error: {
          code: 'MCP_PORT_IN_USE',
          message: 'The configured MCP port is already in use',
        },
      }),
    ).toMatchObject({ type: 'mcp-sidecar-failure', stage: 'listen' });
    expect(() =>
      mcpSidecarFailureEventSchema.parse({
        type: 'mcp-sidecar-failure',
        protocolVersion: 1,
        stage: 'listen',
        error: { code: 'MCP_PORT_IN_USE', message: 'failed', token: 'secret' },
      }),
    ).toThrow();
    expect(() =>
      mcpSidecarFailureEventSchema.parse({
        type: 'mcp-sidecar-failure',
        protocolVersion: 1,
        stage: 'startup',
        error: { code: 'MCP_CONFIG_WRITE_FAILED', message: 'failed' },
      }),
    ).toThrow();
  });

  test('owns one ordered capability registry with stable tool mappings, risks, and MCP annotations', () => {
    expect(agentCapabilityRegistrySchema.parse([...AGENT_CAPABILITY_REGISTRY])).toEqual([...AGENT_CAPABILITY_REGISTRY]);
    expect(
      AGENT_CAPABILITY_REGISTRY.map(({ id, toolName, risk, annotations }) => ({ id, toolName, risk, annotations })),
    ).toEqual([
      {
        id: 'reading.list_unread_entries',
        toolName: 'reading_list_unread_entries',
        risk: 'read',
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      {
        id: 'reading.mark_entry_read',
        toolName: 'reading_mark_entry_read',
        risk: 'reversible-write',
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      {
        id: 'reading.mark_entry_unread',
        toolName: 'reading_mark_entry_unread',
        risk: 'reversible-write',
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      {
        id: 'feed.create',
        toolName: 'feed_create',
        risk: 'network-write',
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: true,
        },
      },
      {
        id: 'feed.delete',
        toolName: 'feed_delete',
        risk: 'destructive-write',
        annotations: {
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
    ]);
    expect(() =>
      agentCapabilityRegistrySchema.parse([
        AGENT_CAPABILITY_REGISTRY[0],
        { ...AGENT_CAPABILITY_REGISTRY[1], toolName: AGENT_CAPABILITY_REGISTRY[0].toolName },
      ]),
    ).toThrow();
  });

  test('strictly parses Feed create/delete inputs and their public results', () => {
    expect(agentCreateFeedInputSchema.parse({ url: 'https://example.com/feed.xml' })).toEqual({
      url: 'https://example.com/feed.xml',
    });
    expect(() => agentCreateFeedInputSchema.parse({ url: 'file:///tmp/feed.xml' })).toThrow();
    expect(() =>
      agentCreateFeedInputSchema.parse({ url: 'https://example.com/feed.xml', folderId: 'folder-1' }),
    ).toThrow();

    expect(agentDeleteFeedInputSchema.parse({ mode: 'preview', feedId: 'feed-1' })).toEqual({
      mode: 'preview',
      feedId: 'feed-1',
    });
    expect(
      agentDeleteFeedInputSchema.parse({
        mode: 'commit',
        feedId: 'feed-1',
        confirmFeedId: 'feed-1',
        expectedEntryCount: 2,
      }),
    ).toMatchObject({ mode: 'commit', expectedEntryCount: 2 });
    expect(() =>
      agentDeleteFeedInputSchema.parse({ mode: 'commit', feedId: 'feed-1', confirmFeedId: 'feed-1' }),
    ).toThrow();
    expect(() =>
      agentDeleteFeedInputSchema.parse({
        mode: 'commit',
        feedId: 'feed-1',
        confirmFeedId: 'feed-2',
        expectedEntryCount: 2,
      }),
    ).toThrow();

    expect(
      agentCreateFeedResultSchema.parse({
        success: true,
        data: {
          feedId: 'feed-1',
          url: 'https://example.com/feed.xml',
          title: 'Example feed',
          format: 'rss',
          entryCount: 2,
          status: 'updated',
          insertedEntryCount: 2,
          ruleEvaluationStatus: 'pending',
        },
      }),
    ).toMatchObject({ success: true, data: { feedId: 'feed-1', entryCount: 2 } });
    expect(
      agentDeleteFeedResultSchema.parse({
        success: true,
        data: {
          mode: 'preview',
          feed: { id: 'feed-1', title: 'Example feed', url: 'https://example.com/feed.xml' },
          entryCount: 2,
        },
      }),
    ).toMatchObject({ success: true, data: { mode: 'preview', entryCount: 2 } });
    expect(
      agentDeleteFeedResultSchema.parse({
        success: true,
        data: { mode: 'deleted', feedId: 'feed-1', deletedEntryCount: 2, deletedAtMs: 100 },
      }),
    ).toMatchObject({ success: true, data: { mode: 'deleted', deletedEntryCount: 2 } });
  });

  test('strictly parses the three tool inputs and rejects empty ids or unknown fields', () => {
    expect(agentListUnreadEntriesInputSchema.parse({})).toEqual({ limit: 50, includeContent: false });
    expect(agentListUnreadEntriesInputSchema.parse({ limit: 5, cursor: 'cursor-1', includeContent: true })).toEqual({
      limit: 5,
      cursor: 'cursor-1',
      includeContent: true,
    });
    expect(() => agentListUnreadEntriesInputSchema.parse({ limit: 5, summary: true })).toThrow();
    expect(agentMarkEntryReadInputSchema.parse({ entryId: 'entry-1' })).toEqual({ entryId: 'entry-1' });
    expect(() => agentMarkEntryReadInputSchema.parse({ entryId: '   ' })).toThrow();
    expect(() => agentMarkEntryReadInputSchema.parse({ entryId: 'entry-1', command: 'mark-read' })).toThrow();
  });

  test('rejects unread list results whose content mode or reading fact is inconsistent', () => {
    const baseEntry = {
      entryId: 'entry-1',
      feedId: 'feed-1',
      sourceKey: 'source-1',
      title: 'Entry title',
      author: null,
      publishedAtMs: null,
      state: unreadState,
    };
    const withoutContent = {
      success: true as const,
      data: { includeContent: false as const, entries: [baseEntry], nextCursor: null, counts },
    };
    expect(agentListUnreadEntriesResultSchema.parse(withoutContent)).toEqual(withoutContent);
    expect(() =>
      agentListUnreadEntriesResultSchema.parse({
        success: true,
        data: {
          ...withoutContent.data,
          entries: [{ ...baseEntry, content: { contentAvailable: false, source: 'none' } }],
        },
      }),
    ).toThrow();

    const withContent = {
      success: true as const,
      data: {
        includeContent: true as const,
        entries: [
          {
            ...baseEntry,
            content: {
              contentAvailable: true as const,
              source: 'feed-text' as const,
              contentHtml: null,
              contentText: 'Persisted body',
            },
          },
        ],
        nextCursor: null,
        counts,
      },
    };
    expect(agentListUnreadEntriesResultSchema.parse(withContent)).toEqual(withContent);
    expect(() =>
      agentListUnreadEntriesResultSchema.parse({
        success: true,
        data: {
          ...withContent.data,
          entries: [
            {
              ...baseEntry,
              content: {
                contentAvailable: true,
                source: 'feed-summary',
                contentHtml: null,
                contentText: 'Summary is not Agent content',
              },
            },
          ],
        },
      }),
    ).toThrow();
    expect(() =>
      agentListUnreadEntriesResultSchema.parse({
        ...withContent,
        data: { ...withContent.data, entries: [{ ...baseEntry, state: { ...unreadState, isRead: true } }] },
      }),
    ).toThrow();
  });

  test('requires write results to confirm the requested reading state and keeps failures machine-readable', () => {
    const readResult = {
      success: true as const,
      data: { state: { ...unreadState, isRead: true, readAtMs: 500 }, counts: { ...counts, unread: 0 } },
    };
    expect(agentMarkEntryReadResultSchema.parse(readResult)).toEqual(readResult);
    expect(() => agentMarkEntryUnreadResultSchema.parse(readResult)).toThrow();
    expect(
      agentMarkEntryUnreadResultSchema.parse({ success: true, data: { state: unreadState, counts } }),
    ).toMatchObject({ success: true, data: { state: { isRead: false } } });
    expect(
      agentMarkEntryReadResultSchema.parse({
        success: false,
        error: {
          version: 1,
          code: 'ENTRY_NOT_FOUND',
          message: 'The requested Entry does not exist',
          requestId: 'request-1',
        },
      }),
    ).toMatchObject({ success: false, error: { code: 'ENTRY_NOT_FOUND' } });
    expect(() =>
      agentMarkEntryReadResultSchema.parse({
        success: false,
        error: {
          version: 1,
          code: 'ENTRY_NOT_FOUND',
          message: 'The requested Entry does not exist',
          requestId: '   ',
        },
      }),
    ).toThrow();
    expect(() =>
      agentMarkEntryReadResultSchema.parse({
        success: false,
        error: {
          version: 1,
          code: 'ENTRY_NOT_FOUND',
          message: 'missing entry-1',
          requestId: 'request-1',
          entryId: 'entry-1',
        },
      }),
    ).toThrow();
  });
});
