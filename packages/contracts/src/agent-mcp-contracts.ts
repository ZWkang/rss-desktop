import { z } from 'zod';

export const MCP_DEFAULT_PORT = 49_051;
export const MCP_LOOPBACK_HOST = '127.0.0.1' as const;
export const MCP_ENDPOINT_PATH = '/mcp' as const;
export const AGENT_COLLAB_CLI_CLIENT_NAME = '@agent-collab/cli' as const;

const mcpPortSchema = z.number().int().min(1_024).max(65_535);

export const agentRequestIdSchema = z.string().trim().min(1);

export const mcpServiceConfigV1Schema = z
  .object({
    version: z.literal(1),
    enabled: z.boolean(),
    port: mcpPortSchema,
  })
  .strict();

export const mcpServiceErrorCodeSchema = z.enum([
  'MCP_INVALID_CONFIG',
  'MCP_PORT_IN_USE',
  'MCP_SIDECAR_MISSING',
  'MCP_DEPENDENCY_UNAVAILABLE',
  'MCP_STARTUP_TIMEOUT',
  'MCP_STARTUP_FAILED',
  'MCP_RUNTIME_INTERRUPTED',
  'MCP_STOP_TIMEOUT',
  'MCP_CONFIG_READ_FAILED',
  'MCP_CONFIG_WRITE_FAILED',
]);

export const mcpServiceErrorStageSchema = z.enum([
  'configuration',
  'resolve-executable',
  'spawn',
  'dependency',
  'listen',
  'startup',
  'runtime',
  'shutdown',
  'persist',
]);

const mcpServiceErrorDetailsShape = {
  message: z.string().trim().min(1),
  exitCode: z.number().int().nullable(),
};

export const mcpServiceErrorSchema = z.discriminatedUnion('code', [
  z
    .object({
      code: z.literal('MCP_INVALID_CONFIG'),
      stage: z.literal('configuration'),
      ...mcpServiceErrorDetailsShape,
    })
    .strict(),
  z
    .object({
      code: z.literal('MCP_PORT_IN_USE'),
      stage: z.literal('listen'),
      ...mcpServiceErrorDetailsShape,
    })
    .strict(),
  z
    .object({
      code: z.literal('MCP_SIDECAR_MISSING'),
      stage: z.literal('resolve-executable'),
      ...mcpServiceErrorDetailsShape,
    })
    .strict(),
  z
    .object({
      code: z.literal('MCP_DEPENDENCY_UNAVAILABLE'),
      stage: z.literal('dependency'),
      ...mcpServiceErrorDetailsShape,
    })
    .strict(),
  z
    .object({
      code: z.literal('MCP_STARTUP_TIMEOUT'),
      stage: z.literal('startup'),
      ...mcpServiceErrorDetailsShape,
    })
    .strict(),
  z
    .object({
      code: z.literal('MCP_STARTUP_FAILED'),
      stage: z.enum(['spawn', 'listen', 'startup']),
      ...mcpServiceErrorDetailsShape,
    })
    .strict(),
  z
    .object({
      code: z.literal('MCP_RUNTIME_INTERRUPTED'),
      stage: z.literal('runtime'),
      ...mcpServiceErrorDetailsShape,
    })
    .strict(),
  z
    .object({
      code: z.literal('MCP_STOP_TIMEOUT'),
      stage: z.literal('shutdown'),
      ...mcpServiceErrorDetailsShape,
    })
    .strict(),
  z
    .object({
      code: z.literal('MCP_CONFIG_READ_FAILED'),
      stage: z.literal('persist'),
      ...mcpServiceErrorDetailsShape,
    })
    .strict(),
  z
    .object({
      code: z.literal('MCP_CONFIG_WRITE_FAILED'),
      stage: z.literal('persist'),
      ...mcpServiceErrorDetailsShape,
    })
    .strict(),
]);

const mcpEndpointSchema = z.url().superRefine((value, context) => {
  const url = new URL(value);
  const port = Number(url.port);
  if (
    url.protocol !== 'http:' ||
    url.hostname !== MCP_LOOPBACK_HOST ||
    url.pathname !== MCP_ENDPOINT_PATH ||
    url.username.length > 0 ||
    url.password.length > 0 ||
    url.search.length > 0 ||
    url.hash.length > 0 ||
    !Number.isInteger(port) ||
    port < 1_024 ||
    port > 65_535
  ) {
    context.addIssue({
      code: 'custom',
      message: 'MCP endpoint must be an explicit loopback HTTP /mcp URL on a non-privileged port',
    });
  }
});

