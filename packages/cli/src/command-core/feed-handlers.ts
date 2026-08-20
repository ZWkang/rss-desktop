import {
  agentCreateFeedInputSchema,
  agentCreateFeedResultSchema,
  agentDeleteFeedInputSchema,
  agentDeleteFeedResultSchema,
  createFeedResponseSchema,
  deleteFeedResponseSchema,
  feedDeletePreviewResponseSchema,
  type AgentCreateFeedResult,
  type AgentDeleteFeedResult,
} from '@agent-collab/contracts';

import type { BusinessApiClient } from './business-api-client';
import { invalidBusinessResponse, invalidInput, toolFailure } from './command-errors';

export async function createFeed(
  client: BusinessApiClient,
  rawInput: unknown,
  requestId: string,
): Promise<AgentCreateFeedResult> {
  const input = agentCreateFeedInputSchema.safeParse(rawInput);
  if (!input.success) return agentCreateFeedResultSchema.parse(invalidInput(requestId));
  try {
    const response = await client.request({
      method: 'POST',
      path: '/api/feeds',
      body: input.data,
      requestId,
      successSchema: createFeedResponseSchema,
    });
    return agentCreateFeedResultSchema.parse({
      success: true,
      data: {
        feedId: response.data.feed.id,
        url: response.data.feed.url,
        title: response.data.feed.title,
        format: response.data.feed.format,
        entryCount: response.data.feed.entryCount,
        status: response.data.status,
        insertedEntryCount: response.data.insertedEntryCount,
        ruleEvaluationStatus: response.data.ruleEvaluationStatus,
      },
    });
  } catch (error) {
    return agentCreateFeedResultSchema.parse(toolFailure(error, requestId));
  }
}

export async function deleteFeed(
  client: BusinessApiClient,
  rawInput: unknown,
  requestId: string,
): Promise<AgentDeleteFeedResult> {
  const input = agentDeleteFeedInputSchema.safeParse(rawInput);
  if (!input.success) return agentDeleteFeedResultSchema.parse(invalidInput(requestId));
  try {
    if (input.data.mode === 'preview') {
      const response = await client.request({
        method: 'GET',
        path: `/api/feeds/${encodeURIComponent(input.data.feedId)}/delete-preview`,
        requestId,
        successSchema: feedDeletePreviewResponseSchema,
      });
      if (response.data.feed.id !== input.data.feedId) throw invalidBusinessResponse(requestId);
      return agentDeleteFeedResultSchema.parse({
        success: true,
        data: { mode: 'preview', ...response.data },
      });
    }

    const response = await client.request({
      method: 'DELETE',
      path: `/api/feeds/${encodeURIComponent(input.data.feedId)}`,
      body: {
        confirmFeedId: input.data.confirmFeedId,
        expectedEntryCount: input.data.expectedEntryCount,
      },
      requestId,
      successSchema: deleteFeedResponseSchema,
    });
    if (response.data.feedId !== input.data.feedId) throw invalidBusinessResponse(requestId);
    return agentDeleteFeedResultSchema.parse({ success: true, data: { mode: 'deleted', ...response.data } });
  } catch (error) {
    return agentDeleteFeedResultSchema.parse(toolFailure(error, requestId));
  }
}
