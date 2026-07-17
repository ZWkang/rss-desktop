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
  type InflightRequest = {
    generation: number;
    request: Promise<MediaResource>;
  };

  const inflight = new Map<string, InflightRequest>();
  let generation = 0;

  return {
    get: async (sourceUrl) => {
      const requestGeneration = generation;
      const cached = await options.cache.get(sourceUrl);
      if (cached !== null) return cached;

      const pending = inflight.get(sourceUrl);
      if (pending?.generation === requestGeneration) return pending.request;

      let request: Promise<MediaResource>;
      request = fetchMediaResource(sourceUrl, options)
        .then(async (resource) => {
          if (generation === requestGeneration) {
            await options.cache.put(sourceUrl, resource);
          }
          return resource;
        })
        .finally(() => {
          if (inflight.get(sourceUrl)?.request === request) {
            inflight.delete(sourceUrl);
          }
        });
      inflight.set(sourceUrl, { generation: requestGeneration, request });
      return request;
    },
    getCacheStatus: () => options.cache.getStatus(),
    clearCache: () => {
      generation += 1;
      return options.cache.clear();
    },
  };
}