export const mcpServiceStatusSchema = z
  .discriminatedUnion('status', [
    z.object({ status: z.literal('disabled') }).strict(),
    z.object({ status: z.literal('starting') }).strict(),
    z.object({ status: z.literal('restarting') }).strict(),
    z.object({ status: z.literal('ready'), endpoint: mcpEndpointSchema }).strict(),
    z.object({ status: z.literal('failed'), error: mcpServiceErrorSchema }).strict(),
    z.object({ status: z.literal('interrupted'), error: mcpServiceErrorSchema }).strict(),
  ])
  .superRefine((state, context) => {
    if (
      state.status === 'interrupted' &&
      (state.error.code !== 'MCP_RUNTIME_INTERRUPTED' || state.error.stage !== 'runtime')
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Interrupted MCP state must describe a runtime interruption',
        path: ['error'],
      });
    }
    if (state.status === 'failed' && state.error.code === 'MCP_RUNTIME_INTERRUPTED') {
      context.addIssue({
        code: 'custom',
        message: 'Runtime interruptions must use the interrupted MCP state',
        path: ['status'],
      });
    }
  });

export const mcpSidecarReadyEventSchema = z
  .object({
    type: z.literal('mcp-sidecar-ready'),
    protocolVersion: z.literal(1),
    host: z.literal(MCP_LOOPBACK_HOST),
    port: mcpPortSchema,
    pid: z.number().int().positive(),
    serviceName: z.literal('@agent-collab/mcp'),
    serviceVersion: z.string().trim().min(1),
  })
  .strict();

export const mcpSidecarStartupStageSchema = z.enum(['configuration', 'dependency', 'listen', 'startup']);

export const mcpSidecarFailureEventSchema = z
  .object({
    type: z.literal('mcp-sidecar-failure'),
    protocolVersion: z.literal(1),
    stage: mcpSidecarStartupStageSchema,
    error: z
      .object({
        code: mcpServiceErrorCodeSchema,
        message: z.string().trim().min(1),
      })
      .strict(),
  })
  .strict()
  .superRefine((event, context) => {
    const validCodeForStage =
      (event.stage === 'configuration' && event.error.code === 'MCP_INVALID_CONFIG') ||
      (event.stage === 'dependency' && event.error.code === 'MCP_DEPENDENCY_UNAVAILABLE') ||
      (event.stage === 'listen' && ['MCP_PORT_IN_USE', 'MCP_STARTUP_FAILED'].includes(event.error.code)) ||
      (event.stage === 'startup' && event.error.code === 'MCP_STARTUP_FAILED');
    if (!validCodeForStage) {
      context.addIssue({
        code: 'custom',
        message: 'MCP sidecar failure code must match its startup stage',
        path: ['error', 'code'],
      });
    }
  });

export const mcpSidecarEventSchema = z.union([mcpSidecarReadyEventSchema, mcpSidecarFailureEventSchema]);

export const agentCapabilityRiskSchema = z.enum(['read', 'reversible-write', 'network-write', 'destructive-write']);

export const agentCapabilityAnnotationsSchema = z
  .object({
    readOnlyHint: z.boolean(),
    destructiveHint: z.boolean(),
    idempotentHint: z.boolean(),
    openWorldHint: z.boolean(),
  })
  .strict();

const readAnnotationsSchema = z
  .object({
    readOnlyHint: z.literal(true),
    destructiveHint: z.literal(false),
    idempotentHint: z.literal(true),
    openWorldHint: z.literal(false),
  })
  .strict();

const reversibleWriteAnnotationsSchema = z
  .object({
    readOnlyHint: z.literal(false),
    destructiveHint: z.literal(false),
    idempotentHint: z.literal(true),
    openWorldHint: z.literal(false),
  })
  .strict();

const listUnreadDescriptorSchema = z
  .object({
    version: z.literal(1),
    id: z.literal('reading.list_unread_entries'),
    toolName: z.literal('reading_list_unread_entries'),
    title: z.string().trim().min(1),
    description: z.string().trim().min(1),
    risk: z.literal('read'),
    annotations: readAnnotationsSchema,
    inputSchema: z.literal('agentListUnreadEntriesInputV1'),
    outputSchema: z.literal('agentListUnreadEntriesResultV1'),
  })
  .strict();

