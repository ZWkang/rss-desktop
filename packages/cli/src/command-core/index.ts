import {
  agentListUnreadEntriesInputSchema,
  agentListUnreadEntriesResultSchema,
  agentCreateFeedInputSchema,
  agentCreateFeedResultSchema,
  agentDeleteFeedInputSchema,
  agentDeleteFeedResultSchema,
  agentMarkEntryReadInputSchema,
  agentMarkEntryReadResultSchema,
  agentMarkEntryUnreadInputSchema,
  agentMarkEntryUnreadResultSchema,
  type AgentCapabilityDescriptor,
  type AgentCreateFeedInput,
  type AgentCreateFeedResult,
  type AgentDeleteFeedInput,
  type AgentDeleteFeedResult,
  type AgentListUnreadEntriesInput,
  type AgentListUnreadEntriesResult,
  type AgentMarkEntryReadInput,
  type AgentMarkEntryReadResult,
  type AgentMarkEntryUnreadInput,
  type AgentMarkEntryUnreadResult,
} from '@agent-collab/contracts';

export * from './business-api-client';
export * from './reading-handlers';
export * from './feed-handlers';

export type AgentCapabilityId = AgentCapabilityDescriptor['id'];

export type AgentCommandInputById = {
  'reading.list_unread_entries': AgentListUnreadEntriesInput;
  'reading.mark_entry_read': AgentMarkEntryReadInput;
  'reading.mark_entry_unread': AgentMarkEntryUnreadInput;
  'feed.create': AgentCreateFeedInput;
  'feed.delete': AgentDeleteFeedInput;
};

export type AgentCommandResultById = {
  'reading.list_unread_entries': AgentListUnreadEntriesResult;
  'reading.mark_entry_read': AgentMarkEntryReadResult;
  'reading.mark_entry_unread': AgentMarkEntryUnreadResult;
  'feed.create': AgentCreateFeedResult;
  'feed.delete': AgentDeleteFeedResult;
};

export type CommandExecutionContext = {
  requestId: string;
};

export type CommandExecutor = {
  execute: <TId extends AgentCapabilityId>(
    id: TId,
    input: unknown,
    context: CommandExecutionContext,
  ) => Promise<AgentCommandResultById[TId]>;
};

export function hasConsistentCommandRequestId(
  result: AgentCommandResultById[AgentCapabilityId],
  requestId: string,
): boolean {
  return result.success || result.error.requestId === requestId;
}

export type CliCommandDefinition =
  | {
      id: 'reading.list_unread_entries';
      argvPath: readonly ['reading', 'list-unread'];
      usage: 'reading list-unread [--limit N] [--cursor VALUE] [--include-content]';
      inputSchema: typeof agentListUnreadEntriesInputSchema;
      resultSchema: typeof agentListUnreadEntriesResultSchema;
    }
  | {
      id: 'reading.mark_entry_read';
      argvPath: readonly ['reading', 'mark-read'];
      usage: 'reading mark-read <entry-id>';
      inputSchema: typeof agentMarkEntryReadInputSchema;
      resultSchema: typeof agentMarkEntryReadResultSchema;
    }
  | {
      id: 'reading.mark_entry_unread';
      argvPath: readonly ['reading', 'mark-unread'];
      usage: 'reading mark-unread <entry-id>';
      inputSchema: typeof agentMarkEntryUnreadInputSchema;
      resultSchema: typeof agentMarkEntryUnreadResultSchema;
    }
  | {
      id: 'feed.create';
      argvPath: readonly ['feed', 'add'];
      usage: 'feed add <url>';
      inputSchema: typeof agentCreateFeedInputSchema;
      resultSchema: typeof agentCreateFeedResultSchema;
    }
  | {
      id: 'feed.delete';
      argvPath: readonly ['feed', 'delete'];
      usage: 'feed delete <feed-id> [--confirm <feed-id> --expected-entry-count <count>]';
      inputSchema: typeof agentDeleteFeedInputSchema;
      resultSchema: typeof agentDeleteFeedResultSchema;
    };

export const CLI_COMMAND_REGISTRY = Object.freeze([
  {
    id: 'reading.list_unread_entries',
    argvPath: ['reading', 'list-unread'],
    usage: 'reading list-unread [--limit N] [--cursor VALUE] [--include-content]',
    inputSchema: agentListUnreadEntriesInputSchema,
    resultSchema: agentListUnreadEntriesResultSchema,
  },
  {
    id: 'reading.mark_entry_read',
    argvPath: ['reading', 'mark-read'],
    usage: 'reading mark-read <entry-id>',
    inputSchema: agentMarkEntryReadInputSchema,
    resultSchema: agentMarkEntryReadResultSchema,
  },
  {
    id: 'reading.mark_entry_unread',
    argvPath: ['reading', 'mark-unread'],
    usage: 'reading mark-unread <entry-id>',
    inputSchema: agentMarkEntryUnreadInputSchema,
    resultSchema: agentMarkEntryUnreadResultSchema,
  },
  {
    id: 'feed.create',
    argvPath: ['feed', 'add'],
    usage: 'feed add <url>',
    inputSchema: agentCreateFeedInputSchema,
    resultSchema: agentCreateFeedResultSchema,
  },
  {
    id: 'feed.delete',
    argvPath: ['feed', 'delete'],
    usage: 'feed delete <feed-id> [--confirm <feed-id> --expected-entry-count <count>]',
    inputSchema: agentDeleteFeedInputSchema,
    resultSchema: agentDeleteFeedResultSchema,
  },
] as const satisfies readonly CliCommandDefinition[]);
