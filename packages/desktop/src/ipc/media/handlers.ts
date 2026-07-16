import { mediaCacheActionResultSchema } from '@agent-collab/contracts';
import { os } from '@orpc/server';

import { ipcContext } from '../context';

export const getCacheStatus = os.handler(async () =>
  mediaCacheActionResultSchema.parse(await requestJson('/api/media/cache')),
);

export const clearCache = os.handler(async () =>
  mediaCacheActionResultSchema.parse(await requestJson('/api/media/cache', { method: 'DELETE' })),
);

async function requestJson(path: string, init?: RequestInit): Promise<unknown> {
  const response = await ipcContext.localService.request(path, init);
  return response.json();
}
