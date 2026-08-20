import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import {
  agentCreateFeedResultSchema,
  agentDeleteFeedResultSchema,
  agentListUnreadEntriesResultSchema,
  agentMarkEntryReadResultSchema,
  agentMarkEntryUnreadResultSchema,
  agentToolErrorEnvelopeSchema,
} from '@agent-collab/contracts';
import { createBusinessCommandExecutor } from '@agent-collab/cli/command-core';
import { startServer } from '@agent-collab/server/server';

import { createMcpHttpApp } from './protocol';
import type { McpLogFields, McpLogger } from './logger';

const noop = (): void => {};
const logger = { debug: noop, info: noop, warn: noop, error: noop, child: () => logger };
const inertTimer = { setTimeout: () => Symbol('timer'), clearTimeout: noop };
const repositoryRoot = resolve(import.meta.dir, '../../..');
const cliBinary = resolve(repositoryRoot, 'packages/cli/bin/agent-collab.mjs');
const cliInternalFailurePreload = resolve(import.meta.dir, '../test-fixtures/cli-random-uuid-failure.cjs');

let feedFixture: Bun.Server<undefined> | undefined;
let businessServer: Awaited<ReturnType<typeof startServer>> | undefined;
let mcpServer: Bun.Server<undefined> | undefined;
let closeMcpHandler: (() => Promise<void>) | undefined;
let temporaryDirectory: string | undefined;
const mcpLogRecords: McpLogFields[] = [];
const mcpLogger: McpLogger = { emit: (fields) => mcpLogRecords.push(fields) };

beforeAll(async () => {
  const build = await runProcess('bun', ['run', '--filter', '@agent-collab/cli', 'build'], process.env);
  if (build.exitCode !== 0) throw new Error(`CLI build failed:\n${build.stderr}`);
});

afterAll(async () => {
  if (mcpServer !== undefined) await mcpServer.stop(true);
  if (closeMcpHandler !== undefined) await closeMcpHandler();
  if (businessServer !== undefined) await businessServer.close();
  if (feedFixture !== undefined) await feedFixture.stop(true);
  if (temporaryDirectory !== undefined) rmSync(temporaryDirectory, { recursive: true, force: true });
});

