import {
  agentListUnreadEntriesInputSchema,
  agentListUnreadEntriesResultSchema,
  agentMarkEntryReadInputSchema,
  agentMarkEntryReadResultSchema,
  agentMarkEntryUnreadInputSchema,
  agentMarkEntryUnreadResultSchema,
  agentRequestIdSchema,
  agentToolErrorEnvelopeSchema,
  entryContentDetailResponseSchema,
  readingCountsResponseSchema,
  readingEntriesResponseSchema,
  readingEntryCommandResponseSchema,
  type AgentToolErrorEnvelope,
  type EntryContentDetailResponse,
  type ReadingEntryCommandResponse,
} from '@agent-collab/contracts';
import { z } from 'zod';

import { BusinessApiError, createBusinessApiClient, type BusinessApiClient } from './business-api-client';
import type { AgentCapabilityId, AgentCommandResultById, CommandExecutionContext, CommandExecutor } from './index';

type AnyCommandResult = AgentCommandResultById[AgentCapabilityId];

export type CommandExecutorOptions = {
  client: BusinessApiClient;
};

export type BusinessCommandCoreOptions = {
  businessApiBaseUrl: URL;
  localApiToken: string;
};

export function createBusinessCommandExecutor(options: BusinessCommandCoreOptions): CommandExecutor {
  return createCommandExecutor({
    client: createBusinessApiClient({ baseUrl: options.businessApiBaseUrl, localApiToken: options.localApiToken }),
  });
}

export function createCommandExecutor(options: CommandExecutorOptions): CommandExecutor {
  const execute = async (
    id: AgentCapabilityId,
    input: unknown,
    context: CommandExecutionContext,
  ): Promise<AnyCommandResult> => {
    const requestId = agentRequestIdSchema.parse(context.requestId);
    switch (id) {
      case 'reading.list_unread_entries':
        return listUnread(options.client, input, requestId);
      case 'reading.mark_entry_read':
        return executeReadingCommand({
          client: options.client,
          input,
          inputSchema: agentMarkEntryReadInputSchema,
          command: 'mark-read',
          resultSchema: agentMarkEntryReadResultSchema,
          requestId,
        });
      case 'reading.mark_entry_unread':
        return executeReadingCommand({
          client: options.client,
          input,
          inputSchema: agentMarkEntryUnreadInputSchema,
          command: 'mark-unread',
          resultSchema: agentMarkEntryUnreadResultSchema,
          requestId,
        });
      default:
        return assertNever(id);
    }
  };

  return { execute: execute as CommandExecutor['execute'] };
}

async function listUnread(client: BusinessApiClient, input: unknown, requestId: string) {
  const parsed = agentListUnreadEntriesInputSchema.safeParse(input);
  if (!parsed.success) return agentListUnreadEntriesResultSchema.parse(invalidInput(requestId));

  try {
    const query = new URLSearchParams({ scope: 'unread', limit: String(parsed.data.limit) });
    if (parsed.data.cursor !== undefined) query.set('cursor', parsed.data.cursor);
    const [page, counts] = await Promise.all([
      client.request({
        method: 'GET',
        path: `/api/reading/entries?${query.toString()}`,
        requestId,
        successSchema: readingEntriesResponseSchema,
      }),
      client.request({
        method: 'GET',
        path: '/api/reading/counts',
        requestId,
        successSchema: readingCountsResponseSchema,
      }),
    ]);

    const entries = page.data.entries.map(({ entry, state }) => ({
      entryId: entry.id,
      feedId: entry.feedId,
      sourceKey: entry.sourceKey,
      title: entry.title,
      author: entry.author,
      publishedAtMs: entry.publishedAtMs,
      state,
    }));
    if (entries.some((entry) => entry.entryId !== entry.state.entryId || entry.state.isRead)) {
      throw invalidResponse(requestId);
    }
    if (!parsed.data.includeContent) {
      return agentListUnreadEntriesResultSchema.parse({
        success: true,
        data: {
          includeContent: false,
          entries,
          nextCursor: page.data.nextCursor,
          counts: counts.data,
        },
      });
    }

    const details = await Promise.all(
      entries.map((entry) =>
        client.request({
          method: 'GET',
          path: `/api/entries/${encodeURIComponent(entry.entryId)}/content`,
          requestId,
          successSchema: entryContentDetailResponseSchema,
        }),
      ),
    );
    return agentListUnreadEntriesResultSchema.parse({
      success: true,
      data: {
        includeContent: true,
        entries: entries.map((entry, index) => ({
          ...entry,
          content: projectContent(assertDetailOwner(details[index]!, entry.entryId, requestId)),
        })),
        nextCursor: page.data.nextCursor,
        counts: counts.data,
      },
    });
  } catch (error) {
    return agentListUnreadEntriesResultSchema.parse(toolFailure(error, requestId));
  }
}

