import { describe, expect, test } from 'bun:test';

import { createMcpLogger, mcpLogRecordSchema } from './index';

describe('MCP structured logger', () => {
  test('serializes strict JSON lines and routes info/warn to stdout and error to stderr', () => {
    const stdoutLines: string[] = [];
    const stderrLines: string[] = [];
    const logger = createMcpLogger({
      now: () => 1_750_000_000_000,
      writeStdout: (line) => stdoutLines.push(line),
      writeStderr: (line) => stderrLines.push(line),
    });

    logger.emit({ level: 'info', event: 'startup_started' });
    logger.emit({
      level: 'warn',
      event: 'request_completed',
      requestId: 'logger-request',
      callerKind: 'cli',
      protocolEra: 'modern',
      outcome: 'rejected',
      errorCode: 'MCP_PROTOCOL_ERROR',
      statusCode: 403,
      durationMs: 1,
    });
    logger.emit({
      level: 'error',
      event: 'startup_failed',
      outcome: 'error',
      errorCode: 'MCP_STARTUP_FAILED',
      stage: 'startup',
      exitCode: 1,
      signal: null,
    });

    expect(stdoutLines).toHaveLength(2);
    expect(stderrLines).toHaveLength(1);
    expect(stdoutLines.map((line) => mcpLogRecordSchema.parse(JSON.parse(line)))).toEqual([
      expect.objectContaining({
        timestamp: '2025-06-15T15:06:40.000Z',
        level: 'info',
        scope: 'mcp',
        event: 'startup_started',
      }),
      expect.objectContaining({
        level: 'warn',
        event: 'request_completed',
        callerKind: 'cli',
        protocolEra: 'modern',
      }),
    ]);
    expect(mcpLogRecordSchema.parse(JSON.parse(stderrLines[0]!))).toEqual(
      expect.objectContaining({
        level: 'error',
        event: 'startup_failed',
        stage: 'startup',
        exitCode: 1,
        signal: null,
      }),
    );
    expect(() =>
      logger.emit({
        level: 'info',
        event: 'request_completed',
        body: 'private-entry-content',
      } as never),
    ).toThrow();
  });
});
