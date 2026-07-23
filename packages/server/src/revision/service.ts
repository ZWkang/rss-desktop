import {
  entryRevisionListQuerySchema,
  type EntryRevisionDetail,
  type EntryRevisionListQuery,
  type EntryRevisionPage,
} from '@agent-collab/contracts';

import { EntryRevisionCursorError, type RevisionRepository } from '../db/revision-repository';

export type RevisionServiceErrorCode = 'INVALID_REQUEST' | 'ENTRY_NOT_FOUND' | 'ENTRY_REVISION_NOT_FOUND';

export class RevisionServiceError extends Error {
  constructor(
    readonly code: RevisionServiceErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'RevisionServiceError';
  }
}

export type RevisionService = {
  listRevisions: (entryId: string, query: EntryRevisionListQuery) => EntryRevisionPage;
  getRevisionDetail: (entryId: string, revisionId: string) => EntryRevisionDetail;
};

export function createRevisionService(options: { repository: RevisionRepository }): RevisionService {
  const { repository } = options;
  return {
    listRevisions: (entryId, query) => {
      try {
        const page = repository.listRevisions(entryId, entryRevisionListQuerySchema.parse(query));
        if (page === null) throw entryNotFound(entryId);
        return page;
      } catch (error) {
        if (error instanceof EntryRevisionCursorError) {
          throw new RevisionServiceError('INVALID_REQUEST', error.message, { cause: error });
        }
        throw error;
      }
    },
    getRevisionDetail: (entryId, revisionId) => {
      if (!repository.entryExists(entryId)) throw entryNotFound(entryId);
      const detail = repository.getRevisionDetail(entryId, revisionId);
      if (detail === null) {
        throw new RevisionServiceError('ENTRY_REVISION_NOT_FOUND', `Entry revision not found: ${revisionId}`);
      }
      return detail;
    },
  };
}

function entryNotFound(entryId: string): RevisionServiceError {
  return new RevisionServiceError('ENTRY_NOT_FOUND', `Entry not found: ${entryId}`);
}
