import { randomUUID } from 'node:crypto';

import {
  healthResponseSchema,
  MCP_ENDPOINT_PATH,
  mcpSidecarReadyEventSchema,
  type McpServiceErrorCode,
  type McpSidecarReadyEvent,
} from '@agent-collab/contracts';
import {
  BusinessApiError,
  createBusinessApiClient,
  createBusinessCommandExecutor,
} from '@agent-collab/cli/command-core';

import type { McpRuntimeConfig } from './config';
import type { McpLogger } from './logger';
import { createMcpHttpApp } from './protocol';

export class McpStartupError extends Error {
  constructor(
    readonly code: Extract<
      McpServiceErrorCode,
      'MCP_DEPENDENCY_UNAVAILABLE' | 'MCP_PORT_IN_USE' | 'MCP_STARTUP_FAILED'
    >,
    readonly stage: 'dependency' | 'listen' | 'startup',
    message: string,
  ) {
    super(message);
    this.name = 'McpStartupError';
  }
}

export type RunningMcpServer = {
  server: Bun.Server<undefined>;
  readyEvent: McpSidecarReadyEvent;
  close: () => Promise<void>;
};

export async function startMcpServer(config: McpRuntimeConfig, logger: McpLogger): Promise<RunningMcpServer> {
  logger.emit({ level: 'info', event: 'startup_started' });
  const client = createBusinessApiClient({
    baseUrl: config.businessApiBaseUrl,
    localApiToken: config.localApiToken,
  });
  try {
    await client.request({
      method: 'GET',
      path: '/api/health',
      requestId: randomUUID(),
      successSchema: healthResponseSchema,
    });
  } catch (error) {
    if (error instanceof BusinessApiError) {
      throw new McpStartupError(
        'MCP_DEPENDENCY_UNAVAILABLE',
        'dependency',
        'The local business service is unavailable',
      );
    }
    throw new McpStartupError(
      'MCP_DEPENDENCY_UNAVAILABLE',
      'dependency',
      'The local business service dependency is invalid',
    );
  }
  logger.emit({ level: 'info', event: 'dependency_ready', outcome: 'success' });

  const mcp = createMcpHttpApp({
    executor: createBusinessCommandExecutor({
      businessApiBaseUrl: config.businessApiBaseUrl,
      localApiToken: config.localApiToken,
    }),
    logger,
    serviceVersion: config.serviceVersion,
  });
  let server: Bun.Server<undefined>;
  try {
    server = Bun.serve({
      hostname: config.host,
      port: config.port,
      fetch: (request) => mcp.app.fetch(request),
    });
  } catch (error) {
    await mcp.close();
    if (isPortInUse(error)) {
      throw new McpStartupError('MCP_PORT_IN_USE', 'listen', 'The configured MCP port is already in use');
    }
    throw new McpStartupError('MCP_STARTUP_FAILED', 'listen', 'The MCP listener failed to start');
  }

  const readyEvent = mcpSidecarReadyEventSchema.parse({
    type: 'mcp-sidecar-ready',
    protocolVersion: 1,
    host: config.host,
    port: server.port,
    pid: process.pid,
    serviceName: config.serviceName,
    serviceVersion: config.serviceVersion,
  });
  logger.emit({ level: 'info', event: 'sidecar_ready', outcome: 'success' });

  let closing: Promise<void> | undefined;
  return {
    server,
    readyEvent,
    close: () => {
      if (closing !== undefined) return closing;
      closing = (async () => {
        logger.emit({ level: 'info', event: 'shutdown_started' });
        await server.stop(true);
        await mcp.close();
        logger.emit({ level: 'info', event: 'shutdown_completed', outcome: 'success' });
      })();
      return closing;
    },
  };
}

export function mcpEndpoint(config: McpRuntimeConfig): string {
  return `http://${config.host}:${config.port}${MCP_ENDPOINT_PATH}`;
}

function isPortInUse(error: unknown): boolean {
  const code =
    typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
      ? error.code
      : undefined;
  const message = error instanceof Error ? error.message : '';
  return code === 'EADDRINUSE' || /address already in use|port.+in use/iu.test(message);
}
