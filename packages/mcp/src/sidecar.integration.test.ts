import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { join } from 'node:path';

import { afterEach, beforeAll, describe, expect, test } from 'bun:test';
import {
  AGENT_COLLAB_CLI_CLIENT_NAME,
  mcpSidecarFailureEventSchema,
  mcpSidecarReadyEventSchema,
} from '@agent-collab/contracts';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

import { buildMcpSidecar } from '../scripts/build';

const SIDECAR_ENTRYPOINT = join(import.meta.dir, '../dist/agent-collab-mcp.js');

let businessFixture: Bun.Server<undefined> | undefined;
let occupiedPortFixture: Bun.Server<undefined> | undefined;

beforeAll(async () => {
  await buildMcpSidecar();
});

afterEach(async () => {
  if (businessFixture !== undefined) {
    await businessFixture.stop(true);
    businessFixture = undefined;
  }
  if (occupiedPortFixture !== undefined) {
    await occupiedPortFixture.stop(true);
    occupiedPortFixture = undefined;
  }
});

describe('built MCP sidecar', () => {
  test('reports invalid config and occupied ports, then emits ready only after listening and shuts down cleanly', async () => {
    const token = 'sidecar-secret-token';
    businessFixture = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: (request) => {
        if (request.headers.get('authorization') !== `Bearer ${token}`) {
          return Response.json(
            { success: false, error: { code: 'UNAUTHORIZED', message: 'Unauthorized', requestId: 'health' } },
            { status: 401 },
          );
        }
        const requestId = request.headers.get('x-request-id') ?? 'health';
        if (new URL(request.url).pathname === '/api/health') {
          return Response.json(
            {
              success: true,
              data: {
                status: 'ok',
                serviceName: '@agent-collab/server',
                serviceVersion: '0.1.0',
                environment: 'test',
                uptimeMs: 1,
                timestampMs: 1,
                requestId,
              },
            },
            { headers: { 'x-request-id': requestId } },
          );
        }
        return Response.json(
          {
            success: false,
            error: {
              code: 'ENTRY_NOT_FOUND',
              message: 'Entry not found: private-entry-id',
              requestId,
            },
          },
          { status: 404, headers: { 'x-request-id': requestId } },
        );
      },
    });
    const businessUrl = `http://127.0.0.1:${businessFixture.port}`;

    const invalid = launchSidecar({
      ...sidecarEnvironment({ businessUrl, port: 49_051, token }),
      MCP_HOST: '0.0.0.0',
    });
    expect(await waitForExit(invalid.child)).toBe(1);
    const invalidFailure = invalid.stdoutRecords
      .map((record) => mcpSidecarFailureEventSchema.safeParse(record))
      .find((result) => result.success);
    expect(invalidFailure?.success && invalidFailure.data).toMatchObject({
      type: 'mcp-sidecar-failure',
      stage: 'configuration',
      error: { code: 'MCP_INVALID_CONFIG' },
    });
    expect(invalid.stderrRecords).toContainEqual(
      expect.objectContaining({
        level: 'error',
        event: 'startup_failed',
        stage: 'configuration',
        errorCode: 'MCP_INVALID_CONFIG',
      }),
    );

    occupiedPortFixture = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('occupied') });
    const occupiedPort = occupiedPortFixture.port;
    if (occupiedPort === undefined) throw new Error('Occupied fixture did not report a port');
    const occupied = launchSidecar(sidecarEnvironment({ businessUrl, port: occupiedPort, token }));
    expect(await waitForExit(occupied.child)).toBe(1);
    const occupiedFailure = occupied.stdoutRecords
      .map((record) => mcpSidecarFailureEventSchema.safeParse(record))
      .find((result) => result.success);
    expect(occupiedFailure?.success && occupiedFailure.data).toMatchObject({
      type: 'mcp-sidecar-failure',
      stage: 'listen',
      error: { code: 'MCP_PORT_IN_USE' },
    });
    expect(occupied.stderrRecords).toContainEqual(
      expect.objectContaining({
        level: 'error',
        event: 'startup_failed',
        stage: 'listen',
        errorCode: 'MCP_PORT_IN_USE',
      }),
    );

    const port = await reserveUnusedPort();
    const running = launchSidecar(sidecarEnvironment({ businessUrl, port, token }));
    const ready = mcpSidecarReadyEventSchema.parse(
      await waitForRecord(running, (record) => mcpSidecarReadyEventSchema.safeParse(record).success),
    );
    expect(ready).toMatchObject({
      type: 'mcp-sidecar-ready',
      host: '127.0.0.1',
      port,
      serviceName: '@agent-collab/mcp',
    });
    expect((await fetch(`http://127.0.0.1:${port}/mcp`)).status).not.toBe(403);
    const mcpClient = new Client(
      { name: AGENT_COLLAB_CLI_CLIENT_NAME, version: '0.1.0' },
      { versionNegotiation: { mode: { pin: '2026-07-28' } } },
    );
    const legacyClient = new Client(
      { name: 'sidecar-legacy-client', version: '0.1.0' },
      { versionNegotiation: { mode: 'legacy' } },
    );
    try {
      await mcpClient.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)));
      await mcpClient.listTools();
      const failure = await mcpClient.callTool({
        name: 'reading_mark_entry_read',
        arguments: { entryId: 'private-entry-id' },
      });
      expect(failure.isError).toBe(true);
      const rejected = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: 'GET',
        headers: { origin: 'https://unsafe.example.com' },
      });
      expect(rejected.status).toBe(403);
      await legacyClient.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)));
      await legacyClient.listTools();
    } finally {
      await Promise.all([mcpClient.close(), legacyClient.close()]);
    }
    running.child.kill('SIGTERM');
    expect(await waitForExit(running.child)).toBe(0);

    const events = running.stdoutRecords
      .filter((record) => typeof record.event === 'string')
      .map((record) => record.event);
    expect(events).toEqual(
      expect.arrayContaining([
        'startup_started',
        'dependency_ready',
        'sidecar_ready',
        'shutdown_started',
        'shutdown_completed',
      ]),
    );
    expect(running.stdoutRecords).toContainEqual(
      expect.objectContaining({
        level: 'info',
        event: 'tools_list',
        callerKind: 'cli',
        protocolEra: 'modern',
        outcome: 'success',
      }),
    );
    expect(running.stdoutRecords).toContainEqual(
      expect.objectContaining({
        level: 'info',
        event: 'tools_list',
        callerKind: 'mcp',
        protocolEra: 'legacy',
        outcome: 'success',
      }),
    );
    expect(running.stdoutRecords).toContainEqual(
      expect.objectContaining({
        level: 'warn',
        event: 'tools_call',
        callerKind: 'cli',
        protocolEra: 'modern',
        capability: 'reading.mark_entry_read',
        tool: 'reading_mark_entry_read',
        outcome: 'error',
        errorCode: 'ENTRY_NOT_FOUND',
      }),
    );
    expect(running.stderrLines).toEqual([]);
    for (const launched of [invalid, occupied, running]) {
      const output = [...launched.stdoutLines, ...launched.stderrLines].join('\n');
      expect(output).not.toContain(token);
      expect(output).not.toContain(businessUrl);
      expect(output).not.toContain('private-entry-id');
      expect(output).not.toContain('unsafe.example.com');
      for (const line of [...launched.stdoutLines, ...launched.stderrLines]) {
        expect(() => JSON.parse(line)).not.toThrow();
      }
    }
  }, 20_000);
});

