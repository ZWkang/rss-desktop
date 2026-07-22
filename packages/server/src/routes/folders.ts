import {
  createFolderRequestSchema,
  moveFeedToFolderRequestSchema,
  moveFolderRequestSchema,
  renameFolderRequestSchema,
  type DeleteFolderResponse,
  type FolderListResponse,
  type FolderMutationResponse,
  type FolderNotEmptyErrorResponse,
  type MoveFeedToFolderResponse,
} from '@agent-collab/contracts';
import { Hono, type Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

import { type FolderService, FolderServiceError, type FolderServiceErrorCode } from '../folder/service';
import { createErrorResponse } from '../http/responses';
import type { AppBindings } from '../types';

export function createFolderRoutes(service: FolderService): Hono<AppBindings> {
  const routes = new Hono<AppBindings>();

  routes.get('/', (context) => {
    const response: FolderListResponse = {
      success: true,
      data: { folders: service.listFolders() },
    };
    return context.json(response);
  });

  routes.post('/', async (context) => {
    const body = await readJson(context);
    if (body instanceof Response) return body;
    const request = createFolderRequestSchema.safeParse(body);
    if (!request.success) {
      return invalidRequest(context, request.error.issues[0]?.message ?? 'Invalid create folder request');
    }
    try {
      const response: FolderMutationResponse = {
        success: true,
        data: { folder: service.createFolder(request.data) },
      };
      return context.json(response, 201);
    } catch (error) {
      return handleServiceError(context, error);
    }
  });

  routes.patch('/:folderId', async (context) => {
    const body = await readJson(context);
    if (body instanceof Response) return body;
    const input =
      typeof body === 'object' && body !== null ? { ...body, folderId: context.req.param('folderId') } : body;
    const rename = renameFolderRequestSchema.safeParse(input);
    const move = moveFolderRequestSchema.safeParse(input);
    if (!rename.success && !move.success) {
      return invalidRequest(context, 'Folder patch must contain exactly one of name or parentId');
    }

    try {
      let folder;
      if (rename.success) {
        folder = service.renameFolder(rename.data);
      } else if (move.success) {
        folder = service.moveFolder(move.data);
      } else {
        throw new Error('Folder patch validation reached an impossible state');
      }
      const response: FolderMutationResponse = { success: true, data: { folder } };
      return context.json(response);
    } catch (error) {
      return handleServiceError(context, error);
    }
  });

  routes.delete('/:folderId', (context) => {
    try {
      const response: DeleteFolderResponse = {
        success: true,
        data: service.deleteFolder({ folderId: context.req.param('folderId') }),
      };
      return context.json(response);
    } catch (error) {
      return handleServiceError(context, error);
    }
  });

  return routes;
}

export function createFeedFolderRoutes(service: FolderService): Hono<AppBindings> {
  const routes = new Hono<AppBindings>();

  routes.patch('/:feedId/folder', async (context) => {
    const body = await readJson(context);
    if (body instanceof Response) return body;
    const input = typeof body === 'object' && body !== null ? { ...body, feedId: context.req.param('feedId') } : body;
    const request = moveFeedToFolderRequestSchema.safeParse(input);
    if (!request.success) {
      return invalidRequest(context, request.error.issues[0]?.message ?? 'Invalid feed folder request');
    }

    try {
      const response: MoveFeedToFolderResponse = {
        success: true,
        data: { assignment: service.moveFeedToFolder(request.data) },
      };
      return context.json(response);
    } catch (error) {
      return handleServiceError(context, error);
    }
  });

  return routes;
}

async function readJson(context: Context<AppBindings>): Promise<unknown | Response> {
  try {
    return await context.req.json();
  } catch {
    return invalidRequest(context, 'Request body must be valid JSON');
  }
}

function invalidRequest(context: Context<AppBindings>, message: string): Response {
  return context.json(
    createErrorResponse({ code: 'INVALID_REQUEST', message, requestId: context.get('requestId') }),
    400,
  );
}

function handleServiceError(context: Context<AppBindings>, error: unknown): Response {
  if (!(error instanceof FolderServiceError)) throw error;
  if (
    error.code === 'FOLDER_NOT_EMPTY' &&
    error.directFeedCount !== undefined &&
    error.directChildFolderCount !== undefined
  ) {
    const response: FolderNotEmptyErrorResponse = {
      success: false,
      error: {
        code: error.code,
        message: error.message,
        requestId: context.get('requestId'),
        directFeedCount: error.directFeedCount,
        directChildFolderCount: error.directChildFolderCount,
      },
    };
    return context.json(response, 409);
  }
  return context.json(
    createErrorResponse({ code: error.code, message: error.message, requestId: context.get('requestId') }),
    statusFor(error.code),
  );
}

function statusFor(code: FolderServiceErrorCode): ContentfulStatusCode {
  switch (code) {
    case 'FEED_NOT_FOUND':
    case 'FOLDER_NOT_FOUND':
    case 'FOLDER_PARENT_NOT_FOUND':
      return 404;
    case 'FOLDER_MOVE_CYCLE':
    case 'FOLDER_NAME_CONFLICT':
    case 'FOLDER_NOT_EMPTY':
      return 409;
  }
}
