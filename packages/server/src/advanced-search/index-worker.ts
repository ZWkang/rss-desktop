import type { Logger } from '../lib/logger';
import type { AdvancedSearchIndexBuilder } from './index-builder';
import type { AdvancedSearchRepository } from './query-repository';

export type AdvancedSearchIndexWorker = {
  start: () => void;
  stop: () => Promise<void>;
};

export function createAdvancedSearchIndexWorker(options: {
  repository: AdvancedSearchRepository;
  builder: AdvancedSearchIndexBuilder;
  logger: Logger;
  pollIntervalMs?: number;
}): AdvancedSearchIndexWorker {
  const pollIntervalMs = options.pollIntervalMs ?? 500;
  let timer: ReturnType<typeof setInterval> | null = null;
  let running: Promise<void> | null = null;

  const tick = (): void => {
    if (running !== null) return;
    let status;
    try {
      status = options.repository.getStatus();
    } catch (error) {
      options.logger.error('advanced_search_status_failed', { error });
      return;
    }
    const needsBuild = status.lexical.status === 'building' || status.semantic.status === 'building';
    if (!needsBuild) return;
    running = options.builder
      .rebuild({ retryTerminal: false })
      .then((result) => {
        options.logger.info('advanced_search_build_completed', {
          buildGeneration: result.buildGeneration,
          documentRevision: result.documentRevision,
          documentCount: result.documentCount,
          chunkCount: result.chunkCount,
          reusedEmbeddingEntryCount: result.reusedEmbeddingEntryCount,
        });
      })
      .catch((error) => {
        options.logger.error('advanced_search_build_failed', { error });
      })
      .finally(() => {
        running = null;
      });
  };

  return {
    start: () => {
      if (timer !== null) return;
      tick();
      timer = setInterval(tick, pollIntervalMs);
      timer.unref();
    },
    stop: async () => {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
      await running;
    },
  };
}
