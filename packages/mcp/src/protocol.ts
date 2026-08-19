import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

import {
  AGENT_COLLAB_CLI_CLIENT_NAME,
  AGENT_CAPABILITY_REGISTRY,
  MCP_ENDPOINT_PATH,
  MCP_LOOPBACK_HOST,
  agentRequestIdSchema,
  type AgentCapabilityDescriptor,
} from '@agent-collab/contracts';
import {
  CLI_COMMAND_REGISTRY,
  hasConsistentCommandRequestId,
  type CommandExecutor,
} from '@agent-collab/cli/command-core';
import { createMcpHonoApp } from '@modelcontextprotocol/hono';
import {
  CLIENT_INFO_META_KEY,
  PROTOCOL_VERSION_META_KEY,
  createMcpHandler,
  isJSONRPCErrorResponse,
  isJsonContentType,
  McpServer,
  type CallToolResult,
  type McpRequestContext,
  type ServerContext,
  type StandardSchemaWithJSON,
} from '@modelcontextprotocol/server';
import { Hono } from 'hono';
import { z } from 'zod';

import { observeEventStream } from './event-stream-observer';
import { createNoopMcpLogger, type McpLogger } from './logger';

export type McpHttpAppOptions = {
  executor: CommandExecutor;
  logger?: McpLogger;
  serviceVersion: string;
};

export function createMcpHttpApp(options: McpHttpAppOptions) {
  const logger = options.logger ?? createNoopMcpLogger();
  const protocolErrorContext = new AsyncLocalStorage<InspectedRequest>();
  const handler = createMcpHandler((requestContext) => createProtocolServer(options, requestContext), {
    legacy: 'stateless',
    onerror: () => {
      const request = protocolErrorContext.getStore();
      if (request !== undefined) request.sdkProtocolError = true;
      logger.emit({
        level: 'error',
        event: 'protocol_error',
        ...(request === undefined
          ? {}
          : {
              requestId: request.requestId,
              callerKind: request.callerKind,
              ...(request.protocolEra === undefined ? {} : { protocolEra: request.protocolEra }),
            }),
        outcome: 'error',
        errorCode: 'MCP_PROTOCOL_ERROR',
      });
    },
  });
  const securedApp = createMcpHonoApp({ host: MCP_LOOPBACK_HOST });
  securedApp.all(MCP_ENDPOINT_PATH, (context) =>
    handler.fetch(context.req.raw, {
      parsedBody: (context.var as { parsedBody?: unknown }).parsedBody,
    }),
  );
  const app = new Hono();
  app.all('*', async (context) => {
    const startedAt = performance.now();
    const request = await inspectRequest(context.req.raw);
    let response: Response;
    try {
      response = await protocolErrorContext.run(request, () => securedApp.fetch(context.req.raw));
    } catch (error) {
      logger.emit({
        level: 'error',
        event: 'request_completed',
        requestId: request.requestId,
        callerKind: request.callerKind,
        ...(request.protocolEra === undefined ? {} : { protocolEra: request.protocolEra }),
        outcome: 'error',
        errorCode: 'INTERNAL_ERROR',
        durationMs: performance.now() - startedAt,
      });
      throw error;
    }
    if (response.status < 400 && isEventStream(response) && response.body !== null) {
      return observeEventStream(response, (observation) => {
        const completion: RequestCompletion =
          observation === 'success'
            ? request.sdkProtocolError
              ? { outcome: 'rejected', errorCode: 'MCP_PROTOCOL_ERROR' }
              : { outcome: 'success' }
            : observation === 'json-rpc-error'
              ? { outcome: 'rejected', errorCode: 'MCP_PROTOCOL_ERROR' }
              : observation === 'cancelled'
                ? { outcome: 'rejected', errorCode: 'MCP_STREAM_CANCELLED' }
                : { outcome: 'error', errorCode: 'INTERNAL_ERROR' };
        emitRequestCompletion(logger, request, response.status, startedAt, completion);
      });
    }
    const rejected = request.sdkProtocolError || response.status >= 400 || (await containsJsonRpcError(response));
    emitRequestCompletion(
      logger,
      request,
      response.status,
      startedAt,
      rejected ? { outcome: 'rejected', errorCode: 'MCP_PROTOCOL_ERROR' } : { outcome: 'success' },
    );
    return response;
  });

  return { app, close: handler.close };
}

