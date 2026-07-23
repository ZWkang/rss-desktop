import {
  entryQueryV1Schema,
  type AdvancedSearchResponse,
  type AdvancedSearchStatus,
  type EntryQueryV1,
} from '@agent-collab/contracts';

import {
  AdvancedSearchBuildIncompleteError,
  AdvancedSearchBuildStaleError,
  type AdvancedSearchIndexBuilder,
} from './index-builder';
import { AdvancedSearchRepositoryError, type AdvancedSearchRepository } from './query-repository';

export type AdvancedSearchService = {
  queryEntries: (query: EntryQueryV1) => Promise<AdvancedSearchResponse['data']>;
  getStatus: () => AdvancedSearchStatus;
  rebuild: () => Promise<AdvancedSearchStatus>;
};

export function createAdvancedSearchService(options: {
  repository: AdvancedSearchRepository;
  builder: AdvancedSearchIndexBuilder;
}): AdvancedSearchService {
  return {
    queryEntries: (query) => options.repository.query(entryQueryV1Schema.parse(query)),
    getStatus: () => options.repository.getStatus(),
    rebuild: async () => {
      try {
        await options.builder.rebuild();
      } catch (error) {
        if (error instanceof AdvancedSearchBuildStaleError) {
          throw new AdvancedSearchRepositoryError(
            'SEARCH_INDEX_BUILDING',
            'Advanced search facts changed during rebuild',
            { cause: error },
          );
        }
        if (error instanceof AdvancedSearchBuildIncompleteError) {
          const status = options.repository.getStatus();
          if (status.lexical.status === 'unavailable' && status.semantic.status === 'unavailable') {
            throw new AdvancedSearchRepositoryError(
              'SEARCH_HYBRID_UNAVAILABLE',
              status.hybrid.error?.message ?? 'Hybrid search resources are unavailable',
              { cause: error },
            );
          }
          if (status.lexical.status === 'unavailable') {
            throw new AdvancedSearchRepositoryError(
              'SEARCH_LEXICAL_UNAVAILABLE',
              status.lexical.error?.message ?? 'Local lexical search resources are unavailable',
              { cause: error },
            );
          }
          if (status.semantic.status === 'unavailable') {
            throw new AdvancedSearchRepositoryError(
              'SEARCH_SEMANTIC_UNAVAILABLE',
              status.semantic.error?.message ?? 'Local semantic search resources are unavailable',
              { cause: error },
            );
          }
        }
        throw new AdvancedSearchRepositoryError('SEARCH_INDEX_FAILED', 'Advanced search index rebuild failed', {
          cause: error,
        });
      }
      return options.repository.getStatus();
    },
  };
}
