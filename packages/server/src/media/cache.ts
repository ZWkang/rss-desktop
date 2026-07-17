import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { MediaCacheStatus } from '@agent-collab/contracts';

import type { MediaResource } from './fetcher';

export const MEDIA_CACHE_MAX_BYTES = 1_073_741_824;

export type MediaCache = {
  get: (sourceUrl: string) => Promise<MediaResource | null>;
  put: (sourceUrl: string, resource: MediaResource) => Promise<void>;
  getStatus: () => Promise<MediaCacheStatus>;
  clear: () => Promise<MediaCacheStatus>;
};

export type CreateMediaCacheOptions = {
  directory: string;
  maxBytes?: number;
  now?: () => number;
};

type CacheMetadata = {
  key: string;
  sourceUrl: string;
  finalUrl: string;
  contentType: string;
  byteLength: number;
  createdAtMs: number;
  lastAccessedAtMs: number;
};

const KEY_PATTERN = /^[a-f0-9]{64}$/;

export function createMediaCache(options: CreateMediaCacheOptions): MediaCache {
  const maxBytes = options.maxBytes ?? MEDIA_CACHE_MAX_BYTES;
  const now = options.now ?? Date.now;
  if (!Number.isInteger(maxBytes) || maxBytes <= 0) {
    throw new Error('Media cache maxBytes must be a positive integer');
  }
  if (options.directory.length === 0) {
    throw new Error('Media cache directory must not be empty');
  }

  let queue = Promise.resolve();
  let initialized = false;
  const withLock = <T>(operation: () => Promise<T>): Promise<T> => {
    const result = queue.then(operation, operation);
    queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };
  const ensureInitialized = async (): Promise<void> => {
    await mkdir(options.directory, { recursive: true });
    if (initialized) return;
    await cleanupProcessLeftovers(options.directory);
    initialized = true;
  };

  return {
    get: (sourceUrl) =>
      withLock(async () => {
        await ensureInitialized();
        const key = cacheKey(sourceUrl);
        const metadata = await readMetadataIfPresent(options.directory, key);
        if (metadata === null) {
          return null;
        }
        const body = new Uint8Array(await readFile(bodyPath(options.directory, key)));
        if (body.byteLength !== metadata.byteLength) {
          throw new Error(`Media cache body length does not match metadata for ${key}`);
        }
        const updated = { ...metadata, lastAccessedAtMs: now() };
        await writeMetadataAtomically(options.directory, updated);
        return { body, contentType: metadata.contentType, finalUrl: metadata.finalUrl };
      }),
    put: (sourceUrl, resource) =>
      withLock(async () => {
        await ensureInitialized();
        if (resource.body.byteLength > maxBytes) {
          throw new Error(`Media resource exceeds cache capacity: ${resource.body.byteLength}`);
        }
        const key = cacheKey(sourceUrl);
        const entries = await listMetadata(options.directory);
        const existing = entries.find((entry) => entry.key === key);
        let byteCount = entries.reduce((sum, entry) => sum + entry.byteLength, 0) - (existing?.byteLength ?? 0);
        if (existing !== undefined) {
          await removeEntry(options.directory, existing.key);
        }

        for (const entry of entries
          .filter((candidate) => candidate.key !== key)
          .toSorted((left, right) => left.lastAccessedAtMs - right.lastAccessedAtMs)) {
          if (byteCount + resource.body.byteLength <= maxBytes) break;
          await removeEntry(options.directory, entry.key);
          byteCount -= entry.byteLength;
        }

        const timestamp = now();
        const metadata: CacheMetadata = {
          key,
          sourceUrl,
          finalUrl: resource.finalUrl,
          contentType: resource.contentType,
          byteLength: resource.body.byteLength,
          createdAtMs: timestamp,
          lastAccessedAtMs: timestamp,
        };
        await writeEntryAtomically(options.directory, metadata, resource.body);
      }),
    getStatus: () =>
      withLock(async () => {
        await ensureInitialized();
        return statusFromEntries(await listMetadata(options.directory), maxBytes);
      }),
    clear: () =>
      withLock(async () => {
        await mkdir(options.directory, { recursive: true });
        const names = await readdir(options.directory);
        for (const name of names) {
          if (isManagedCacheFile(name)) {
            await rm(join(options.directory, name), { force: true });
          }
        }
        initialized = true;
        return { byteCount: 0, entryCount: 0, maxByteCount: maxBytes };
      }),
  };
}

function cacheKey(sourceUrl: string): string {
  return createHash('sha256').update(sourceUrl).digest('hex');
}

function bodyPath(directory: string, key: string): string {
  return join(directory, `${key}.bin`);
}

function metadataPath(directory: string, key: string): string {
  return join(directory, `${key}.json`);
}

