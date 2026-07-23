import {
  duplicateGroupListQuerySchema,
  duplicateGroupPageActionResultSchema,
  duplicateGroupRebuildActionResultSchema,
  duplicateGroupStatusActionResultSchema,
  type DuplicateGroupListQuery,
} from '@agent-collab/contracts';
import { os } from '@orpc/server';

import { ipcContext } from '../context';

export const listDuplicateGroups = os
  .input(duplicateGroupListQuerySchema)
  .handler(async ({ input }) =>
    duplicateGroupPageActionResultSchema.parse(await requestJson(duplicateGroupsPath(input))),
  );

export const getDuplicateGroupStatus = os.handler(async () =>
  duplicateGroupStatusActionResultSchema.parse(await requestJson('/api/duplicate-groups/status')),
);

export const rebuildDuplicateGroups = os.handler(async () =>
  duplicateGroupRebuildActionResultSchema.parse(
    await requestJson('/api/duplicate-groups/rebuild', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    }),
  ),
);

export function duplicateGroupsPath(query: DuplicateGroupListQuery): string {
  const parsed = duplicateGroupListQuerySchema.parse(query);
  const search = new URLSearchParams({ limit: String(parsed.limit) });
  if (parsed.cursor !== undefined) search.set('cursor', parsed.cursor);
  return `/api/duplicate-groups?${search.toString()}`;
}

async function requestJson(path: string, init?: RequestInit): Promise<unknown> {
  const response = await ipcContext.localService.request(path, init);
  return response.json();
}
