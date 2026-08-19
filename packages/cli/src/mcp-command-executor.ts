import { AGENT_CAPABILITY_REGISTRY } from '@agent-collab/contracts';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

import {
  CLI_COMMAND_REGISTRY,
  hasConsistentCommandRequestId,
  type AgentCapabilityId,
  type AgentCommandResultById,
  type CommandExecutor,
} from './command-core';

export class CliTransportError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'CliTransportError';
  }
}

export type CliCommandExecutor = CommandExecutor & {
  close: () => Promise<void>;
};

export type McpCommandExecutorOptions = {
  endpoint: URL;
  clientInfo: {
    name: string;
    version: string;
  };
};

type McpCommandClient = Pick<Client, 'connect' | 'listTools' | 'callTool' | 'close'>;

export type McpCommandExecutorDependencies = {
  client?: McpCommandClient;
  createTransport?: (endpoint: URL, requestId: string) => Parameters<Client['connect']>[0];
};

export function createMcpCommandExecutor(
  options: McpCommandExecutorOptions,
  dependencies: McpCommandExecutorDependencies = {},
): CliCommandExecutor {
  const client: McpCommandClient =
    dependencies.client ?? new Client(options.clientInfo, { versionNegotiation: { mode: 'auto' } });
  const createTransport =
    dependencies.createTransport ??
    ((endpoint: URL, requestId: string) =>
      new StreamableHTTPClientTransport(endpoint, {
        requestInit: { headers: { 'x-request-id': requestId } },
      }));
  let connectPromise: Promise<void> | undefined;
  let closed = false;

  const connect = (requestId: string): Promise<void> => {
    if (closed) return Promise.reject(new CliTransportError('The MCP client is closed'));
    connectPromise ??= client.connect(createTransport(options.endpoint, requestId)).catch((error: unknown) => {
      throw new CliTransportError('The MCP endpoint is unavailable or protocol negotiation failed', {
        cause: error,
      });
    });
    return connectPromise;
  };

  const execute = async <TId extends AgentCapabilityId>(
    id: TId,
    input: unknown,
    context: { requestId: string },
  ): Promise<AgentCommandResultById[TId]> => {
    const definition = CLI_COMMAND_REGISTRY.find((candidate) => candidate.id === id);
    const descriptor = AGENT_CAPABILITY_REGISTRY.find((candidate) => candidate.id === id);
    if (definition === undefined || descriptor === undefined) {
      throw new CliTransportError('The command capability is not registered');
    }

    const parsedInput = definition.inputSchema.safeParse(input);
    if (!parsedInput.success) {
      return definition.resultSchema.parse({
        success: false,
        error: {
          version: 1,
          code: 'INVALID_REQUEST',
          message: 'The tool input is invalid',
          requestId: context.requestId,
        },
      }) as AgentCommandResultById[TId];
    }

    await connect(context.requestId);
    let tools: Awaited<ReturnType<McpCommandClient['listTools']>>;
    try {
      tools = await client.listTools();
    } catch (error) {
      throw new CliTransportError('The MCP tool registry request failed', { cause: error });
    }
    if (!tools.tools.some((tool) => tool.name === descriptor.toolName)) {
      throw new CliTransportError('The MCP endpoint does not advertise the requested capability');
    }

    let response: Awaited<ReturnType<Client['callTool']>>;
    try {
      response = await client.callTool({
        name: descriptor.toolName,
        arguments: parsedInput.data,
      });
    } catch (error) {
      throw new CliTransportError('The MCP tool call failed', { cause: error });
    }

    return parseMcpCommandResult(id, response.structuredContent, response.isError, context.requestId);
  };

  return {
    execute,
    close: async () => {
      if (closed) return;
      closed = true;
      try {
        await client.close();
      } catch (error) {
        throw new CliTransportError('The MCP client failed to close', { cause: error });
      }
    },
  };
}

export function hasConsistentToolErrorFlag(isError: boolean | undefined, success: boolean): boolean {
  return Boolean(isError) === !success;
}

export function parseMcpCommandResult<TId extends AgentCapabilityId>(
  id: TId,
  structuredContent: unknown,
  isError: boolean | undefined,
  requestId: string,
): AgentCommandResultById[TId] {
  const definition = CLI_COMMAND_REGISTRY.find((candidate) => candidate.id === id);
  if (definition === undefined) throw new CliTransportError('The command capability is not registered');

  const parsedResult = definition.resultSchema.safeParse(structuredContent);
  if (
    !parsedResult.success ||
    !hasConsistentToolErrorFlag(isError, parsedResult.data.success) ||
    !hasConsistentCommandRequestId(parsedResult.data, requestId)
  ) {
    throw new CliTransportError('The MCP endpoint returned an invalid command result');
  }
  return parsedResult.data as AgentCommandResultById[TId];
}
