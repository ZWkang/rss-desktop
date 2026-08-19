import { agentRequestIdSchema, mcpServiceErrorStageSchema } from '@agent-collab/contracts';
import { z } from 'zod';

export const mcpLogRecordSchema = z
  .object({
    timestamp: z.string().datetime({ offset: true }),
    level: z.enum(['info', 'warn', 'error']),
    scope: z.literal('mcp'),
    event: z.enum([
      'startup_started',
      'dependency_ready',
      'sidecar_ready',
      'shutdown_started',
      'shutdown_completed',
      'request_completed',
      'tools_list',
      'tools_call',
      'startup_failed',
      'protocol_error',
    ]),
    requestId: agentRequestIdSchema.optional(),
    callerKind: z.enum(['cli', 'mcp']).optional(),
    protocolEra: z.enum(['modern', 'legacy']).optional(),
    capability: z.string().min(1).optional(),
    tool: z.string().min(1).optional(),
    outcome: z.enum(['success', 'error', 'rejected']).optional(),
    errorCode: z.string().min(1).optional(),
    stage: mcpServiceErrorStageSchema.optional(),
    exitCode: z.number().int().nullable().optional(),
    signal: z.string().min(1).nullable().optional(),
    statusCode: z.number().int().min(100).max(599).optional(),
    durationMs: z.number().finite().nonnegative().optional(),
  })
  .strict();

export type McpLogRecord = z.infer<typeof mcpLogRecordSchema>;
export type McpLogFields = Omit<McpLogRecord, 'timestamp' | 'scope'>;

export type McpLogger = {
  emit: (fields: McpLogFields) => void;
};

export function createMcpLogger(
  options: {
    now?: () => number;
    writeStdout?: (line: string) => void;
    writeStderr?: (line: string) => void;
  } = {},
): McpLogger {
  const now = options.now ?? Date.now;
  const writeStdout = options.writeStdout ?? ((line: string) => process.stdout.write(line));
  const writeStderr = options.writeStderr ?? ((line: string) => process.stderr.write(line));
  return {
    emit: (fields) => {
      const record = mcpLogRecordSchema.parse({
        timestamp: new Date(now()).toISOString(),
        scope: 'mcp',
        ...fields,
      });
      const line = `${JSON.stringify(record)}\n`;
      if (record.level === 'error') {
        writeStderr(line);
      } else {
        writeStdout(line);
      }
    },
  };
}

export function createNoopMcpLogger(): McpLogger {
  return { emit: () => {} };
}
