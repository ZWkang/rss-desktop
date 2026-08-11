import {
  mcpSidecarFailureEventSchema,
  type McpServiceErrorCode,
  type McpSidecarFailureEvent,
} from '@agent-collab/contracts';

import { loadMcpConfig, McpConfigurationError } from './config';
import { createMcpLogger, type McpLogger } from './logger';
import { McpStartupError, startMcpServer, type RunningMcpServer } from './server';

export type SidecarOutput = {
  writeStdout: (line: string) => void;
  writeStderr: (line: string) => void;
};

export async function runMcpSidecar(
  environment: Record<string, string | undefined> = process.env,
  output: SidecarOutput = {
    writeStdout: (line) => process.stdout.write(line),
    writeStderr: (line) => process.stderr.write(line),
  },
): Promise<void> {
  const logger = createMcpLogger({ writeStdout: output.writeStdout, writeStderr: output.writeStderr });
  let config: ReturnType<typeof loadMcpConfig>;
  try {
    config = loadMcpConfig(environment);
  } catch (error) {
    reportFailure(
      logger,
      output,
      'configuration',
      error instanceof McpConfigurationError ? error.code : 'MCP_INVALID_CONFIG',
      'The MCP sidecar configuration is invalid',
    );
    process.exitCode = 1;
    return;
  }

  let running: RunningMcpServer;
  try {
    running = await startMcpServer(config, logger);
  } catch (error) {
    const startupError =
      error instanceof McpStartupError
        ? error
        : new McpStartupError('MCP_STARTUP_FAILED', 'startup', 'The MCP sidecar failed to start');
    reportFailure(logger, output, startupError.stage, startupError.code, startupError.message);
    process.exitCode = 1;
    return;
  }

  output.writeStdout(`${JSON.stringify(running.readyEvent)}\n`);
  registerShutdown(running, logger);
}

function reportFailure(
  logger: McpLogger,
  output: SidecarOutput,
  stage: McpSidecarFailureEvent['stage'],
  code: McpServiceErrorCode,
  message: string,
): void {
  logger.emit({
    level: 'error',
    event: 'startup_failed',
    outcome: 'error',
    errorCode: code,
    stage,
    exitCode: 1,
    signal: null,
  });
  const event = mcpSidecarFailureEventSchema.parse({
    type: 'mcp-sidecar-failure',
    protocolVersion: 1,
    stage,
    error: { code, message },
  });
  output.writeStdout(`${JSON.stringify(event)}\n`);
}

function registerShutdown(running: RunningMcpServer, logger: McpLogger): void {
  let shutdown: Promise<void> | undefined;
  const close = (): void => {
    shutdown ??= running.close().catch(() => {
      logger.emit({
        level: 'error',
        event: 'shutdown_completed',
        outcome: 'error',
        errorCode: 'MCP_RUNTIME_INTERRUPTED',
        stage: 'shutdown',
        exitCode: 1,
        signal: null,
      });
      process.exitCode = 1;
    });
  };
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
}

if (import.meta.main) {
  void runMcpSidecar();
}
