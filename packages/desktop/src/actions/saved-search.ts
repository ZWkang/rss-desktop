import {
  canonicalizeEntryQueryV1,
  createSavedSearchRequestSchema,
  deleteSavedSearchResponseSchema,
  savedSearchActionResultSchema,
  savedSearchExecutionQuerySchema,
  savedSearchExecutionResponseSchema,
  savedSearchListResponseSchema,
  savedSearchResponseSchema,
  stableEntryQueryJson,
  updateSavedSearchRequestSchema,
  type ApiErrorResponse,
  type CreateSavedSearchRequest,
  type SavedSearch,
  type SavedSearchExecutionQuery,
  type SavedSearchExecutionResponse,
  type UpdateSavedSearchRequest,
} from '@agent-collab/contracts';

import { sha256Hex } from '@/actions/reading';
import { ipc } from '@/ipc/manager';

export class SavedSearchActionError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly requestId: string,
  ) {
    super(message);
    this.name = 'SavedSearchActionError';
  }
}

export async function listSavedSearches(): Promise<SavedSearch[]> {
  const result = await call(() => ipc.client.savedSearch.listSavedSearches());
  return savedSearchListResponseSchema.parse(result).data.savedSearches;
}

export async function getSavedSearch(savedSearchId: string): Promise<SavedSearch> {
  const result = await call(() => ipc.client.savedSearch.getSavedSearch({ savedSearchId }));
  const savedSearch = savedSearchResponseSchema.parse(result).data.savedSearch;
  assertSavedSearchId(savedSearch.id, savedSearchId);
  return savedSearch;
}

export async function createSavedSearch(request: CreateSavedSearchRequest): Promise<SavedSearch> {
  const parsed = createSavedSearchRequestSchema.parse(request);
  const result = await call(() => ipc.client.savedSearch.createSavedSearch(parsed));
  const savedSearch = savedSearchResponseSchema.parse(result).data.savedSearch;
  if (savedSearch.version !== 1 || stableEntryQueryJson(savedSearch.query) !== stableEntryQueryJson(parsed.query)) {
    throw new Error('Saved Search create response identity does not match the request');
  }
  return savedSearch;
}

export async function updateSavedSearch(
  savedSearchId: string,
  request: UpdateSavedSearchRequest,
): Promise<SavedSearch> {
  const parsed = updateSavedSearchRequestSchema.parse(request);
  const result = await call(() => ipc.client.savedSearch.updateSavedSearch({ savedSearchId, ...parsed }));
  const savedSearch = savedSearchResponseSchema.parse(result).data.savedSearch;
  assertSavedSearchId(savedSearch.id, savedSearchId);
  if (savedSearch.version !== parsed.expectedVersion && savedSearch.version !== parsed.expectedVersion + 1) {
    throw new Error('Saved Search update response version does not match the request');
  }
  if (stableEntryQueryJson(savedSearch.query) !== stableEntryQueryJson(parsed.query)) {
    throw new Error('Saved Search update response query does not match the request');
  }
  return savedSearch;
}

export async function deleteSavedSearch(savedSearchId: string, expectedVersion: number): Promise<void> {
  const result = await call(() => ipc.client.savedSearch.deleteSavedSearch({ savedSearchId, expectedVersion }));
  const deleted = deleteSavedSearchResponseSchema.parse(result).data;
  if (deleted.savedSearchId !== savedSearchId || deleted.expectedVersion !== expectedVersion) {
    throw new Error('Saved Search delete response identity does not match the request');
  }
}

export async function executeSavedSearch(
  savedSearch: SavedSearch,
  query: SavedSearchExecutionQuery,
): Promise<SavedSearchExecutionResponse['data']> {
  const parsed = savedSearchExecutionQuerySchema.parse(query);
  const result = await call(() =>
    ipc.client.savedSearch.executeSavedSearch({ savedSearchId: savedSearch.id, ...parsed }),
  );
  const data = savedSearchExecutionResponseSchema.parse(result).data;
  assertSavedSearchId(data.savedSearchId, savedSearch.id);
  if (data.savedSearchVersion !== savedSearch.version || data.queryVersion !== savedSearch.query.queryVersion) {
    throw new Error('Saved Search execution response version does not match the selected definition');
  }
  const canonical = canonicalizeEntryQueryV1({
    ...savedSearch.query,
    limit: parsed.limit ?? savedSearch.query.limit,
  });
  const expectedQueryHash = await sha256Hex(
    JSON.stringify({
      queryVersion: canonical.queryVersion,
      text: canonical.text,
      sort: canonical.sort,
      limit: canonical.limit,
    }),
  );
  if (data.queryHash !== expectedQueryHash) {
    throw new Error('Saved Search execution response query hash does not match the selected definition');
  }
  const expectedFilterHash = await sha256Hex(JSON.stringify(canonical.filter));
  if (data.filterHash !== expectedFilterHash) {
    throw new Error('Saved Search execution response filter hash does not match the selected definition');
  }
  if (data.hits.some((hit) => hit.indexedSource.indexGeneration !== data.indexGeneration)) {
    throw new Error('Saved Search execution response contains a mismatched index generation');
  }
  return data;
}

async function call(request: () => Promise<unknown>): Promise<unknown> {
  const result = savedSearchActionResultSchema.parse(await request());
  if (!result.success) throwActionError(result);
  return result;
}

function throwActionError(result: { success: false; error: ApiErrorResponse['error'] }): never {
  throw new SavedSearchActionError(result.error.code, result.error.message, result.error.requestId);
}

function assertSavedSearchId(actual: string, expected: string): void {
  if (actual !== expected) {
    throw new Error('Saved Search response id does not match the request');
  }
}
