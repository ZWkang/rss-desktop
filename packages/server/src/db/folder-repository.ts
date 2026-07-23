import { randomUUID } from 'node:crypto';

import { Database } from 'bun:sqlite';

import {
  createFolderRequestSchema,
  feedFolderAssignmentSchema,
  folderListSchema,
  folderSchema,
  moveFeedToFolderRequestSchema,
  moveFolderRequestSchema,
  opmlFolderPathSchema,
  renameFolderRequestSchema,
  type CreateFolderRequest,
  type FeedFolderAssignment,
  type Folder,
  type MoveFeedToFolderRequest,
  type MoveFolderRequest,
  type RenameFolderRequest,
} from '@agent-collab/contracts';

import { bumpAdvancedSearchFactRevision } from '../advanced-search/generation-state';

type FolderRow = {
  id: string;
  parent_id: string | null;
  name: string;
  created_at_ms: number;
};

type FolderBlockerCounts = {
  directFeedCount: number;
  directChildFolderCount: number;
};

export type FolderRepositoryErrorCode =
  | 'FEED_NOT_FOUND'
  | 'FOLDER_MOVE_CYCLE'
  | 'FOLDER_NAME_CONFLICT'
  | 'FOLDER_NOT_EMPTY'
  | 'FOLDER_NOT_FOUND'
  | 'FOLDER_PARENT_NOT_FOUND';

export class FolderRepositoryError extends Error {
  readonly directFeedCount: number | undefined;
  readonly directChildFolderCount: number | undefined;

  constructor(
    readonly code: FolderRepositoryErrorCode,
    message: string,
    details?: FolderBlockerCounts,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'FolderRepositoryError';
    this.directFeedCount = details?.directFeedCount;
    this.directChildFolderCount = details?.directChildFolderCount;
  }
}

export type FolderRepository = {
  listFolders: () => Folder[];
  getOrCreateFolderPath: (path: readonly string[]) => string | null;
  getOrCreateFolderPaths: (paths: readonly (readonly string[])[]) => void;
  createFolder: (request: CreateFolderRequest, nowMs: number) => Folder;
  renameFolder: (request: RenameFolderRequest) => Folder;
  moveFolder: (request: MoveFolderRequest) => Folder;
  deleteFolder: (folderId: string) => { folderId: string };
  moveFeedToFolder: (request: MoveFeedToFolderRequest) => FeedFolderAssignment;
};

const FOLDER_SELECT = 'SELECT id, parent_id, name, created_at_ms FROM folders ORDER BY created_at_ms ASC, id ASC';