const markReadDescriptorSchema = z
  .object({
    version: z.literal(1),
    id: z.literal('reading.mark_entry_read'),
    toolName: z.literal('reading_mark_entry_read'),
    title: z.string().trim().min(1),
    description: z.string().trim().min(1),
    risk: z.literal('reversible-write'),
    annotations: reversibleWriteAnnotationsSchema,
    inputSchema: z.literal('agentMarkEntryReadInputV1'),
    outputSchema: z.literal('agentMarkEntryReadResultV1'),
  })
  .strict();

const markUnreadDescriptorSchema = z
  .object({
    version: z.literal(1),
    id: z.literal('reading.mark_entry_unread'),
    toolName: z.literal('reading_mark_entry_unread'),
    title: z.string().trim().min(1),
    description: z.string().trim().min(1),
    risk: z.literal('reversible-write'),
    annotations: reversibleWriteAnnotationsSchema,
    inputSchema: z.literal('agentMarkEntryUnreadInputV1'),
    outputSchema: z.literal('agentMarkEntryUnreadResultV1'),
  })
  .strict();

const createFeedDescriptorSchema = z
  .object({
    version: z.literal(1),
    id: z.literal('feed.create'),
    toolName: z.literal('feed_create'),
    title: z.string().trim().min(1),
    description: z.string().trim().min(1),
    risk: z.literal('network-write'),
    annotations: z
      .object({
        readOnlyHint: z.literal(false),
        destructiveHint: z.literal(false),
        idempotentHint: z.literal(true),
        openWorldHint: z.literal(true),
      })
      .strict(),
    inputSchema: z.literal('agentCreateFeedInputV1'),
    outputSchema: z.literal('agentCreateFeedResultV1'),
  })
  .strict();

const deleteFeedDescriptorSchema = z
  .object({
    version: z.literal(1),
    id: z.literal('feed.delete'),
    toolName: z.literal('feed_delete'),
    title: z.string().trim().min(1),
    description: z.string().trim().min(1),
    risk: z.literal('destructive-write'),
    annotations: z
      .object({
        readOnlyHint: z.literal(false),
        destructiveHint: z.literal(true),
        idempotentHint: z.literal(true),
        openWorldHint: z.literal(false),
      })
      .strict(),
    inputSchema: z.literal('agentDeleteFeedInputV1'),
    outputSchema: z.literal('agentDeleteFeedResultV1'),
  })
  .strict();

export const agentCapabilityDescriptorSchema = z.discriminatedUnion('id', [
  listUnreadDescriptorSchema,
  markReadDescriptorSchema,
  markUnreadDescriptorSchema,
  createFeedDescriptorSchema,
  deleteFeedDescriptorSchema,
]);

export const agentCapabilityRegistrySchema = z.tuple([
  listUnreadDescriptorSchema,
  markReadDescriptorSchema,
  markUnreadDescriptorSchema,
  createFeedDescriptorSchema,
  deleteFeedDescriptorSchema,
]);

export const AGENT_CAPABILITY_REGISTRY = Object.freeze(
  agentCapabilityRegistrySchema.parse([
    {
      version: 1,
      id: 'reading.list_unread_entries',
      toolName: 'reading_list_unread_entries',
      title: '列出未读条目',
      description: '按稳定游标列出未读 Entry，可选择读取已经持久化的当前正文。',
      risk: 'read',
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: 'agentListUnreadEntriesInputV1',
      outputSchema: 'agentListUnreadEntriesResultV1',
    },
    {
      version: 1,
      id: 'reading.mark_entry_read',
      toolName: 'reading_mark_entry_read',
      title: '标记为已读',
      description: '把一个 Entry 标记为已读；重复调用保持幂等，可用未读操作撤销。',
      risk: 'reversible-write',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: 'agentMarkEntryReadInputV1',
      outputSchema: 'agentMarkEntryReadResultV1',
    },
    {
      version: 1,
      id: 'reading.mark_entry_unread',
      toolName: 'reading_mark_entry_unread',
      title: '标记为未读',
      description: '把一个 Entry 标记为未读；重复调用保持幂等，可用已读操作撤销。',
      risk: 'reversible-write',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: 'agentMarkEntryUnreadInputV1',
      outputSchema: 'agentMarkEntryUnreadResultV1',
    },
    {
      version: 1,
      id: 'feed.create',
      toolName: 'feed_create',
      title: '增加信源',
      description: '抓取并订阅一个公开 HTTP(S) Feed，将真实 Feed 与 Entry 写入本地数据库。',
      risk: 'network-write',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
      inputSchema: 'agentCreateFeedInputV1',
      outputSchema: 'agentCreateFeedResultV1',
    },
    {
      version: 1,
      id: 'feed.delete',
      toolName: 'feed_delete',
      title: '删除信源',
      description: '预览或永久删除一个 Feed，以及它拥有的文章、阅读状态、正文、修订和派生数据。',
      risk: 'destructive-write',
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
      inputSchema: 'agentDeleteFeedInputV1',
      outputSchema: 'agentDeleteFeedResultV1',
    },
  ]),
);

