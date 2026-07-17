import { randomUUID } from 'node:crypto';

import { Database } from 'bun:sqlite';

import { folderListSchema, folderSchema, opmlFolderPathSchema, type Folder } from '@agent-collab/contracts';

type FolderRow = {
  id: string;
  parent_id: string | null;
  name: string;
  created_at_ms: number;
};

export type FolderRepository = {
  listFolders: () => Folder[];
  getOrCreateFolderPath: (path: readonly string[]) => string | null;
};

const FOLDER_SELECT = 'SELECT id, parent_id, name, created_at_ms FROM folders ORDER BY created_at_ms ASC, id ASC';

export function createFolderRepository(connection: Database): FolderRepository {
  const createFolderTransaction = connection.transaction((path: readonly string[]): string | null =>
    getOrCreateFolderPath(connection, path, Date.now()),
  );

  return {
    listFolders: () => folderListSchema.parse(connection.query<FolderRow, []>(FOLDER_SELECT).all().map(mapFolderRow)),
    getOrCreateFolderPath: (path) => createFolderTransaction(path),
  };
}

/**
 * Resolve a folder path to a folder id, creating any missing ancestors. Returns
 * null for the root (empty) path. Callers own the surrounding transaction so
 * folder creation stays atomic with the feed/entry writes that reference it.
 */
export function getOrCreateFolderPath(connection: Database, path: readonly string[], nowMs: number): string | null {
  const parsedPath = opmlFolderPathSchema.parse(path);
  let parentId: string | null = null;
  for (let depth = 1; depth <= parsedPath.length; depth += 1) {
    const prefix = parsedPath.slice(0, depth);
    const pathKey = JSON.stringify(prefix);
    const existing = connection
      .query<{ id: string }, [string]>('SELECT id FROM folders WHERE path_key = ?')
      .get(pathKey);
    if (existing !== null) {
      parentId = existing.id;
      continue;
    }
    const id = randomUUID();
    connection
      .query<unknown, [string, string | null, string, string, number]>(
        'INSERT INTO folders (id, parent_id, name, path_key, created_at_ms) VALUES (?, ?, ?, ?, ?)',
      )
      .run(id, parentId, prefix[depth - 1] ?? '', pathKey, nowMs);
    parentId = id;
  }
  return parentId;
}

function mapFolderRow(row: FolderRow): Folder {
  return folderSchema.parse({
    id: row.id,
    parentId: row.parent_id,
    name: row.name,
    createdAtMs: row.created_at_ms,
  });
}
