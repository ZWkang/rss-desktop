import { describe, expect, test } from 'bun:test';
import type { AgentListUnreadEntriesResult } from '@agent-collab/contracts';

import {
  CliTransportError,
  createMcpCommandExecutor,
  hasConsistentToolErrorFlag,
  parseMcpCommandResult,
} from '../src/mcp-command-executor';

const listSuccess: AgentListUnreadEntriesResult = {
  success: true,
  data: {
    includeContent: false,
    entries: [],
    nextCursor: null,
    counts: { inbox: 0, unread: 0, favorite: 0, later: 0, archive: 0 },
  },
};

describe('remote MCP command result boundary', () => {
  test('requires isError for failures and forbids it for successes', () => {
    expect(hasConsistentToolErrorFlag(undefined, true)).toBe(true);
    expect(hasConsistentToolErrorFlag(false, true)).toBe(true);
    expect(hasConsistentToolErrorFlag(true, true)).toBe(false);
    expect(hasConsistentToolErrorFlag(true, false)).toBe(true);
    expect(hasConsistentToolErrorFlag(false, false)).toBe(false);
    expect(hasConsistentToolErrorFlag(undefined, false)).toBe(false);
  });

  test('rejects a valid error envelope that belongs to another request', () => {
    expect(() =>
      parseMcpCommandResult(
        'reading.mark_entry_read',
        {
          success: false,
          error: {
            version: 1,
            code: 'ENTRY_NOT_FOUND',
            message: 'The requested Entry does not exist',
            requestId: 'wrong-request',
          },
        },
        true,
        'expected-request',
      ),
    ).toThrow(CliTransportError);
  });

  test('connects, lists tools, verifies the registry tool, and only then calls it', async () => {
    const events: string[] = [];
    const executor = createMcpCommandExecutor(
      {
        endpoint: new URL('http://127.0.0.1:49051/mcp'),
        clientInfo: { name: 'test-client', version: '1.0.0' },
      },
      {
        client: createClientFixture(events),
        createTransport: () => ({}) as never,
      },
    );

    expect(
      await executor.execute('reading.list_unread_entries', {}, { requestId: 'official-list-before-call' }),
    ).toEqual(listSuccess);
    expect(events).toEqual(['connect', 'list', 'call']);
    await executor.close();
  });

  test('rejects a registry tool that the endpoint does not advertise', async () => {
    const events: string[] = [];
    const executor = createMcpCommandExecutor(
      {
        endpoint: new URL('http://127.0.0.1:49051/mcp'),
        clientInfo: { name: 'test-client', version: '1.0.0' },
      },
      {
        client: createClientFixture(events, { advertisedToolName: 'some_other_tool' }),
        createTransport: () => ({}) as never,
      },
    );

    const error = await captureError(() =>
      executor.execute('reading.list_unread_entries', {}, { requestId: 'missing-advertised-tool' }),
    );
    expect(error).toBeInstanceOf(CliTransportError);
    expect(events).toEqual(['connect', 'list']);
    await executor.close();
  });

  test('retains redacted SDK causes for connect, list, call, and close failures', async () => {
    for (const stage of ['connect', 'list', 'call', 'close'] as const) {
      const sdkError = new Error(`private ${stage} SDK detail`);
      const executor = createMcpCommandExecutor(
        {
          endpoint: new URL('http://127.0.0.1:49051/mcp'),
          clientInfo: { name: 'test-client', version: '1.0.0' },
        },
        {
          client: createClientFixture([], { failure: { stage, error: sdkError } }),
          createTransport: () => ({}) as never,
        },
      );

      const error = await captureError(() =>
        stage === 'close'
          ? executor.close()
          : executor.execute('reading.list_unread_entries', {}, { requestId: `failed-${stage}` }),
      );
      expect(error).toBeInstanceOf(CliTransportError);
      expect((error as CliTransportError).cause).toBe(sdkError);
      expect((error as Error).message).not.toContain(`private ${stage} SDK detail`);
    }
  });
});

function createClientFixture(
  events: string[],
  options: {
    advertisedToolName?: string;
    failure?: { stage: 'connect' | 'list' | 'call' | 'close'; error: Error };
  } = {},
) {
  const fail = (stage: 'connect' | 'list' | 'call' | 'close') => {
    events.push(stage);
    if (options.failure?.stage === stage) throw options.failure.error;
  };
  return {
    connect: async () => fail('connect'),
    listTools: async () => {
      fail('list');
      return { tools: [{ name: options.advertisedToolName ?? 'reading_list_unread_entries' }] };
    },
    callTool: async () => {
      fail('call');
      return { content: [], structuredContent: listSuccess, isError: false };
    },
    close: async () => fail('close'),
  } as never;
}

async function captureError(action: () => Promise<unknown>): Promise<unknown> {
  try {
    await action();
  } catch (error) {
    return error;
  }
  throw new Error('Expected action to reject');
}
