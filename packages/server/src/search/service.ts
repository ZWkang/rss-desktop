import { searchEntriesQuerySchema, type SearchEntriesQuery, type SearchEntriesResponse } from '@agent-collab/contracts';

import { SearchRepositoryError, type SearchRepository } from '../db/search-repository';

export class SearchServiceError extends Error {
  constructor(
    readonly code: 'INVALID_REQUEST',
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'SearchServiceError';
  }
}

export type SearchService = {
  searchEntries: (query: SearchEntriesQuery) => SearchEntriesResponse['data'];
};

export function createSearchService(options: { repository: SearchRepository }): SearchService {
  return {
    searchEntries: (query) => {
      try {
        return options.repository.search(searchEntriesQuerySchema.parse(query));
      } catch (error) {
        if (error instanceof SearchRepositoryError && error.code === 'INVALID_SEARCH_CURSOR') {
          throw new SearchServiceError('INVALID_REQUEST', error.message, { cause: error });
        }
        throw error;
      }
    },
  };
}
