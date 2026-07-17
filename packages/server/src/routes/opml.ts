import {
  OPML_MAX_DOCUMENT_BYTES,
  isOpmlDocumentWithinByteLimit,
  opmlDocumentRequestSchema,
  type OpmlExportResponse,
  type OpmlImportResponse,
  type OpmlPreviewResponse,
} from '@agent-collab/contracts';
import { Hono, type Context } from 'hono';

import { createErrorResponse } from '../http/responses';
import { OpmlDocumentError, type OpmlDocumentErrorCode } from '../opml/document';
import { OpmlServiceError, type OpmlService } from '../opml/service';
import type { AppBindings } from '../types';

export function createOpmlRoutes(service: OpmlService): Hono<AppBindings> {
  const routes = new Hono<AppBindings>();

  routes.post('/preview', async (context) => {
    const document = await readDocument(context);
    if (document instanceof Response) {
      return document;
    }
    try {
      const response: OpmlPreviewResponse = { success: true, data: service.preview(document) };
      return context.json(response);
    } catch (error) {
      return handleOpmlError(context, error);
    }
  });

  routes.post('/import', async (context) => {
    const document = await readDocument(context);
    if (document instanceof Response) {
      return document;
    }
    try {
      const response: OpmlImportResponse = { success: true, data: await service.import(document) };
      return context.json(response);
    } catch (error) {
      return handleOpmlError(context, error);
    }
  });

  routes.get('/export', (context) => {
    try {
      const response: OpmlExportResponse = { success: true, data: service.export() };
      return context.json(response);
    } catch (error) {
      return handleOpmlError(context, error);
    }
  });

  return routes;
}

async function readDocument(context: Context<AppBindings>): Promise<string | Response> {
  let body: unknown;
  try {
    body = await context.req.json();
  } catch {
    return invalidRequest(context, 'Request body must be valid JSON');
  }
  if (
    typeof body === 'object' &&
    body !== null &&
    'document' in body &&
    typeof body.document === 'string' &&
    !isOpmlDocumentWithinByteLimit(body.document)
  ) {
    return context.json(
      createErrorResponse({
        code: 'OPML_DOCUMENT_TOO_LARGE',
        message: `OPML document exceeds ${OPML_MAX_DOCUMENT_BYTES} bytes`,
        requestId: context.get('requestId'),
      }),
      413,
    );
  }
  const request = opmlDocumentRequestSchema.safeParse(body);
  if (!request.success) {
    return invalidRequest(context, request.error.issues[0]?.message ?? 'Invalid OPML request');
  }
  return request.data.document;
}

function invalidRequest(context: Context<AppBindings>, message: string): Response {
  return context.json(
    createErrorResponse({ code: 'INVALID_REQUEST', message, requestId: context.get('requestId') }),
    400,
  );
}

function handleOpmlError(context: Context<AppBindings>, error: unknown): Response {
  if (error instanceof OpmlDocumentError) {
    return context.json(
      createErrorResponse({ code: error.code, message: error.message, requestId: context.get('requestId') }),
      documentStatus(error.code),
    );
  }
  if (error instanceof OpmlServiceError) {
    return context.json(
      createErrorResponse({ code: error.code, message: error.message, requestId: context.get('requestId') }),
      422,
    );
  }
  throw error;
}

function documentStatus(code: OpmlDocumentErrorCode): 413 | 422 {
  return code === 'OPML_DOCUMENT_TOO_LARGE' ? 413 : 422;
}
