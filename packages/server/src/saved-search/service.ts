import { randomUUID } from 'node:crypto';

import {
  createSavedSearchRequestSchema,
  deleteSavedSearchRequestSchema,
  savedSearchExecutionQuerySchema,
  updateSavedSearchRequestSchema,
  type CreateSavedSearchRequest,
  type DeleteSavedSearchRequest,
  type SavedSearch,
  type SavedSearchExecutionQuery,
  type SavedSearchExecutionResponse,
  type UpdateSavedSearchRequest,
} from '@agent-collab/contracts';

import { SavedSearchRuleRepositoryError, type SavedSearchRuleRepository } from '../db/saved-search-rule-repository';
import type { AdvancedSearchService } from '../advanced-search/service';

export type SavedSearchService = {
  list: () => { savedSearches: SavedSearch[] };
  get: (savedSearchId: string) => { savedSearch: SavedSearch };
  create: (request: CreateSavedSearchRequest) => { savedSearch: SavedSearch };
  update: (savedSearchId: string, request: UpdateSavedSearchRequest) => { savedSearch: SavedSearch };
  delete: (
    savedSearchId: string,
    request: DeleteSavedSearchRequest,
  ) => {
    savedSearchId: string;
    expectedVersion: number;
  };
  execute: (savedSearchId: string, query: SavedSearchExecutionQuery) => Promise<SavedSearchExecutionResponse['data']>;
};

export function createSavedSearchService(options: {
  repository: SavedSearchRuleRepository;
  advancedSearchService: AdvancedSearchService;
  createId?: () => string;
  now?: () => number;
}): SavedSearchService {
  const createId = options.createId ?? randomUUID;
  const now = options.now ?? Date.now;
  return {
    list: () => ({ savedSearches: options.repository.listSavedSearches() }),
    get: (savedSearchId) => ({ savedSearch: requireSavedSearch(options.repository, savedSearchId) }),
    create: (request) => {
      const parsed = createSavedSearchRequestSchema.parse(request);
      return {
        savedSearch: options.repository.createSavedSearch({
          id: createId(),
          name: parsed.name,
          query: parsed.query,
          nowMs: now(),
        }),
      };
    },
    update: (savedSearchId, request) => {
      const parsed = updateSavedSearchRequestSchema.parse(request);
      return {
        savedSearch: options.repository.updateSavedSearch({
          savedSearchId,
          expectedVersion: parsed.expectedVersion,
          name: parsed.name,
          query: parsed.query,
          nowMs: now(),
        }),
      };
    },
    delete: (savedSearchId, request) => {
      const parsed = deleteSavedSearchRequestSchema.parse(request);
      options.repository.deleteSavedSearch(savedSearchId, parsed.expectedVersion);
      return { savedSearchId, expectedVersion: parsed.expectedVersion };
    },
    execute: async (savedSearchId, query) => {
      const parsed = savedSearchExecutionQuerySchema.parse(query);
      const savedSearch = requireSavedSearch(options.repository, savedSearchId);
      const result = await options.advancedSearchService.queryEntries({
        ...savedSearch.query,
        limit: parsed.limit ?? savedSearch.query.limit,
        ...(parsed.cursor === undefined ? {} : { cursor: parsed.cursor }),
      });
      return {
        savedSearchId: savedSearch.id,
        savedSearchVersion: savedSearch.version,
        queryVersion: savedSearch.query.queryVersion,
        queryHash: result.queryHash,
        filterHash: result.filterHash,
        indexGeneration: result.indexGeneration,
        hits: result.hits,
        nextCursor: result.nextCursor,
      };
    },
  };
}

function requireSavedSearch(repository: SavedSearchRuleRepository, savedSearchId: string): SavedSearch {
  const savedSearch = repository.getSavedSearch(savedSearchId);
  if (savedSearch === null) {
    throw new SavedSearchRuleRepositoryError('SAVED_SEARCH_NOT_FOUND', `Saved Search not found: ${savedSearchId}`, {
      savedSearchId,
    });
  }
  return savedSearch;
}
