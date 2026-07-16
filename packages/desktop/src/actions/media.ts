import {
  mediaCacheActionResultSchema,
  type MediaCacheActionResult,
  type MediaCacheStatus,
} from '@agent-collab/contracts';

import { ipc } from '@/ipc/manager';

export class MediaActionError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly requestId: string,
  ) {
    super(message);
    this.name = 'MediaActionError';
  }
}

export async function getMediaCacheStatus(): Promise<MediaCacheStatus> {
  return unwrap(mediaCacheActionResultSchema.parse(await ipc.client.media.getCacheStatus()));
}

export async function clearMediaCache(): Promise<MediaCacheStatus> {
  return unwrap(mediaCacheActionResultSchema.parse(await ipc.client.media.clearCache()));
}

function unwrap(result: MediaCacheActionResult): MediaCacheStatus {
  if (result.success) return result.data;
  throw new MediaActionError(result.error.code, result.error.message, result.error.requestId);
}