async function writeEntryAtomically(directory: string, metadata: CacheMetadata, body: Uint8Array): Promise<void> {
  const suffix = randomUUID();
  const bodyTemp = join(directory, `${metadata.key}.${suffix}.bin.tmp`);
  const metadataTemp = join(directory, `${metadata.key}.${suffix}.json.tmp`);
  let metadataCommitted = false;
  try {
    await writeFile(bodyTemp, body);
    await writeFile(metadataTemp, JSON.stringify(metadata));
    await rename(metadataTemp, metadataPath(directory, metadata.key));
    metadataCommitted = true;
    await rename(bodyTemp, bodyPath(directory, metadata.key));
  } catch (error) {
    await Promise.all([
      rm(bodyTemp, { force: true }),
      rm(metadataTemp, { force: true }),
      ...(metadataCommitted ? [rm(metadataPath(directory, metadata.key), { force: true })] : []),
    ]);
    throw error;
  }
}

async function writeMetadataAtomically(directory: string, metadata: CacheMetadata): Promise<void> {
  const temp = join(directory, `${metadata.key}.${randomUUID()}.json.tmp`);
  try {
    await writeFile(temp, JSON.stringify(metadata));
    await rename(temp, metadataPath(directory, metadata.key));
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}

async function readMetadataIfPresent(directory: string, key: string): Promise<CacheMetadata | null> {
  try {
    return parseMetadata(JSON.parse(await readFile(metadataPath(directory, key), 'utf8')));
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

async function listMetadata(directory: string): Promise<CacheMetadata[]> {
  const names = await readdir(directory);
  const metadata: CacheMetadata[] = [];
  for (const name of names) {
    const match = /^([a-f0-9]{64})\.json$/.exec(name);
    if (match === null) continue;
    const key = match[1];
    if (key === undefined) continue;
    const parsed = parseMetadata(JSON.parse(await readFile(join(directory, name), 'utf8')));
    if (parsed.key !== key) throw new Error(`Media cache metadata key does not match filename: ${name}`);
    const bodyStats = await stat(bodyPath(directory, key));
    if (!bodyStats.isFile() || bodyStats.size !== parsed.byteLength) {
      throw new Error(`Media cache body length does not match metadata for ${key}`);
    }
    metadata.push(parsed);
  }
  return metadata;
}

async function cleanupProcessLeftovers(directory: string): Promise<void> {
  const names = await readdir(directory);
  const bodyKeys = new Set<string>();
  const metadataKeys = new Set<string>();
  const leftovers: string[] = [];

  for (const name of names) {
    const bodyMatch = /^([a-f0-9]{64})\.bin$/.exec(name);
    if (bodyMatch?.[1] !== undefined) {
      bodyKeys.add(bodyMatch[1]);
      continue;
    }
    const metadataMatch = /^([a-f0-9]{64})\.json$/.exec(name);
    if (metadataMatch?.[1] !== undefined) {
      metadataKeys.add(metadataMatch[1]);
      continue;
    }
    if (/^[a-f0-9]{64}\.[^.]+\.(?:bin|json)\.tmp$/.test(name)) {
      leftovers.push(name);
    }
  }

  for (const key of bodyKeys) {
    if (!metadataKeys.has(key)) leftovers.push(`${key}.bin`);
  }
  for (const key of metadataKeys) {
    if (!bodyKeys.has(key)) leftovers.push(`${key}.json`);
  }
  for (const name of leftovers) {
    await rm(join(directory, name), { force: true });
  }
}

function parseMetadata(value: unknown): CacheMetadata {
  if (typeof value !== 'object' || value === null) throw new Error('Invalid media cache metadata');
  const candidate = value as Record<string, unknown>;
  if (
    typeof candidate.key !== 'string' ||
    !KEY_PATTERN.test(candidate.key) ||
    typeof candidate.sourceUrl !== 'string' ||
    typeof candidate.finalUrl !== 'string' ||
    typeof candidate.contentType !== 'string' ||
    !Number.isInteger(candidate.byteLength) ||
    (candidate.byteLength as number) < 0 ||
    !Number.isInteger(candidate.createdAtMs) ||
    !Number.isInteger(candidate.lastAccessedAtMs)
  ) {
    throw new Error('Invalid media cache metadata');
  }
  return candidate as CacheMetadata;
}

async function removeEntry(directory: string, key: string): Promise<void> {
  await Promise.all([rm(bodyPath(directory, key), { force: true }), rm(metadataPath(directory, key), { force: true })]);
}

function statusFromEntries(entries: CacheMetadata[], maxByteCount: number): MediaCacheStatus {
  return {
    byteCount: entries.reduce((sum, entry) => sum + entry.byteLength, 0),
    entryCount: entries.length,
    maxByteCount,
  };
}

function isManagedCacheFile(name: string): boolean {
  return /^[a-f0-9]{64}\.(?:bin|json)$/.test(name) || /^[a-f0-9]{64}\.[^.]+\.(?:bin|json)\.tmp$/.test(name);
}

function isNotFound(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}
