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
  constructor(message: string) {
    super(message);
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

export function createMcpCommandExecutor(options: McpCommandExecutorOptions): CliCommandExecutor {
  const client = new Client(options.clientInfo, { versionNegotiation: { mode: 'auto' } });
  let connectPromise: Promise<void> | undefined;
  let closed = false;

  const connect = (requestId: string): Promise<void> => {
    if (closed) return Promise.reject(new CliTransportError('The MCP client is closed'));
    connectPromise ??= client
      .connect(
        new StreamableHTTPClientTransport(options.endpoint, {
          requestInit: { headers: { 'x-request-id': requestId } },
        }),
      )
      .catch(() => {
        throw new CliTransportError('The MCP endpoint is unavailable or protocol negotiation failed');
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
    let response: Awaited<ReturnType<Client['callTool']>>;
    try {
      response = await client.callTool({
        name: descriptor.toolName,
        arguments: parsedInput.data,
      });
    } catch {
      throw new CliTransportError('The MCP tool call failed');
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
      } catch {
        throw new CliTransportError('The MCP client failed to close');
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
