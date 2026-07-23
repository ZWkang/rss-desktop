import {
  createTagRequestSchema,
  deleteTagRequestSchema,
  deleteTagResponseSchema,
  entryTagBatchCommandSchema,
  entryTagCommandResponseSchema,
  entryTagCommandSchema,
  entryTagListResponseSchema,
  feedDefaultTagBackfillPreviewResponseSchema,
  feedDefaultTagBackfillRequestSchema,
  feedDefaultTagBackfillResponseSchema,
  feedDefaultTagCommandResponseSchema,
  feedDefaultTagCommandSchema,
  feedDefaultTagListResponseSchema,
  renameTagRequestSchema,
  tagInUseErrorResponseSchema,
  tagListResponseSchema,
  tagMutationResponseSchema,
  tagNameConflictErrorResponseSchema,
  tagVersionConflictErrorResponseSchema,
  feedDefaultTagConflictErrorResponseSchema,
  type DeleteTagResponse,
  type EntryTagCommandResponse,
  type EntryTagListResponse,
  type FeedDefaultTagBackfillPreviewResponse,
  type FeedDefaultTagBackfillResponse,
  type FeedDefaultTagCommandResponse,
  type FeedDefaultTagListResponse,
  type TagListResponse,
  type TagMutationResponse,
} from '@agent-collab/contracts';
import { Hono, type Context } from 'hono';

import { createErrorResponse } from '../http/responses';
import { TagServiceError, type TagService } from '../tag/service';
import type { AppBindings } from '../types';

export function createTagRoutes(service: TagService): Hono<AppBindings> {
  const routes = new Hono<AppBindings>();

  routes.get('/tags', (context) => {
    const response: TagListResponse = { success: true, data: service.listTags() };
    return context.json(tagListResponseSchema.parse(response));
  });

  routes.post('/tags', async (context) => {
    const body = await readJsonBody(context);
    if (!body.success) return invalidRequest(context, 'Request body must be valid JSON');
    const request = createTagRequestSchema.safeParse(body.data);
    if (!request.success) return invalidRequest(context, request.error.issues[0]?.message ?? 'Invalid Tag');
    try {
      const response: TagMutationResponse = { success: true, data: service.createTag(request.data) };
      return context.json(tagMutationResponseSchema.parse(response));
    } catch (error) {
      return handleTagServiceError(context, error);
    }
  });

  routes.patch('/tags/:tagId', async (context) => {
    const body = await readJsonBody(context);
    if (!body.success) return invalidRequest(context, 'Request body must be valid JSON');
    const request = renameTagRequestSchema.safeParse(body.data);
    if (!request.success) return invalidRequest(context, request.error.issues[0]?.message ?? 'Invalid Tag rename');
    const tagId = context.req.param('tagId');
    try {
      const response: TagMutationResponse = {
        success: true,
        data: service.renameTag(tagId, request.data),
      };
      return context.json(tagMutationResponseSchema.parse(response));
    } catch (error) {
      return handleTagServiceError(context, error, { tagId });
    }
  });

  routes.delete('/tags/:tagId', async (context) => {
    const body = await readJsonBody(context);
    if (!body.success) return invalidRequest(context, 'Request body must be valid JSON');
    const request = deleteTagRequestSchema.safeParse(body.data);
    if (!request.success) return invalidRequest(context, request.error.issues[0]?.message ?? 'Invalid Tag delete');
    const tagId = context.req.param('tagId');
    try {
      const response: DeleteTagResponse = {
        success: true,
        data: service.deleteTag(tagId, request.data),
      };
      return context.json(deleteTagResponseSchema.parse(response));
    } catch (error) {
      return handleTagServiceError(context, error, { tagId });
    }
  });

  routes.get('/entries/:entryId/tags', (context) => {
    try {
      const response: EntryTagListResponse = {
        success: true,
        data: service.listEntryTags(context.req.param('entryId')),
      };
      return context.json(entryTagListResponseSchema.parse(response));
    } catch (error) {
      return handleTagServiceError(context, error);
    }
  });

  routes.post('/entries/:entryId/tags/commands', async (context) => {
    const body = await readJsonBody(context);
    if (!body.success) return invalidRequest(context, 'Request body must be valid JSON');
    const request = entryTagCommandSchema.safeParse(body.data);
    if (!request.success) {
      return invalidRequest(context, request.error.issues[0]?.message ?? 'Invalid Entry Tag command');
    }
    try {
      const response: EntryTagCommandResponse = {
        success: true,
        data: service.commandEntryTags(context.req.param('entryId'), request.data),
      };
      return context.json(entryTagCommandResponseSchema.parse(response));
    } catch (error) {
      return handleTagServiceError(context, error);
    }
  });

  routes.post('/entries/tags/batch-commands', async (context) => {
    const body = await readJsonBody(context);
    if (!body.success) return invalidRequest(context, 'Request body must be valid JSON');
    const request = entryTagBatchCommandSchema.safeParse(body.data);
    if (!request.success) {
      return invalidRequest(context, request.error.issues[0]?.message ?? 'Invalid Entry Tag batch command');
    }
    try {
      const response: EntryTagCommandResponse = {
        success: true,
        data: service.commandEntryTagsBatch(request.data),
      };
      return context.json(entryTagCommandResponseSchema.parse(response));
    } catch (error) {
      return handleTagServiceError(context, error);
    }
  });

  routes.get('/feeds/:feedId/default-tags', (context) => {
    const feedId = context.req.param('feedId');
    try {
      const response: FeedDefaultTagListResponse = {
        success: true,
        data: service.listFeedDefaultTags(feedId),
      };
      return context.json(feedDefaultTagListResponseSchema.parse(response));
    } catch (error) {
      return handleTagServiceError(context, error, { feedId });
    }
  });

  routes.post('/feeds/:feedId/default-tags/commands', async (context) => {
    const body = await readJsonBody(context);
    if (!body.success) return invalidRequest(context, 'Request body must be valid JSON');
    const request = feedDefaultTagCommandSchema.safeParse(body.data);
    if (!request.success) {
      return invalidRequest(context, request.error.issues[0]?.message ?? 'Invalid Feed default Tag command');
    }
    const feedId = context.req.param('feedId');
    try {
      const response: FeedDefaultTagCommandResponse = {
        success: true,
        data: service.commandFeedDefaultTags(feedId, request.data),
      };
      return context.json(feedDefaultTagCommandResponseSchema.parse(response));
    } catch (error) {
      return handleTagServiceError(context, error, { feedId });
    }
  });

  routes.post('/feeds/:feedId/default-tags/backfill/preview', async (context) => {
    const body = await readJsonBody(context);
    if (!body.success) return invalidRequest(context, 'Request body must be valid JSON');
    const request = feedDefaultTagBackfillRequestSchema.safeParse(body.data);
    if (!request.success) {
      return invalidRequest(context, request.error.issues[0]?.message ?? 'Invalid Feed default Tag backfill');
    }
    const feedId = context.req.param('feedId');
    try {
      const response: FeedDefaultTagBackfillPreviewResponse = {
        success: true,
        data: service.previewFeedDefaultTagBackfill(feedId, request.data),
      };
      return context.json(feedDefaultTagBackfillPreviewResponseSchema.parse(response));
    } catch (error) {
      return handleTagServiceError(context, error, { feedId });
    }
  });

  routes.post('/feeds/:feedId/default-tags/backfill', async (context) => {
    const body = await readJsonBody(context);
    if (!body.success) return invalidRequest(context, 'Request body must be valid JSON');
    const request = feedDefaultTagBackfillRequestSchema.safeParse(body.data);
    if (!request.success) {
      return invalidRequest(context, request.error.issues[0]?.message ?? 'Invalid Feed default Tag backfill');
    }
    const feedId = context.req.param('feedId');
    try {
      const response: FeedDefaultTagBackfillResponse = {
        success: true,
        data: service.confirmFeedDefaultTagBackfill(feedId, request.data),
      };
      return context.json(feedDefaultTagBackfillResponseSchema.parse(response));
    } catch (error) {
      return handleTagServiceError(context, error, { feedId });
    }
  });

  return routes;
}

