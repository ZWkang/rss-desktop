import type { MediaCacheStatus } from '@agent-collab/contracts';

import type { MediaCache } from './cache';
import { fetchMediaResource, type FetchMediaResourceOptions, type MediaResource } from './fetcher';

export type MediaService = {
  get: (sourceUrl: string) => Promise<MediaResource>;
  getCacheStatus: () => Promise<MediaCacheStatus>;
  clearCache: () => Promise<MediaCacheStatus>;
};

export type CreateMediaServiceOptions = FetchMediaResourceOptions & {
  cache: MediaCache;
};

export function createMediaService(options: CreateMediaServiceOptions): MediaService {
  const inflight = new Map<string, Promise<MediaResource>>();

  return {
    get: async (sourceUrl) => {
      const cached = await options.cache.get(sourceUrl);
      if (cached !== null) return cached;

      const pending = inflight.get(sourceUrl);
      if (pending !== undefined) return pending;

      const request = fetchMediaResource(sourceUrl, options)
        .then(async (resource) => {
          await options.cache.put(sourceUrl, resource);
          return resource;
        })
        .finally(() => inflight.delete(sourceUrl));
      inflight.set(sourceUrl, request);
      return request;
    },
    getCacheStatus: () => options.cache.getStatus(),
    clearCache: () => options.cache.clear(),
  };
}