function sidecarEnvironment(options: { businessUrl: string; port: number; token: string }): NodeJS.ProcessEnv {
  return {
    ...process.env,
    NODE_ENV: 'test',
    MCP_HOST: '127.0.0.1',
    MCP_PORT: String(options.port),
    MCP_BUSINESS_API_BASE_URL: options.businessUrl,
    LOCAL_API_TOKEN: options.token,
    MCP_SERVICE_VERSION: '0.1.0',
  };
}

type LaunchedSidecar = {
  child: ChildProcessWithoutNullStreams;
  stdoutLines: string[];
  stdoutRecords: Array<Record<string, unknown>>;
  stderrLines: string[];
  stderrRecords: Array<Record<string, unknown>>;
  waiters: Array<{
    predicate: (record: Record<string, unknown>) => boolean;
    resolve: (record: Record<string, unknown>) => void;
  }>;
};

function launchSidecar(environment: NodeJS.ProcessEnv): LaunchedSidecar {
  const child = spawn(process.execPath, [SIDECAR_ENTRYPOINT], { env: environment });
  const launched: LaunchedSidecar = {
    child,
    stdoutLines: [],
    stdoutRecords: [],
    stderrLines: [],
    stderrRecords: [],
    waiters: [],
  };
  let stdoutBuffer = '';
  child.stdout.on('data', (chunk: Buffer) => {
    stdoutBuffer += chunk.toString('utf8');
    const lines = stdoutBuffer.split('\n');
    stdoutBuffer = lines.pop() ?? '';
    for (const line of lines) {
      if (line.length === 0) continue;
      launched.stdoutLines.push(line);
      const record = JSON.parse(line) as Record<string, unknown>;
      launched.stdoutRecords.push(record);
      for (const waiter of launched.waiters) {
        if (waiter.predicate(record)) waiter.resolve(record);
      }
    }
  });
  let stderrBuffer = '';
  child.stderr.on('data', (chunk: Buffer) => {
    stderrBuffer += chunk.toString('utf8');
    const lines = stderrBuffer.split('\n');
    stderrBuffer = lines.pop() ?? '';
    for (const line of lines) {
      if (line.length === 0) continue;
      launched.stderrLines.push(line);
      launched.stderrRecords.push(JSON.parse(line) as Record<string, unknown>);
    }
  });
  return launched;
}

function waitForRecord(
  launched: LaunchedSidecar,
  predicate: (record: Record<string, unknown>) => boolean,
): Promise<Record<string, unknown>> {
  const existing = launched.stdoutRecords.find(predicate);
  if (existing !== undefined) return Promise.resolve(existing);
  return withTimeout(
    new Promise((resolve) => launched.waiters.push({ predicate, resolve })),
    'Timed out waiting for a sidecar record',
  );
}

function waitForExit(child: ChildProcessWithoutNullStreams): Promise<number | null> {
  if (child.exitCode !== null) return Promise.resolve(child.exitCode);
  return withTimeout(
    new Promise((resolve) => child.once('exit', (code) => resolve(code))),
    'Timed out waiting for exit',
  );
}

async function reserveUnusedPort(): Promise<number> {
  const fixture = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('reserved') });
  const port = fixture.port;
  if (port === undefined) throw new Error('Port reservation fixture did not report a port');
  await fixture.stop(true);
  return port;
}

function withTimeout<T>(promise: Promise<T>, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(message)), 10_000);
    promise.then(
      (value) => {
        clearTimeout(timeout);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timeout);
        reject(error);
      },
    );
  });
}