async function readJsonBody(
  context: Context<AppBindings>,
): Promise<{ success: true; data: unknown } | { success: false }> {
  try {
    return { success: true, data: await context.req.json() };
  } catch {
    return { success: false };
  }
}

function invalidRequest(context: Context<AppBindings>, message: string): Response {
  return context.json(
    createErrorResponse({ code: 'INVALID_REQUEST', message, requestId: context.get('requestId') }),
    400,
  );
}

function handleTagServiceError(
  context: Context<AppBindings>,
  error: unknown,
  identity: { tagId?: string; feedId?: string } = {},
): Response {
  if (!(error instanceof TagServiceError)) throw error;
  const requestId = context.get('requestId');
  switch (error.code) {
    case 'TAG_NAME_CONFLICT': {
      if (error.existingTagId === undefined) throw error;
      return context.json(
        tagNameConflictErrorResponseSchema.parse({
          success: false,
          error: {
            code: error.code,
            message: error.message,
            requestId,
            existingTagId: error.existingTagId,
          },
        }),
        409,
      );
    }
    case 'TAG_VERSION_CONFLICT': {
      if (identity.tagId === undefined || error.currentVersion === undefined) throw error;
      return context.json(
        tagVersionConflictErrorResponseSchema.parse({
          success: false,
          error: {
            code: error.code,
            message: error.message,
            requestId,
            tagId: identity.tagId,
            currentVersion: error.currentVersion,
          },
        }),
        409,
      );
    }
    case 'TAG_IN_USE': {
      if (
        error.entryAssignmentCount === undefined ||
        error.feedDefaultCount === undefined ||
        error.savedSearchReferenceCount === undefined ||
        error.ruleReferenceCount === undefined
      )
        throw error;
      return context.json(
        tagInUseErrorResponseSchema.parse({
          success: false,
          error: {
            code: error.code,
            message: error.message,
            requestId,
            entryAssignmentCount: error.entryAssignmentCount,
            feedDefaultCount: error.feedDefaultCount,
            savedSearchReferenceCount: error.savedSearchReferenceCount,
            ruleReferenceCount: error.ruleReferenceCount,
          },
        }),
        409,
      );
    }
    case 'FEED_DEFAULT_TAG_CONFLICT': {
      const feedId = error.feedId ?? identity.feedId;
      if (feedId === undefined || error.tagIds === undefined) throw error;
      return context.json(
        feedDefaultTagConflictErrorResponseSchema.parse({
          success: false,
          error: {
            code: error.code,
            message: error.message,
            requestId,
            feedId,
            tagIds: error.tagIds,
          },
        }),
        409,
      );
    }
    case 'ENTRY_NOT_FOUND':
    case 'FEED_NOT_FOUND':
    case 'TAG_NOT_FOUND':
      return context.json(createErrorResponse({ code: error.code, message: error.message, requestId }), 404);
    case 'INVALID_REQUEST':
      return context.json(createErrorResponse({ code: error.code, message: error.message, requestId }), 400);
  }
}
