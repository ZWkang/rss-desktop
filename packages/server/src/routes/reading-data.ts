import {
  readingDataDocumentRequestSchema,
  readingDataExportResponseSchema,
  readingDataPreviewResponseSchema,
  readingDataRestoreResponseSchema,
} from '@agent-collab/contracts';
import { Hono, type Context } from 'hono';

import { createErrorResponse } from '../http/responses';
import { ReadingDataServiceError, type ReadingDataService } from '../reading-data/service';
import type { AppBindings } from '../types';

export function createReadingDataRoutes(service: ReadingDataService): Hono<AppBindings> {
  const routes = new Hono<AppBindings>();

  routes.get('/export', (context) =>
    context.json(readingDataExportResponseSchema.parse({ success: true, data: service.export() })),
  );
  routes.post('/preview', async (context) => handleDocumentRequest(context, service.preview));
  routes.post('/restore', async (context) => handleDocumentRequest(context, service.restore));

  return routes;
}

async function handleDocumentRequest(
  context: Context<AppBindings>,
  operation: (document: string) => ReturnType<ReadingDataService['preview']>,
): Promise<Response> {
  let body: unknown;
  try {
    body = await context.req.json();
  } catch {
    return invalidRequest(context, 'Request body must be valid JSON');
  }
  const parsed = readingDataDocumentRequestSchema.safeParse(body);
  if (!parsed.success)
    return invalidRequest(context, parsed.error.issues[0]?.message ?? 'Invalid reading data request');
  try {
    const data = operation(parsed.data.document);
    const response = context.req.path.endsWith('/restore')
      ? readingDataRestoreResponseSchema.parse({ success: true, data })
      : readingDataPreviewResponseSchema.parse({ success: true, data });
    return context.json(response);
  } catch (error) {
    if (error instanceof ReadingDataServiceError) {
      return context.json(
        createErrorResponse({ code: error.code, message: error.message, requestId: context.get('requestId') }),
        422,
      );
    }
    throw error;
  }
}

function invalidRequest(context: Context<AppBindings>, message: string): Response {
  return context.json(
    createErrorResponse({ code: 'INVALID_REQUEST', message, requestId: context.get('requestId') }),
    400,
  );
}