function createProtocolServer(options: McpHttpAppOptions, requestContext: McpRequestContext): McpServer {
  const server = new McpServer({ name: '@agent-collab/mcp', version: options.serviceVersion });
  for (const descriptor of AGENT_CAPABILITY_REGISTRY) {
    registerCapability(server, descriptor, options.executor, requestContext, options.logger ?? createNoopMcpLogger());
  }
  return server;
}

function registerCapability(
  server: McpServer,
  descriptor: AgentCapabilityDescriptor,
  executor: CommandExecutor,
  requestContext: McpRequestContext,
  logger: McpLogger,
): void {
  const definition = CLI_COMMAND_REGISTRY.find((candidate) => candidate.id === descriptor.id);
  if (definition === undefined) throw new Error(`Missing CLI command binding for ${descriptor.id}`);
  const annotations = {
    readOnlyHint: descriptor.risk === 'read',
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  };
  server.registerTool(
    descriptor.toolName,
    {
      title: descriptor.title,
      description: descriptor.description,
      inputSchema: createToolInputSchema(definition.inputSchema),
      outputSchema: definition.resultSchema,
      annotations,
    },
    async (input, context) =>
      executeTool(descriptor, requestContext, context, logger, async (currentRequestId) => {
        const result = await executor.execute(descriptor.id, input.data, { requestId: currentRequestId });
        const parsedResult = definition.resultSchema.parse(result);
        if (!hasConsistentCommandRequestId(parsedResult, currentRequestId)) {
          throw new Error('Command result request id mismatch');
        }
        return parsedResult as ToolResultEnvelope;
      }),
  );
}

type ParsedToolInput = { data: unknown };

function createToolInputSchema<TSchema extends z.ZodType>(
  schema: TSchema,
): StandardSchemaWithJSON<unknown, ParsedToolInput> {
  const jsonSchema = z.toJSONSchema(schema, { target: 'draft-2020-12', io: 'input' });
  return {
    '~standard': {
      version: 1,
      vendor: 'agent-collab',
      validate: (value) => ({ value: { data: value } }),
      jsonSchema: {
        input: () => jsonSchema,
        output: () => jsonSchema,
      },
    },
  };
}

function requestId(context: ServerContext, requestContext: McpRequestContext): string {
  return correlationRequestId(
    context.http?.req?.headers.get('x-request-id') ?? requestContext.requestInfo?.headers.get('x-request-id'),
    context.mcpReq.id,
  );
}

type ToolResultEnvelope = { success: boolean } & Record<string, unknown>;

function renderToolResult(result: ToolResultEnvelope): CallToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(result) }],
    structuredContent: result,
    ...(result.success ? {} : { isError: true }),
  };
}

async function executeTool(
  descriptor: AgentCapabilityDescriptor,
  requestContext: McpRequestContext,
  context: ServerContext,
  logger: McpLogger,
  execute: (requestId: string) => Promise<ToolResultEnvelope>,
): Promise<CallToolResult> {
  const startedAt = performance.now();
  const currentRequestId = requestId(context, requestContext);
  try {
    const result = await execute(currentRequestId);
    logger.emit({
      level: result.success ? 'info' : 'warn',
      event: 'tools_call',
      requestId: currentRequestId,
      callerKind: callerKindFromContext(context),
      protocolEra: requestContext.era,
      capability: descriptor.id,
      tool: descriptor.toolName,
      outcome: result.success ? 'success' : 'error',
      ...(!result.success ? { errorCode: resultErrorCode(result) } : {}),
      durationMs: performance.now() - startedAt,
    });
    return renderToolResult(result);
  } catch (error) {
    logger.emit({
      level: 'error',
      event: 'tools_call',
      requestId: currentRequestId,
      callerKind: callerKindFromContext(context),
      protocolEra: requestContext.era,
      capability: descriptor.id,
      tool: descriptor.toolName,
      outcome: 'error',
      errorCode: 'INTERNAL_ERROR',
      durationMs: performance.now() - startedAt,
    });
    throw error;
  }
}