export const agentListUnreadEntriesInputSchema = z
  .object({
    limit: z.number().int().min(1).max(100).default(50),
    cursor: z.string().trim().min(1).optional(),
    includeContent: z.boolean().default(false),
  })
  .strict();

const agentEntryIdSchema = z.string().trim().min(1);

export const agentMarkEntryReadInputSchema = z.object({ entryId: agentEntryIdSchema }).strict();
export const agentMarkEntryUnreadInputSchema = agentMarkEntryReadInputSchema;

export const agentToolErrorCodeSchema = z.enum([
  'INVALID_REQUEST',
  'ENTRY_NOT_FOUND',
  'FEED_ALREADY_EXISTS',
  'FEED_URL_BLOCKED',
  'FEED_REDIRECT_BLOCKED',
  'FEED_FETCH_FAILED',
  'FEED_HTTP_ERROR',
  'FEED_FORMAT_UNSUPPORTED',
  'FEED_PARSE_FAILED',
  'FEED_NOT_FOUND',
  'FEED_DELETE_CONFIRMATION_MISMATCH',
  'FEED_DELETE_PREVIEW_STALE',
  'FEED_DELETE_IDEMPOTENCY_CONFLICT',
  'BUSINESS_API_UNAVAILABLE',
  'BUSINESS_API_ERROR',
  'BUSINESS_API_INVALID_RESPONSE',
  'INTERNAL_ERROR',
]);

export const agentToolErrorEnvelopeSchema = z
  .object({
    success: z.literal(false),
    error: z
      .object({
        version: z.literal(1),
        code: agentToolErrorCodeSchema,
        message: z.string().trim().min(1),
        requestId: agentRequestIdSchema,
      })
      .strict(),
  })
  .strict();

export type McpServiceConfigV1 = z.infer<typeof mcpServiceConfigV1Schema>;
export type McpServiceErrorCode = z.infer<typeof mcpServiceErrorCodeSchema>;
export type McpServiceErrorStage = z.infer<typeof mcpServiceErrorStageSchema>;
export type McpServiceError = z.infer<typeof mcpServiceErrorSchema>;
export type McpServiceStatus = z.infer<typeof mcpServiceStatusSchema>;
export type McpSidecarReadyEvent = z.infer<typeof mcpSidecarReadyEventSchema>;
export type McpSidecarFailureEvent = z.infer<typeof mcpSidecarFailureEventSchema>;
export type McpSidecarEvent = z.infer<typeof mcpSidecarEventSchema>;
export type AgentCapabilityRisk = z.infer<typeof agentCapabilityRiskSchema>;
export type AgentCapabilityAnnotations = z.infer<typeof agentCapabilityAnnotationsSchema>;
export type AgentCapabilityDescriptor = z.infer<typeof agentCapabilityDescriptorSchema>;
export type AgentListUnreadEntriesInput = z.infer<typeof agentListUnreadEntriesInputSchema>;
export type AgentMarkEntryReadInput = z.infer<typeof agentMarkEntryReadInputSchema>;
export type AgentMarkEntryUnreadInput = z.infer<typeof agentMarkEntryUnreadInputSchema>;
export type AgentToolErrorCode = z.infer<typeof agentToolErrorCodeSchema>;
export type AgentToolErrorEnvelope = z.infer<typeof agentToolErrorEnvelopeSchema>;
