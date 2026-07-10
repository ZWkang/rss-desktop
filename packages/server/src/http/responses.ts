import type { ApiErrorResponse } from '@agent-collab/contracts';

export function createErrorResponse(params: { code: string; message: string; requestId: string }): ApiErrorResponse {
  return {
    success: false,
    error: {
      code: params.code,
      message: params.message,
      requestId: params.requestId,
    },
  };
}