export function createFolderRepository(connection: Database): FolderRepository {
  const createFolderPathTransaction = connection.transaction((path: readonly string[]): string | null =>
    getOrCreateFolderPath(connection, path, Date.now()),
  );
  const createFolderPathsTransaction = connection.transaction((paths: readonly (readonly string[])[]): void => {
    const nowMs = Date.now();
    for (const path of paths) getOrCreateFolderPath(connection, path, nowMs);
  });
  const createFolderTransaction = connection.transaction((request: CreateFolderRequest, nowMs: number): Folder => {
    const parsed = createFolderRequestSchema.parse(request);
    const folders = loadFolders(connection);
    const foldersById = indexFolders(folders);
    if (parsed.parentId !== null && !foldersById.has(parsed.parentId)) {
      throw new FolderRepositoryError('FOLDER_PARENT_NOT_FOUND', `Parent folder not found: ${parsed.parentId}`);
    }
    assertNameAvailable(folders, parsed.parentId, parsed.name);

    const id = randomUUID();
    const parentPath = parsed.parentId === null ? [] : resolveFolderPath(foldersById, parsed.parentId);
    connection
      .query<unknown, [string, string | null, string, string, number]>(
        'INSERT INTO folders (id, parent_id, name, path_key, created_at_ms) VALUES (?, ?, ?, ?, ?)',
      )
      .run(id, parsed.parentId, parsed.name, JSON.stringify([...parentPath, parsed.name]), nowMs);
    return requireFolder(connection, id);
  });
  const renameFolderTransaction = connection.transaction((request: RenameFolderRequest): Folder => {
    const parsed = renameFolderRequestSchema.parse(request);
    return rekeySubtree(connection, parsed.folderId, { name: parsed.name });
  });
  const moveFolderTransaction = connection.transaction((request: MoveFolderRequest): Folder => {
    const parsed = moveFolderRequestSchema.parse(request);
    const current = indexFolders(loadFolders(connection)).get(parsed.folderId);
    if (current === undefined) {
      throw new FolderRepositoryError('FOLDER_NOT_FOUND', `Folder not found: ${parsed.folderId}`);
    }
    const moved = rekeySubtree(connection, parsed.folderId, { parentId: parsed.parentId });
    if (current.parentId !== moved.parentId) bumpAdvancedSearchFactRevision(connection, Date.now());
    return moved;
  });
  const deleteFolderTransaction = connection.transaction((folderId: string): { folderId: string } => {
    const folder = indexFolders(loadFolders(connection)).get(folderId);
    if (folder === undefined) {
      throw new FolderRepositoryError('FOLDER_NOT_FOUND', `Folder not found: ${folderId}`);
    }

    const directFeedCount = count(connection, 'SELECT COUNT(*) AS count FROM feeds WHERE folder_id = ?', folderId);
    const directChildFolderCount = count(
      connection,
      'SELECT COUNT(*) AS count FROM folders WHERE parent_id = ?',
      folderId,
    );
    if (directFeedCount !== 0 || directChildFolderCount !== 0) {
      throw new FolderRepositoryError('FOLDER_NOT_EMPTY', `Folder is not empty: ${folder.name}`, {
        directFeedCount,
        directChildFolderCount,
      });
    }

    const result = connection.query<unknown, [string]>('DELETE FROM folders WHERE id = ?').run(folderId);
    if (result.changes !== 1) {
      throw new Error(`Folder disappeared during deletion: ${folderId}`);
    }
    return { folderId };
  });
  const moveFeedTransaction = connection.transaction((request: MoveFeedToFolderRequest): FeedFolderAssignment => {
    const parsed = moveFeedToFolderRequestSchema.parse(request);
    const feed = connection
      .query<{ folder_id: string | null; id: string }, [string]>('SELECT id, folder_id FROM feeds WHERE id = ?')
      .get(parsed.feedId);
    if (feed === null) {
      throw new FolderRepositoryError('FEED_NOT_FOUND', `Feed not found: ${parsed.feedId}`);
    }
    if (parsed.folderId !== null && !indexFolders(loadFolders(connection)).has(parsed.folderId)) {
      throw new FolderRepositoryError('FOLDER_NOT_FOUND', `Folder not found: ${parsed.folderId}`);
    }
    if (feed.folder_id === parsed.folderId) return feedFolderAssignmentSchema.parse(parsed);

    const result = connection
      .query<unknown, [string | null, string]>('UPDATE feeds SET folder_id = ? WHERE id = ?')
      .run(parsed.folderId, parsed.feedId);
    if (result.changes !== 1) {
      throw new Error(`Feed disappeared during folder move: ${parsed.feedId}`);
    }
    bumpAdvancedSearchFactRevision(connection, Date.now());
    return feedFolderAssignmentSchema.parse(parsed);
  });

  return {
    listFolders: () => loadFolders(connection),
    getOrCreateFolderPath: (path) => createFolderPathTransaction(path),
    getOrCreateFolderPaths: (paths) => createFolderPathsTransaction(paths),
    createFolder: (request, nowMs) => createFolderTransaction(request, nowMs),
    renameFolder: (request) => renameFolderTransaction(request),
    moveFolder: (request) => moveFolderTransaction(request),
    deleteFolder: (folderId) => deleteFolderTransaction(folderId),
    moveFeedToFolder: (request) => moveFeedTransaction(request),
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

function rekeySubtree(
  connection: Database,
  folderId: string,
  change: { name: string } | { parentId: string | null },
): Folder {
  const folders = loadFolders(connection);
  const foldersById = indexFolders(folders);
  const current = foldersById.get(folderId);
  if (current === undefined) {
    throw new FolderRepositoryError('FOLDER_NOT_FOUND', `Folder not found: ${folderId}`);
  }

  const nextName = 'name' in change ? change.name : current.name;
  const nextParentId = 'parentId' in change ? change.parentId : current.parentId;
  if (nextParentId !== null && !foldersById.has(nextParentId)) {
    throw new FolderRepositoryError('FOLDER_PARENT_NOT_FOUND', `Parent folder not found: ${nextParentId}`);
  }

  const subtreeIds = collectSubtreeIds(folders, folderId);
  if (nextParentId !== null && subtreeIds.includes(nextParentId)) {
    throw new FolderRepositoryError('FOLDER_MOVE_CYCLE', 'Folder cannot be moved into itself or its descendants');
  }
  assertNameAvailable(folders, nextParentId, nextName, folderId);

  if (nextName === current.name && nextParentId === current.parentId) {
    return current;
  }

  const temporaryKeyPrefix = `__agent_collab_folder_rekey__${randomUUID()}`;
  for (const id of subtreeIds) {
    connection
      .query<unknown, [string, string]>('UPDATE folders SET path_key = ? WHERE id = ?')
      .run(JSON.stringify([temporaryKeyPrefix, id]), id);
  }
  connection
    .query<unknown, [string, string | null, string]>('UPDATE folders SET name = ?, parent_id = ? WHERE id = ?')
    .run(nextName, nextParentId, folderId);

  const nextFoldersById = new Map(foldersById);
  nextFoldersById.set(folderId, { ...current, name: nextName, parentId: nextParentId });
  for (const id of subtreeIds) {
    connection
      .query<unknown, [string, string]>('UPDATE folders SET path_key = ? WHERE id = ?')
      .run(JSON.stringify(resolveFolderPath(nextFoldersById, id)), id);
  }

  return requireFolder(connection, folderId);
}

function loadFolders(connection: Database): Folder[] {
  const folders = folderListSchema.parse(connection.query<FolderRow, []>(FOLDER_SELECT).all().map(mapFolderRow));
  assertNoSiblingNameConflicts(folders);
  return folders;
}

function requireFolder(connection: Database, folderId: string): Folder {
  const row = connection
    .query<FolderRow, [string]>('SELECT id, parent_id, name, created_at_ms FROM folders WHERE id = ?')
    .get(folderId);
  if (row === null) {
    throw new Error(`Folder missing after confirmed mutation: ${folderId}`);
  }
  return mapFolderRow(row);
}

function indexFolders(folders: readonly Folder[]): Map<string, Folder> {
  return new Map(folders.map((folder) => [folder.id, folder]));
}

function resolveFolderPath(foldersById: ReadonlyMap<string, Folder>, folderId: string): string[] {
  const path: string[] = [];
  const visited = new Set<string>();
  let currentId: string | null = folderId;
  while (currentId !== null) {
    if (visited.has(currentId)) {
      throw new Error('Cannot resolve folder path because the folder hierarchy contains a cycle');
    }
    visited.add(currentId);
    const folder = foldersById.get(currentId);
    if (folder === undefined) {
      throw new Error(`Cannot resolve folder path because a folder references a missing parent: ${currentId}`);
    }
    path.unshift(folder.name);
    currentId = folder.parentId;
  }
  return path;
}

function collectSubtreeIds(folders: readonly Folder[], rootId: string): string[] {
  const childrenByParent = new Map<string, string[]>();
  for (const folder of folders) {
    if (folder.parentId === null) continue;
    const children = childrenByParent.get(folder.parentId) ?? [];
    children.push(folder.id);
    childrenByParent.set(folder.parentId, children);
  }

  const result: string[] = [];
  const pending = [rootId];
  while (pending.length > 0) {
    const id = pending.shift();
    if (id === undefined) break;
    result.push(id);
    pending.push(...(childrenByParent.get(id) ?? []));
  }
  return result;
}

function assertNameAvailable(
  folders: readonly Folder[],
  parentId: string | null,
  name: string,
  excludedFolderId?: string,
): void {
  if (
    folders.some((folder) => folder.id !== excludedFolderId && folder.parentId === parentId && folder.name === name)
  ) {
    throw new FolderRepositoryError('FOLDER_NAME_CONFLICT', 'Folder name already exists under the target parent');
  }
}

function assertNoSiblingNameConflicts(folders: readonly Folder[]): void {
  const namesByParent = new Map<string | null, Set<string>>();
  for (const folder of folders) {
    const names = namesByParent.get(folder.parentId) ?? new Set<string>();
    if (names.has(folder.name)) {
      throw new FolderRepositoryError(
        'FOLDER_NAME_CONFLICT',
        'Folder hierarchy contains duplicate names under the same parent',
      );
    }
    names.add(folder.name);
    namesByParent.set(folder.parentId, names);
  }
}

function count(connection: Database, sql: string, id: string): number {
  const row = connection.query<{ count: number }, [string]>(sql).get(id);
  if (row === null) throw new Error('Folder blocker count query returned no row');
  return row.count;
}

function mapFolderRow(row: FolderRow): Folder {
  return folderSchema.parse({
    id: row.id,
    parentId: row.parent_id,
    name: row.name,
    createdAtMs: row.created_at_ms,
  });
}