describe('built CLI through the official MCP endpoint', () => {
  test('runs all five commands, idempotent writes, JSON/human output, and stable business/transport exits', async () => {
    const noNetworkEnvironment = createCliEnvironment('http://127.0.0.1:49051/mcp');
    const help = await runCli(['--help'], noNetworkEnvironment);
    expect(help).toMatchObject({ exitCode: 0, stderr: '' });
    expect(help.stdout).toContain('reading list-unread');
    const version = await runCli(['--version'], noNetworkEnvironment);
    expect(version).toMatchObject({ exitCode: 0, stdout: '0.1.0\n', stderr: '' });
    const usageFailure = await runCli(['--json', '--unknown'], noNetworkEnvironment);
    expect(usageFailure).toMatchObject({ exitCode: 2, stdout: '' });
    expect(JSON.parse(usageFailure.stderr)).toMatchObject({
      success: false,
      error: { kind: 'usage', exitCode: 2 },
    });

    feedFixture = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: () =>
        new Response(
          `<?xml version="1.0"?>
          <rss version="2.0"><channel><title>CLI binary fixture</title><description>fixture</description>
            <item><guid>binary-entry</guid><title>Binary entry</title></item>
          </channel></rss>`,
          { headers: { 'content-type': 'application/rss+xml' } },
        ),
    });
    temporaryDirectory = mkdtempSync(join(tmpdir(), 'agent-collab-cli-binary-'));
    const businessToken = 'binary-business-token';
    businessServer = await startServer(
      {
        host: '127.0.0.1',
        port: 0,
        environment: 'test',
        serviceName: '@agent-collab/server',
        serviceVersion: '0.1.0',
        databasePath: join(temporaryDirectory, 'business.sqlite'),
        mediaCachePath: join(temporaryDirectory, 'media-cache'),
        localApiToken: businessToken,
      },
      {
        logger,
        feedAddressPolicy: { assertAllowed: async () => {} },
        contentAddressPolicy: { assertAllowed: async () => {} },
        scheduler: { timer: inertTimer },
      },
    );
    const businessOrigin = `http://127.0.0.1:${businessServer.server.port}`;
    const mcp = createMcpHttpApp({
      executor: createBusinessCommandExecutor({
        businessApiBaseUrl: new URL(businessOrigin),
        localApiToken: businessToken,
      }),
      logger: mcpLogger,
      serviceVersion: '0.1.0',
    });
    closeMcpHandler = mcp.close;
    mcpServer = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: (request) => mcp.app.fetch(request) });
    const endpoint = `http://127.0.0.1:${mcpServer.port}/mcp`;
    const cliEnvironment = createCliEnvironment(endpoint);

    const feedUrl = `http://127.0.0.1:${feedFixture.port}/feed.xml`;
    const addProcess = await runCli(['--json', 'feed', 'add', feedUrl], cliEnvironment);
    expect(addProcess).toMatchObject({ exitCode: 0, stderr: '' });
    const added = agentCreateFeedResultSchema.parse(JSON.parse(addProcess.stdout));
    expect(added).toMatchObject({ success: true, data: { entryCount: 1, insertedEntryCount: 1 } });
    if (!added.success) throw new Error('Expected built CLI Feed creation success');
    const duplicateAdd = await runCli(['--json', 'feed', 'add', feedUrl], cliEnvironment);
    expect(duplicateAdd).toMatchObject({ exitCode: 4, stdout: '' });
    expect(agentToolErrorEnvelopeSchema.parse(JSON.parse(duplicateAdd.stderr))).toMatchObject({
      success: false,
      error: { code: 'FEED_ALREADY_EXISTS' },
    });

    const internalFailure = await runCli(['--json', 'reading', 'list-unread'], {
      ...cliEnvironment,
      NODE_OPTIONS: `--require=${cliInternalFailurePreload}`,
    });
    expect(internalFailure).toMatchObject({ exitCode: 1, stdout: '' });
    expect(JSON.parse(internalFailure.stderr)).toMatchObject({
      success: false,
      error: { kind: 'internal', exitCode: 1 },
    });
    expect(internalFailure.stderr).not.toContain('controlled random UUID failure');

    const initialProcess = await runCli(['--json', 'reading', 'list-unread'], cliEnvironment);
    expect(initialProcess).toMatchObject({ exitCode: 0, stderr: '' });
    const initial = agentListUnreadEntriesResultSchema.parse(JSON.parse(initialProcess.stdout));
    expect(initial).toMatchObject({ success: true, data: { counts: { unread: 1 } } });
    if (!initial.success) throw new Error('Expected initial CLI unread success');
    const entryId = initial.data.entries[0]?.entryId;
    if (entryId === undefined) throw new Error('Expected the CLI binary fixture Entry');
    const firstToolsList = mcpLogRecords.findIndex((record) => record.event === 'tools_list');
    const firstToolsCall = mcpLogRecords.findIndex((record) => record.event === 'tools_call');
    expect(firstToolsList).toBeGreaterThanOrEqual(0);
    expect(firstToolsCall).toBeGreaterThan(firstToolsList);

    const firstRead = await runCli(['--endpoint', endpoint, '--json', 'reading', 'mark-read', entryId], cliEnvironment);
    const repeatedRead = await runCli(
      ['--endpoint', endpoint, '--json', 'reading', 'mark-read', entryId],
      cliEnvironment,
    );
    expect(firstRead.exitCode).toBe(0);
    expect(repeatedRead.exitCode).toBe(0);
    expect(agentMarkEntryReadResultSchema.parse(JSON.parse(firstRead.stdout))).toMatchObject({
      success: true,
      data: { state: { entryId, isRead: true }, counts: { unread: 0 } },
    });
    expect(JSON.parse(repeatedRead.stdout)).toEqual(JSON.parse(firstRead.stdout));

    const afterReadProcess = await runCli(['--json', 'reading', 'list-unread'], cliEnvironment);
    expect(agentListUnreadEntriesResultSchema.parse(JSON.parse(afterReadProcess.stdout))).toMatchObject({
      success: true,
      data: { entries: [], counts: { unread: 0 } },
    });

    const firstUnread = await runCli(['--json', 'reading', 'mark-unread', entryId], cliEnvironment);
    const repeatedUnread = await runCli(['--json', 'reading', 'mark-unread', entryId], cliEnvironment);
    expect(firstUnread.exitCode).toBe(0);
    expect(repeatedUnread.exitCode).toBe(0);
    expect(agentMarkEntryUnreadResultSchema.parse(JSON.parse(firstUnread.stdout))).toMatchObject({
      success: true,
      data: { state: { entryId, isRead: false }, counts: { unread: 1 } },
    });
    expect(JSON.parse(repeatedUnread.stdout)).toEqual(JSON.parse(firstUnread.stdout));

    const restoredProcess = await runCli(['reading', 'list-unread'], cliEnvironment);
    expect(restoredProcess).toMatchObject({ exitCode: 0, stderr: '' });
    expect(restoredProcess.stdout).toContain('未读条目：1');
    expect(restoredProcess.stdout).toContain('未读总数：1');

    const businessFailure = await runCli(['--json', 'reading', 'mark-read', 'missing-entry'], cliEnvironment);
    expect(businessFailure).toMatchObject({ exitCode: 4, stdout: '' });
    expect(agentToolErrorEnvelopeSchema.parse(JSON.parse(businessFailure.stderr))).toMatchObject({
      success: false,
      error: { code: 'ENTRY_NOT_FOUND' },
    });
    expect(`${businessFailure.stdout}${businessFailure.stderr}`).not.toContain(businessToken);

    const previewProcess = await runCli(['--json', 'feed', 'delete', added.data.feedId], cliEnvironment);
    expect(previewProcess).toMatchObject({ exitCode: 0, stderr: '' });
    const preview = agentDeleteFeedResultSchema.parse(JSON.parse(previewProcess.stdout));
    expect(preview).toMatchObject({ success: true, data: { mode: 'preview', entryCount: 1 } });
    const deleteProcess = await runCli(
      ['--json', 'feed', 'delete', added.data.feedId, '--confirm', added.data.feedId, '--expected-entry-count', '1'],
      cliEnvironment,
    );
    expect(deleteProcess).toMatchObject({ exitCode: 0, stderr: '' });
    expect(agentDeleteFeedResultSchema.parse(JSON.parse(deleteProcess.stdout))).toMatchObject({
      success: true,
      data: { mode: 'deleted', feedId: added.data.feedId, deletedEntryCount: 1 },
    });
    const missingPreview = await runCli(['--json', 'feed', 'delete', added.data.feedId], cliEnvironment);
    expect(missingPreview).toMatchObject({ exitCode: 4, stdout: '' });
    expect(agentToolErrorEnvelopeSchema.parse(JSON.parse(missingPreview.stderr))).toMatchObject({
      success: false,
      error: { code: 'FEED_NOT_FOUND' },
    });
    const serializedLogs = JSON.stringify(mcpLogRecords);
    expect(serializedLogs).not.toContain(feedUrl);
    expect(serializedLogs).not.toContain(added.data.feedId);
    expect(serializedLogs).not.toContain(businessToken);

    await mcpServer.stop(true);
    mcpServer = undefined;
    await closeMcpHandler();
    closeMcpHandler = undefined;
    const transportFailure = await runCli(['--json', 'reading', 'list-unread'], cliEnvironment);
    expect(transportFailure).toMatchObject({ exitCode: 3, stdout: '' });
    expect(JSON.parse(transportFailure.stderr)).toMatchObject({
      success: false,
      error: { kind: 'transport', exitCode: 3 },
    });
  }, 30_000);
});

function createCliEnvironment(endpoint: string): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = { ...process.env, AGENT_COLLAB_MCP_URL: endpoint };
  delete environment.LOCAL_API_TOKEN;
  delete environment.MCP_BUSINESS_API_BASE_URL;
  return environment;
}

function runCli(arguments_: readonly string[], environment: NodeJS.ProcessEnv) {
  return runProcess(cliBinary, arguments_, environment);
}

async function runProcess(command: string, arguments_: readonly string[], environment: NodeJS.ProcessEnv) {
  const child = spawn(command, arguments_, {
    cwd: repositoryRoot,
    env: environment,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    stdout += chunk;
  });
  child.stderr.on('data', (chunk: string) => {
    stderr += chunk;
  });
  const exitCode = await new Promise<number>((resolveExit, reject) => {
    child.once('error', reject);
    child.once('close', (code) => resolveExit(code ?? 1));
  });
  return { exitCode, stdout, stderr };
}
