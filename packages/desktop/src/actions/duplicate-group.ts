import {
  duplicateGroupPageActionResultSchema,
  duplicateGroupRebuildActionResultSchema,
  duplicateGroupStatusActionResultSchema,
  type ApiErrorResponse,
  type DuplicateGroupAvailableStatus,
  type DuplicateGroupListQuery,
  type DuplicateGroupPage,
  type DuplicateGroupStatus,
} from '@agent-collab/contracts';

import { ipc } from '@/ipc/manager';

export class DuplicateGroupActionError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly requestId: string,
  ) {
    super(message);
    this.name = 'DuplicateGroupActionError';
  }
}

export async function listDuplicateGroups(
  query: DuplicateGroupListQuery,
  expectedGenerationId?: string,
): Promise<DuplicateGroupPage> {
  const page = unwrap(duplicateGroupPageActionResultSchema.parse(await ipc.client.duplicateGroup.list(query)));
  if (expectedGenerationId !== undefined && page.generationId !== expectedGenerationId) {
    throw new Error(
      `Duplicate group response generation mismatch: expected ${expectedGenerationId}, received ${page.generationId}`,
    );
  }
  return page;
}

export async function getDuplicateGroupStatus(): Promise<DuplicateGroupStatus> {
  return unwrap(duplicateGroupStatusActionResultSchema.parse(await ipc.client.duplicateGroup.getStatus()));
}

export async function rebuildDuplicateGroups(): Promise<DuplicateGroupAvailableStatus> {
  return unwrap(duplicateGroupRebuildActionResultSchema.parse(await ipc.client.duplicateGroup.rebuild()));
}

function unwrap<T>(result: { success: true; data: T } | { success: false; error: ApiErrorResponse['error'] }): T {
  if (result.success) return result.data;
  throw new DuplicateGroupActionError(result.error.code, result.error.message, result.error.requestId);
}
