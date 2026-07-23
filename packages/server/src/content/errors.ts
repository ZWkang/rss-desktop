import type { ContentErrorCode } from '@agent-collab/contracts';

export class ContentOperationError extends Error {
  constructor(
    readonly code: ContentErrorCode,
    message: string,
    readonly upstreamHttpStatus: number | null = null,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'ContentOperationError';
  }
}