function resultErrorCode(result: Record<string, unknown>): string {
  const error = result.error;
  if (typeof error !== 'object' || error === null || !('code' in error) || typeof error.code !== 'string') {
    return 'INTERNAL_ERROR';
  }
  return error.code;
}

type InspectedRequest = {
  requestId: string;
  method?: string;
  callerKind: 'cli' | 'mcp';
  protocolEra?: 'modern' | 'legacy';
  sdkProtocolError: boolean;
};

async function inspectRequest(request: Request): Promise<InspectedRequest> {
  let body: unknown;
  if (request.method === 'POST' && request.headers.get('content-type')?.toLowerCase().includes('application/json')) {
    try {
      body = await request.clone().json();
    } catch {
      body = undefined;
    }
  }
  const object = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : undefined;
  const method = typeof object?.method === 'string' ? object.method : undefined;
  const params = asRecord(object?.params);
  const metadata = asRecord(params?._meta);
  const clientInfo = metadata?.[CLIENT_INFO_META_KEY] ?? (method === 'initialize' ? params?.clientInfo : undefined);
  const declaredVersion =
    request.headers.get('mcp-protocol-version') ??
    metadata?.[PROTOCOL_VERSION_META_KEY] ??
    (method === 'initialize' ? params?.protocolVersion : undefined);
  const id = object?.id;
  const requestId = correlationRequestId(request.headers.get('x-request-id'), id);
  return {
    requestId,
    method,
    callerKind: callerKindFromClientInfo(clientInfo),
    protocolEra: protocolEra(method, declaredVersion),
    sdkProtocolError: false,
  };
}

function correlationRequestId(...candidates: unknown[]): string {
  for (const candidate of candidates) {
    const value = typeof candidate === 'number' ? String(candidate) : candidate;
    const parsed = agentRequestIdSchema.safeParse(value);
    if (parsed.success) return parsed.data;
  }
  return randomUUID();
}

async function containsJsonRpcError(response: Response): Promise<boolean> {
  const contentType = response.headers.get('content-type');
  try {
    return isJsonContentType(contentType) && isJSONRPCErrorResponse(await response.clone().json());
  } catch {
    return true;
  }
}

type RequestCompletion =
  | { outcome: 'success' }
  | { outcome: 'rejected'; errorCode: 'MCP_PROTOCOL_ERROR' | 'MCP_STREAM_CANCELLED' }
  | { outcome: 'error'; errorCode: 'INTERNAL_ERROR' };

function emitRequestCompletion(
  logger: McpLogger,
  request: InspectedRequest,
  statusCode: number,
  startedAt: number,
  completion: RequestCompletion,
): void {
  const fields = {
    requestId: request.requestId,
    callerKind: request.callerKind,
    ...(request.protocolEra === undefined ? {} : { protocolEra: request.protocolEra }),
    outcome: completion.outcome,
    ...('errorCode' in completion ? { errorCode: completion.errorCode } : {}),
    statusCode,
    durationMs: performance.now() - startedAt,
  };
  logger.emit({
    level:
      completion.outcome === 'error' || statusCode >= 500
        ? 'error'
        : completion.outcome === 'rejected'
          ? 'warn'
          : 'info',
    event: 'request_completed',
    ...fields,
  });
  if (request.method === 'tools/list') {
    logger.emit({
      level: completion.outcome === 'error' ? 'error' : completion.outcome === 'rejected' ? 'warn' : 'info',
      event: 'tools_list',
      ...fields,
    });
  }
}

function isEventStream(response: Response): boolean {
  return response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() === 'text/event-stream';
}

function callerKindFromContext(context: ServerContext): 'cli' | 'mcp' {
  const envelope = asRecord(context.mcpReq.envelope);
  return callerKindFromClientInfo(envelope?.[CLIENT_INFO_META_KEY]);
}

function callerKindFromClientInfo(value: unknown): 'cli' | 'mcp' {
  const clientInfo = asRecord(value);
  return clientInfo?.name === AGENT_COLLAB_CLI_CLIENT_NAME ? 'cli' : 'mcp';
}

function protocolEra(method: string | undefined, version: unknown): 'modern' | 'legacy' | undefined {
  if (method === 'server/discover' || version === '2026-07-28') return 'modern';
  if (method === 'initialize' || version === '2025-11-25') return 'legacy';
  return undefined;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined;
}
