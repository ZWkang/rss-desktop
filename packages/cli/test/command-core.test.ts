import { describe, expect, test } from 'bun:test';

import { AGENT_CAPABILITY_REGISTRY } from '@agent-collab/contracts';

import {
  BusinessApiError,
  CLI_COMMAND_REGISTRY,
  createCommandExecutor,
  type BusinessApiClient,
} from '../src/command-core';

describe('CLI command registry', () => {
  test('binds every capability exactly once in contract order with a unique argv path', () => {
    expect(CLI_COMMAND_REGISTRY.map((command) => command.id)).toEqual(
      AGENT_CAPABILITY_REGISTRY.map((capability) => capability.id),
    );

    const argvPaths = CLI_COMMAND_REGISTRY.map((command) => command.argvPath.join(' '));
    expect(new Set(argvPaths).size).toBe(argvPaths.length);
    expect(argvPaths).toEqual(['reading list-unread', 'reading mark-read', 'reading mark-unread']);
  });
});

describe('CLI command executor input boundary', () => {
  test('returns the shared INVALID_REQUEST envelope before performing business I/O', async () => {
    let requestCount = 0;
    const client: BusinessApiClient = {
      request: () => {
        requestCount += 1;
        throw new Error('Business I/O must not run for malformed input');
      },
    };
    const executor = createCommandExecutor({ client });

    for (const [id, input] of [
      ['reading.list_unread_entries', { limit: 0 }],
      ['reading.mark_entry_read', { entryId: '' }],
      ['reading.mark_entry_unread', { entryId: 'entry-1', extra: true }],
    ] as const) {
      expect(await executor.execute(id, input, { requestId: 'request-invalid-input' })).toEqual({
        success: false,
        error: {
          version: 1,
          code: 'INVALID_REQUEST',
          message: 'The tool input is invalid',
          requestId: 'request-invalid-input',
        },
      });
    }
    expect(requestCount).toBe(0);
  });

  test('rejects a business-client error that belongs to another request', async () => {
    const client: BusinessApiClient = {
      request: async () => {
        throw new BusinessApiError('ENTRY_NOT_FOUND', 'wrong-request', 'The requested Entry does not exist');
      },
    };
    const executor = createCommandExecutor({ client });

    expect(
      await executor.execute('reading.mark_entry_read', { entryId: 'entry-1' }, { requestId: 'expected-request' }),
    ).toEqual({
      success: false,
      error: {
        version: 1,
        code: 'BUSINESS_API_INVALID_RESPONSE',
        message: 'The local business service returned an invalid response',
        requestId: 'expected-request',
      },
    });
  });

  test('rejects command responses with the wrong Entry owner or final read state', async () => {
    for (const state of [readingState('other-entry', true), readingState('entry-1', false)]) {
      const client: BusinessApiClient = {
        request: async () =>
          ({
            success: true,
            data: { state, counts: readingCounts() },
          }) as never,
      };
      const executor = createCommandExecutor({ client });

      expect(
        await executor.execute('reading.mark_entry_read', { entryId: 'entry-1' }, { requestId: 'command-request' }),
      ).toMatchObject({
        success: false,
        error: { code: 'BUSINESS_API_INVALID_RESPONSE', requestId: 'command-request' },
      });
    }
  });

  test('rejects a read Entry returned by the unread business page', async () => {
    for (const state of [readingState('entry-1', true), readingState('other-entry', false)]) {
      const client = createListClient({ state });
      const executor = createCommandExecutor({ client });

      expect(
        await executor.execute('reading.list_unread_entries', {}, { requestId: 'unread-state-request' }),
      ).toMatchObject({
        success: false,
        error: { code: 'BUSINESS_API_INVALID_RESPONSE', requestId: 'unread-state-request' },
      });
    }
  });

  test('rejects content detail owned by a different Entry', async () => {
    const client = createListClient({ state: readingState('entry-1', false), detailEntryId: 'other-entry' });
    const executor = createCommandExecutor({ client });

    expect(
      await executor.execute(
        'reading.list_unread_entries',
        { includeContent: true },
        { requestId: 'detail-owner-request' },
      ),
    ).toMatchObject({
      success: false,
      error: { code: 'BUSINESS_API_INVALID_RESPONSE', requestId: 'detail-owner-request' },
    });
  });

  test('does not promote a feed summary to Agent-visible content', async () => {
    const client = createListClient({
      state: readingState('entry-1', false),
      effectiveContent: {
        source: 'feed-summary',
        contentHtml: null,
        contentText: 'This is only a summary',
        snapshotId: null,
      },
    });
    const executor = createCommandExecutor({ client });

    expect(
      await executor.execute(
        'reading.list_unread_entries',
        { includeContent: true },
        { requestId: 'feed-summary-request' },
      ),
    ).toMatchObject({
      success: true,
      data: {
        entries: [
          {
            content: {
              contentAvailable: false,
              source: 'none',
              contentHtml: null,
              contentText: null,
            },
          },
        ],
      },
    });
  });
});

function readingCounts() {
  return { inbox: 1, unread: 1, favorite: 0, later: 0, archive: 0 };
}

function readingState(entryId: string, isRead: boolean) {
  return {
    entryId,
    isRead,
    readAtMs: isRead ? 1 : null,
    isStarred: false,
    starredAtMs: null,
    isSavedForLater: false,
    savedForLaterAtMs: null,
    isArchived: false,
    archivedAtMs: null,
  };
}

function createListClient(options: {
  state: ReturnType<typeof readingState>;
  detailEntryId?: string;
  effectiveContent?: {
    source: 'feed-summary';
    contentHtml: null;
    contentText: string;
    snapshotId: null;
  };
}): BusinessApiClient {
  return {
    request: async (request) => {
      if (request.path.startsWith('/api/reading/entries?')) {
        return {
          success: true,
          data: {
            entries: [
              {
                entry: {
                  id: 'entry-1',
                  feedId: 'feed-1',
                  sourceKey: 'source-1',
                  title: 'Entry title',
                  author: null,
                  publishedAtMs: null,
                },
                state: options.state,
              },
            ],
            nextCursor: null,
          },
        } as never;
      }
      if (request.path === '/api/reading/counts') {
        return { success: true, data: readingCounts() } as never;
      }
      return {
        success: true,
        data: {
          entryId: options.detailEntryId ?? 'entry-1',
          ...(options.effectiveContent === undefined ? {} : { effectiveContent: options.effectiveContent }),
        },
      } as never;
    },
  };
}
