import {
  agentListUnreadEntriesInputSchema,
  agentListUnreadEntriesResultSchema,
  agentMarkEntryReadInputSchema,
  agentMarkEntryReadResultSchema,
  agentMarkEntryUnreadInputSchema,
  agentMarkEntryUnreadResultSchema,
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

import { BusinessApiError, type BusinessApiClient } from './business-api-client';

type ListUnreadResult = z.output<typeof agentListUnreadEntriesResultSchema>;
type MarkReadResult = z.output<typeof agentMarkEntryReadResultSchema>;
type MarkUnreadResult = z.output<typeof agentMarkEntryUnreadResultSchema>;

export type ReadingToolExecutor = {
  listUnread: (input: unknown, requestId: string) => Promise<ListUnreadResult>;
  markRead: (input: unknown, requestId: string) => Promise<MarkReadResult>;
  markUnread: (input: unknown, requestId: string) => Promise<MarkUnreadResult>;
};

export function createReadingToolExecutor(options: { client: BusinessApiClient }): ReadingToolExecutor {
  return {
    listUnread: async (input, requestId) => {
      const parsed = agentListUnreadEntriesInputSchema.safeParse(input);
      if (!parsed.success) return invalidInput(requestId);

      try {
        const query = new URLSearchParams({ scope: 'unread', limit: String(parsed.data.limit) });
        if (parsed.data.cursor !== undefined) query.set('cursor', parsed.data.cursor);
        const [page, counts] = await Promise.all([
          options.client.request({
            method: 'GET',
            path: `/api/reading/entries?${query.toString()}`,
            requestId,
            successSchema: readingEntriesResponseSchema,
          }),
          options.client.request({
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
            options.client.request({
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
        return toolFailure(error, requestId);
      }
    },
    markRead: (input, requestId) =>
      executeReadingCommand({
        client: options.client,
        input,
        inputSchema: agentMarkEntryReadInputSchema,
        command: 'mark-read',
        resultSchema: agentMarkEntryReadResultSchema,
        requestId,
      }),
    markUnread: (input, requestId) =>
      executeReadingCommand({
        client: options.client,
        input,
        inputSchema: agentMarkEntryUnreadInputSchema,
        command: 'mark-unread',
        resultSchema: agentMarkEntryUnreadResultSchema,
        requestId,
      }),
  };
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
    assertCommandOwner(response, input.data.entryId, options.requestId);
    return options.resultSchema.parse({ success: true, data: response.data }) as z.output<TSchema>;
  } catch (error) {
    return options.resultSchema.parse(toolFailure(error, options.requestId)) as z.output<TSchema>;
  }
}

function assertCommandOwner(response: ReadingEntryCommandResponse, entryId: string, requestId: string): void {
  if (response.data.state.entryId !== entryId) {
    throw new BusinessApiError(
      'BUSINESS_API_INVALID_RESPONSE',
      requestId,
      'The local business service returned an invalid response',
    );
  }
}

function assertDetailOwner(
  response: EntryContentDetailResponse,
  entryId: string,
  requestId: string,
): EntryContentDetailResponse['data'] {
  if (response.data.entryId !== entryId) {
    throw new BusinessApiError(
      'BUSINESS_API_INVALID_RESPONSE',
      requestId,
      'The local business service returned an invalid response',
    );
  }
  return response.data;
}

function projectContent(detail: EntryContentDetailResponse['data']): unknown {
  const content = detail.effectiveContent;
  if (content.source === 'none') {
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
    return agentToolErrorEnvelopeSchema.parse({
      success: false,
      error: { version: 1, code: error.code, message: error.message, requestId: error.requestId },
    });
  }
  return agentToolErrorEnvelopeSchema.parse({
    success: false,
    error: { version: 1, code: 'INTERNAL_ERROR', message: 'The tool execution failed', requestId },
  });
}
