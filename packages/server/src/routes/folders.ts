import type { FolderListResponse } from '@agent-collab/contracts';
import { Hono } from 'hono';

import type { FolderRepository } from '../db/folder-repository';
import type { AppBindings } from '../types';

export function createFolderRoutes(repository: FolderRepository): Hono<AppBindings> {
  const routes = new Hono<AppBindings>();

  routes.get('/', (context) => {
    const response: FolderListResponse = {
      success: true,
      data: { folders: repository.listFolders() },
    };
    return context.json(response);
  });

  return routes;
}
