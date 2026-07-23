import {
  entryRevisionDetailActionResultSchema,
  entryRevisionPageActionResultSchema,
  type ApiErrorResponse,
  type EntryRevisionDetail,
  type EntryRevisionListQuery,
  type EntryRevisionPage,
} from '@agent-collab/contracts';

import { ipc } from '@/ipc/manager';

export class RevisionActionError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly requestId: string,
  ) {
    super(message);
    this.name = 'RevisionActionError';
  }
}

export async function listEntryRevisions(entryId: string, query: EntryRevisionListQuery): Promise<EntryRevisionPage> {
  const page = unwrap(
    entryRevisionPageActionResultSchema.parse(await ipc.client.revision.listEntryRevisions({ entryId, ...query })),
  );
  if (page.revisions.some((revision) => revision.entryId !== entryId)) {
    throw new Error(`Revision list response entry id does not match the request: ${entryId}`);
  }
  return page;
}

export async function getEntryRevision(entryId: string, revisionId: string): Promise<EntryRevisionDetail> {
  const detail = unwrap(
    entryRevisionDetailActionResultSchema.parse(await ipc.client.revision.getEntryRevision({ entryId, revisionId })),
  );
  if (detail.revision.entryId !== entryId) {
    throw new Error(
      `Revision detail response entry id mismatch: expected ${entryId}, received ${detail.revision.entryId}`,
    );
  }
  if (detail.revision.id !== revisionId) {
    throw new Error(
      `Revision detail response revision id mismatch: expected ${revisionId}, received ${detail.revision.id}`,
    );
  }
  return detail;
}

function unwrap<T>(result: { success: true; data: T } | { success: false; error: ApiErrorResponse['error'] }): T {
  if (result.success) return result.data;
  throw new RevisionActionError(result.error.code, result.error.message, result.error.requestId);
}