async function executeReadingCommand<
  TSchema extends typeof agentMarkEntryReadResultSchema | typeof agentMarkEntryUnreadResultSchema,
>(options: {
  client: BusinessApiClient;
  input: unknown;
  inputSchema: typeof agentMarkEntryReadInputSchema;
  command: 'mark-read' | 'mark-unread';
  resultSchema: TSchema;
  requestId: string;
}): Promise<z.output<TSchema>> {
  const input = options.inputSchema.safeParse(options.input);
  if (!input.success) return options.resultSchema.parse(invalidInput(options.requestId)) as z.output<TSchema>;

  try {
    const response = await options.client.request({
      method: 'POST',
      path: `/api/reading/entries/${encodeURIComponent(input.data.entryId)}/commands`,
      body: { command: options.command },
      requestId: options.requestId,
      successSchema: readingEntryCommandResponseSchema,
    });
    assertCommandResult(response, input.data.entryId, options.command, options.requestId);
    return options.resultSchema.parse({ success: true, data: response.data }) as z.output<TSchema>;
  } catch (error) {
    return options.resultSchema.parse(toolFailure(error, options.requestId)) as z.output<TSchema>;
  }
}

function assertCommandResult(
  response: ReadingEntryCommandResponse,
  entryId: string,
  command: 'mark-read' | 'mark-unread',
  requestId: string,
): void {
  if (response.data.state.entryId !== entryId || response.data.state.isRead !== (command === 'mark-read')) {
    throw invalidResponse(requestId);
  }
}

function assertDetailOwner(
  response: EntryContentDetailResponse,
  entryId: string,
  requestId: string,
): EntryContentDetailResponse['data'] {
  if (response.data.entryId !== entryId) throw invalidResponse(requestId);
  return response.data;
}

function projectContent(detail: EntryContentDetailResponse['data']): unknown {
  const content = detail.effectiveContent;
  if (content.source === 'none' || content.source === 'feed-summary') {
    return { contentAvailable: false, source: 'none', contentHtml: null, contentText: null };
  }
  return {
    contentAvailable: true,
    source: content.source,
    contentHtml: content.contentHtml,
    contentText: content.contentText,
  };
}

function invalidInput(requestId: string): AgentToolErrorEnvelope {
  return agentToolErrorEnvelopeSchema.parse({
    success: false,
    error: { version: 1, code: 'INVALID_REQUEST', message: 'The tool input is invalid', requestId },
  });
}

function toolFailure(error: unknown, requestId: string): AgentToolErrorEnvelope {
  if (error instanceof BusinessApiError) {
    const correlatedError = error.requestId === requestId ? error : invalidResponse(requestId);
    return agentToolErrorEnvelopeSchema.parse({
      success: false,
      error: {
        version: 1,
        code: correlatedError.code,
        message: correlatedError.message,
        requestId: correlatedError.requestId,
      },
    });
  }
  return agentToolErrorEnvelopeSchema.parse({
    success: false,
    error: { version: 1, code: 'INTERNAL_ERROR', message: 'The tool execution failed', requestId },
  });
}

function invalidResponse(requestId: string): BusinessApiError {
  return new BusinessApiError(
    'BUSINESS_API_INVALID_RESPONSE',
    requestId,
    'The local business service returned an invalid response',
  );
}

function assertNever(value: never): never {
  throw new Error(`Unsupported command capability: ${String(value)}`);
}
