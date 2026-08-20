import { agentToolErrorEnvelopeSchema, type AgentToolErrorEnvelope } from '@agent-collab/contracts';

import { BusinessApiError } from './business-api-client';

export function invalidInput(requestId: string): AgentToolErrorEnvelope {
  return agentToolErrorEnvelopeSchema.parse({
    success: false,
    error: { version: 1, code: 'INVALID_REQUEST', message: 'The tool input is invalid', requestId },
  });
}

export function toolFailure(error: unknown, requestId: string): AgentToolErrorEnvelope {
  if (error instanceof BusinessApiError) {
    const correlatedError = error.requestId === requestId ? error : invalidBusinessResponse(requestId);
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

export function invalidBusinessResponse(requestId: string): BusinessApiError {
  return new BusinessApiError(
    'BUSINESS_API_INVALID_RESPONSE',
    requestId,
    'The local business service returned an invalid response',
  );
}
