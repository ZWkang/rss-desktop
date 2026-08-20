import { describe, expect, test } from 'bun:test';
import type {
  AgentCreateFeedResult,
  AgentDeleteFeedResult,
  AgentListUnreadEntriesResult,
} from '@agent-collab/contracts';

import packageJson from '../package.json';
import { CliTransportError, runCli, type CliCommandExecutor, type RunCliOptions } from '../src/cli';
import { CLI_COMMAND_REGISTRY, type AgentCapabilityId, type AgentCommandResultById } from '../src/command-core';

const counts = { inbox: 1, unread: 0, favorite: 0, later: 0, archive: 0 };
const listSuccess: AgentListUnreadEntriesResult = {
  success: true,
  data: { includeContent: false, entries: [], nextCursor: null, counts },
};
const createFeedSuccess: AgentCreateFeedResult = {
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
};
const deleteFeedPreviewSuccess: AgentDeleteFeedResult = {
  success: true,
  data: {
    mode: 'preview',
    feed: { id: 'feed-1', title: 'Example feed', url: 'https://example.com/feed.xml' },
    entryCount: 2,
  },
};
const deleteFeedCommitSuccess: AgentDeleteFeedResult = {
  success: true,
  data: { mode: 'deleted', feedId: 'feed-1', deletedEntryCount: 2, deletedAtMs: 100 },
};

async function captureCli(
  argv: readonly string[],
  options: Omit<RunCliOptions, 'io'> = {},
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  let stdout = '';
  let stderr = '';
  const exitCode = await runCli(argv, {
    ...options,
    io: {
      stdout: (message) => {
        stdout += message;
      },
      stderr: (message) => {
        stderr += message;
      },
    },
  });
  return { exitCode, stdout, stderr };
}

function createExecutorFixture(
  result: AgentCommandResultById[AgentCapabilityId] = listSuccess,
  options: { executeError?: Error; closeError?: Error } = {},
) {
  const calls: Array<{ id: AgentCapabilityId; input: unknown; requestId: string }> = [];
  let closeCount = 0;
  const executor: CliCommandExecutor = {
    execute: async (id, input, context) => {
      calls.push({ id, input, requestId: context.requestId });
      if (options.executeError !== undefined) throw options.executeError;
      return result as AgentCommandResultById[typeof id];
    },
    close: async () => {
      closeCount += 1;
      if (options.closeError !== undefined) throw options.closeError;
    },
  };
  return { executor, calls, closeCount: () => closeCount };
}

describe('runCli', () => {
  test('prints implemented help and version without token or business-service surfaces', async () => {
    for (const argv of [[], ['--help'], ['-h'], ['help']] as const) {
      const result = await captureCli(argv);
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain('reading list-unread');
      expect(result.stdout).toContain('reading mark-read <entry-id>');
      expect(result.stdout).toContain('reading mark-unread <entry-id>');
      expect(result.stdout).toContain('feed add <url>');
      expect(result.stdout).toContain('feed delete <feed-id>');
      expect(result.stdout).toContain('--endpoint URL');
      expect(result.stdout).toContain('--json');
      for (const command of CLI_COMMAND_REGISTRY) expect(result.stdout).toContain(command.usage);
      expect(result.stdout).toContain('仅限本机但未认证，本机其他进程可调用');
      expect(result.stdout).not.toMatch(/LOCAL_API_TOKEN|business-api|--token|token file/iu);
      expect(result.stderr).toBe('');
    }

    const version = await captureCli(['--version']);
    expect(version).toEqual({ exitCode: 0, stdout: `${packageJson.version}\n`, stderr: '' });
  });

  test('parses all five commands and keeps global options before the resource', async () => {
    const list = createExecutorFixture();
    const listResult = await captureCli(
      [
        '--endpoint',
        'http://127.0.0.1:49052/mcp',
        '--json',
        'reading',
        'list-unread',
        '--limit',
        '2',
        '--cursor',
        'next-page',
        '--include-content',
      ],
      {
        createExecutor: ({ endpoint }) => {
          expect(endpoint.href).toBe('http://127.0.0.1:49052/mcp');
          return list.executor;
        },
        createRequestId: () => 'cli-list-request',
      },
    );
    expect(listResult).toEqual({ exitCode: 0, stdout: `${JSON.stringify(listSuccess)}\n`, stderr: '' });
    expect(list.calls).toEqual([
      {
        id: 'reading.list_unread_entries',
        input: { limit: 2, cursor: 'next-page', includeContent: true },
        requestId: 'cli-list-request',
      },
    ]);
    expect(list.closeCount()).toBe(1);

    for (const [command, id] of [
      ['mark-read', 'reading.mark_entry_read'],
      ['mark-unread', 'reading.mark_entry_unread'],
    ] as const) {
      const fixture = createExecutorFixture({
        success: true,
        data: {
          state: {
            entryId: 'entry-1',
            isRead: command === 'mark-read',
            readAtMs: command === 'mark-read' ? 1 : null,
            isStarred: false,
            starredAtMs: null,
            isSavedForLater: false,
            savedForLaterAtMs: null,
            isArchived: false,
            archivedAtMs: null,
          },
          counts,
        },
      });
      expect(
        (await captureCli(['reading', command, 'entry-1'], { createExecutor: () => fixture.executor })).exitCode,
      ).toBe(0);
      expect(fixture.calls[0]).toMatchObject({ id, input: { entryId: 'entry-1' } });
      expect(fixture.closeCount()).toBe(1);
    }

    const addFixture = createExecutorFixture(createFeedSuccess);
    const added = await captureCli(['feed', 'add', 'https://example.com/feed.xml'], {
      createExecutor: () => addFixture.executor,
      createRequestId: () => 'feed-add-request',
    });
    expect(added).toMatchObject({ exitCode: 0, stderr: '' });
    expect(added.stdout).toContain('已增加信源：Example feed');
    expect(addFixture.calls).toEqual([
      {
        id: 'feed.create',
        input: { url: 'https://example.com/feed.xml' },
        requestId: 'feed-add-request',
      },
    ]);

    const previewFixture = createExecutorFixture(deleteFeedPreviewSuccess);
    const preview = await captureCli(['feed', 'delete', 'feed-1'], {
      createExecutor: () => previewFixture.executor,
    });
    expect(preview.exitCode).toBe(0);
    expect(preview.stdout).toContain('Example feed');
    expect(preview.stdout).toContain('https://example.com/feed.xml');
    expect(preview.stdout).toContain('文章数：2');
    expect(preview.stdout).toContain('agent-collab feed delete feed-1 --confirm feed-1 --expected-entry-count 2');
    expect(previewFixture.calls[0]).toMatchObject({
      id: 'feed.delete',
      input: { mode: 'preview', feedId: 'feed-1' },
    });

    const deleteFixture = createExecutorFixture(deleteFeedCommitSuccess);
    const deleted = await captureCli(
      ['--json', 'feed', 'delete', 'feed-1', '--confirm', 'feed-1', '--expected-entry-count', '2'],
      { createExecutor: () => deleteFixture.executor },
    );
    expect(deleted).toEqual({ exitCode: 0, stdout: `${JSON.stringify(deleteFeedCommitSuccess)}\n`, stderr: '' });
    expect(deleteFixture.calls[0]).toMatchObject({
      id: 'feed.delete',
      input: { mode: 'commit', feedId: 'feed-1', confirmFeedId: 'feed-1', expectedEntryCount: 2 },
    });
  });

  test('accepts exactly one --json either before the resource or as the final command suffix', async () => {
    for (const argv of [
      ['--json', 'reading', 'list-unread'],
      ['reading', 'list-unread', '--json'],
      ['reading', 'list-unread', '--limit', '2', '--json'],
      ['reading', 'mark-read', 'entry-1', '--json'],
      ['--json', 'feed', 'add', 'https://example.com/feed.xml'],
      ['feed', 'delete', 'feed-1', '--json'],
    ] as const) {
      const expectedResult = argv.some((argument) => argument === 'feed')
        ? argv.some((argument) => argument === 'add')
          ? createFeedSuccess
          : deleteFeedPreviewSuccess
        : argv.some((argument) => argument === 'mark-read')
          ? ({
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
                counts,
              },
            } as const)
          : listSuccess;
      const fixture = createExecutorFixture(expectedResult);
      const result = await captureCli(argv, { createExecutor: () => fixture.executor });
      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual(expectedResult);
      expect(result.stderr).toBe('');
      expect(fixture.closeCount()).toBe(1);
    }
  });

  test('resolves endpoint as flag over environment over the fixed default', async () => {
    for (const [argv, environment, expected] of [
      [
        ['--endpoint', 'http://127.0.0.1:49053/mcp', 'reading', 'list-unread'],
        { AGENT_COLLAB_MCP_URL: 'http://127.0.0.1:49054/mcp' },
        'http://127.0.0.1:49053/mcp',
      ],
      [
        ['reading', 'list-unread'],
        { AGENT_COLLAB_MCP_URL: 'http://127.0.0.1:49054/mcp' },
        'http://127.0.0.1:49054/mcp',
      ],
      [['reading', 'list-unread'], {}, 'http://127.0.0.1:49051/mcp'],
    ] as const) {
      const fixture = createExecutorFixture();
      let observedEndpoint = '';
      const result = await captureCli(argv, {
        environment,
        createExecutor: ({ endpoint }) => {
          observedEndpoint = endpoint.href;
          return fixture.executor;
        },
      });
      expect(result.exitCode).toBe(0);
      expect(observedEndpoint).toBe(expected);
    }
  });

  test('returns usage code 2 before creating an executor for malformed argv or endpoint', async () => {
    let createCount = 0;
    const malformed = [
      ['--unknown'],
      ['--json', '--json', 'reading', 'list-unread'],
      [
        '--endpoint',
        'http://127.0.0.1:49051/mcp',
        '--endpoint',
        'http://127.0.0.1:49052/mcp',
        'reading',
        'list-unread',
      ],
      ['reading'],
      ['reading', 'list-unread', '--limit', '0'],
      ['reading', 'list-unread', '--limit'],
      ['reading', 'list-unread', '--cursor', '--include-content'],
      ['reading', 'list-unread', '--include-content', '--include-content'],
      ['reading', 'mark-read'],
      ['reading', 'mark-read', '--json'],
      ['reading', 'mark-read', 'entry-1', 'extra'],
      ['reading', '--json', 'mark-read', 'entry-1'],
      ['reading', 'list-unread', '--json', '--limit', '2'],
      ['reading', 'mark-unread', '--json', 'entry-1'],
      ['reading', 'mark-read', 'entry-1', '--json', '--json'],
      ['reading', 'list-unread', '--endpoint', 'http://127.0.0.1:49051/mcp'],
      ['feed'],
      ['feed', 'add'],
      ['feed', 'add', 'file:///tmp/feed.xml'],
      ['feed', 'add', 'https://example.com/feed.xml', 'extra'],
      ['feed', 'delete'],
      ['feed', 'delete', 'feed-1', '--confirm', 'feed-1'],
      ['feed', 'delete', 'feed-1', '--expected-entry-count', '2'],
      ['feed', 'delete', 'feed-1', '--confirm', 'feed-2', '--expected-entry-count', '2'],
      ['feed', 'delete', 'feed-1', '--confirm', 'feed-1', '--expected-entry-count', '-1'],
      ['feed', 'delete', 'feed-1', '--confirm', 'feed-1', '--expected-entry-count', '2', '--confirm', 'feed-1'],
      ['feed', 'delete', 'feed-1', '--unknown'],
      ['--endpoint', 'https://127.0.0.1:49051/mcp', 'reading', 'list-unread'],
      ['--endpoint', 'http://localhost:49051/mcp', 'reading', 'list-unread'],
      ['--endpoint', 'http://127.1:49051/mcp', 'reading', 'list-unread'],
      ['--endpoint', 'http://2130706433:49051/mcp', 'reading', 'list-unread'],
      ['--endpoint', 'http://127.0.0.1:49051\\mcp', 'reading', 'list-unread'],
      ['--endpoint', 'http://127.0.0.1:49051/mcp?', 'reading', 'list-unread'],
      ['--endpoint', 'http://127.0.0.1:49051/mcp#', 'reading', 'list-unread'],
    ] as const;

    for (const argv of malformed) {
      const result = await captureCli(argv, {
        createExecutor: () => {
          createCount += 1;
          return createExecutorFixture().executor;
        },
      });
      expect(result.exitCode).toBe(2);
      expect(result.stdout).toBe('');
      expect(result.stderr.length).toBeGreaterThan(0);
      if (argv.some((argument) => argument === '--json')) {
        expect(JSON.parse(result.stderr)).toMatchObject({
          success: false,
          error: { kind: 'usage', exitCode: 2 },
        });
      }
    }
    expect(createCount).toBe(0);
  });

  test('derives JSON and human success output from the same validated result', async () => {
    const jsonFixture = createExecutorFixture();
    const json = await captureCli(['--json', 'reading', 'list-unread'], {
      createExecutor: () => jsonFixture.executor,
    });
    expect(JSON.parse(json.stdout)).toEqual(listSuccess);
    expect(json.stderr).toBe('');

    const humanFixture = createExecutorFixture();
    const human = await captureCli(['reading', 'list-unread'], { createExecutor: () => humanFixture.executor });
    expect(human.exitCode).toBe(0);
    expect(human.stdout).toContain('未读条目：0');
    expect(human.stdout).toContain('未读总数：0');
    expect(human.stderr).toBe('');
  });

  test('uses code 4 and stderr for a validated business failure', async () => {
    const failure = {
      success: false,
      error: {
        version: 1,
        code: 'ENTRY_NOT_FOUND',
        message: 'The requested Entry does not exist',
        requestId: 'business-failure',
      },
    } as const;
    const fixture = createExecutorFixture(failure);
    const result = await captureCli(['--json', 'reading', 'mark-read', 'missing-entry'], {
      createExecutor: () => fixture.executor,
      createRequestId: () => 'business-failure',
    });

    expect(result).toEqual({ exitCode: 4, stdout: '', stderr: `${JSON.stringify(failure)}\n` });
    expect(fixture.closeCount()).toBe(1);
  });

  test('rejects a business failure that is not correlated to this command request', async () => {
    const fixture = createExecutorFixture({
      success: false,
      error: {
        version: 1,
        code: 'ENTRY_NOT_FOUND',
        message: 'The requested Entry does not exist',
        requestId: 'wrong-request',
      },
    });
    const result = await captureCli(['--json', 'reading', 'mark-read', 'missing-entry'], {
      createExecutor: () => fixture.executor,
      createRequestId: () => 'expected-request',
    });

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('');
    expect(JSON.parse(result.stderr)).toMatchObject({ success: false, error: { kind: 'internal', exitCode: 1 } });
    expect(result.stderr).not.toContain('wrong-request');
    expect(fixture.closeCount()).toBe(1);
  });

  test('uses code 3 for transport or close failures and still closes exactly once', async () => {
    const executeFailure = createExecutorFixture(listSuccess, {
      executeError: new CliTransportError('transport unavailable'),
    });
    const executeResult = await captureCli(['--json', 'reading', 'list-unread'], {
      createExecutor: () => executeFailure.executor,
    });
    expect(executeResult.exitCode).toBe(3);
    expect(executeResult.stdout).toBe('');
    expect(JSON.parse(executeResult.stderr)).toMatchObject({
      success: false,
      error: { kind: 'transport', exitCode: 3 },
    });
    expect(executeFailure.closeCount()).toBe(1);

    const closeFailure = createExecutorFixture(listSuccess, { closeError: new Error('close failed') });
    const closeResult = await captureCli(['reading', 'list-unread'], {
      createExecutor: () => closeFailure.executor,
    });
    expect(closeResult.exitCode).toBe(3);
    expect(closeResult.stdout).toBe('');
    expect(closeResult.stderr).toContain('MCP');
    expect(closeFailure.closeCount()).toBe(1);
  });

  test('reports execute and close failures together without masking the execute classification', async () => {
    for (const [executeError, expectedExitCode, expectedKind] of [
      [new CliTransportError('private transport detail'), 3, 'transport'],
      [new Error('private internal detail'), 1, 'internal'],
    ] as const) {
      const fixture = createExecutorFixture(listSuccess, {
        executeError,
        closeError: new Error('private close detail'),
      });
      const json = await captureCli(['reading', 'list-unread', '--json'], {
        createExecutor: () => fixture.executor,
      });
      expect(json.exitCode).toBe(expectedExitCode);
      expect(json.stdout).toBe('');
      expect(JSON.parse(json.stderr)).toMatchObject({
        success: false,
        error: { kind: expectedKind, exitCode: expectedExitCode, failures: ['execute', 'close'] },
      });
      expect(json.stderr).not.toMatch(/private (transport|internal|close) detail/u);

      const humanFixture = createExecutorFixture(listSuccess, {
        executeError,
        closeError: new Error('private close detail'),
      });
      const human = await captureCli(['reading', 'list-unread'], {
        createExecutor: () => humanFixture.executor,
      });
      expect(human.exitCode).toBe(expectedExitCode);
      expect(human.stderr).toContain('execute');
      expect(human.stderr).toContain('close');
      expect(human.stderr).not.toMatch(/private (transport|internal|close) detail/u);
    }
  });

  test('uses code 1 for an unexpected internal failure without exposing details', async () => {
    const fixture = createExecutorFixture(listSuccess, { executeError: new Error('private implementation detail') });
    const result = await captureCli(['--json', 'reading', 'list-unread'], {
      createExecutor: () => fixture.executor,
    });

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('');
    expect(JSON.parse(result.stderr)).toMatchObject({ success: false, error: { kind: 'internal', exitCode: 1 } });
    expect(result.stderr).not.toContain('private implementation detail');
    expect(fixture.closeCount()).toBe(1);
  });
});
