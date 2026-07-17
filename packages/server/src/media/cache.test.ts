import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, test } from 'bun:test';

import { createMediaCache, MEDIA_CACHE_MAX_BYTES } from './cache';

describe('media cache', () => {
  test('persists hits and evicts the least recently used files before crossing the limit', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-media-cache-'));
    let now = 1;
    try {
      const cache = createMediaCache({ directory, maxBytes: 8, now: () => now });
      await cache.put('https://example.com/one.png', {
        body: new Uint8Array([1, 1, 1, 1]),
        contentType: 'image/png',
        finalUrl: 'https://example.com/one.png',
      });
      now = 2;
      await cache.put('https://example.com/two.png', {
        body: new Uint8Array([2, 2, 2, 2]),
        contentType: 'image/png',
        finalUrl: 'https://example.com/two.png',
      });
      now = 3;
      expect(await cache.get('https://example.com/one.png')).toMatchObject({ contentType: 'image/png' });
      now = 4;
      await cache.put('https://example.com/three.png', {
        body: new Uint8Array([3, 3, 3, 3]),
        contentType: 'image/png',
        finalUrl: 'https://example.com/three.png',
      });

      expect(await cache.get('https://example.com/two.png')).toBeNull();
      expect(await cache.get('https://example.com/one.png')).not.toBeNull();
      expect(await cache.getStatus()).toEqual({ byteCount: 8, entryCount: 2, maxByteCount: 8 });

      const reopened = createMediaCache({ directory, maxBytes: 8, now: () => 5 });
      expect(await reopened.get('https://example.com/three.png')).not.toBeNull();
      expect(await reopened.clear()).toEqual({ byteCount: 0, entryCount: 0, maxByteCount: 8 });
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('uses the approved one GiB production limit', () => {
    expect(MEDIA_CACHE_MAX_BYTES).toBe(1_073_741_824);
  });

  test('removes process leftovers before they can bypass cache accounting', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-media-cache-'));
    const orphanBodyKey = 'a'.repeat(64);
    const orphanMetadataKey = 'b'.repeat(64);
    const tempKey = 'c'.repeat(64);
    try {
      writeFileSync(join(directory, `${orphanBodyKey}.bin`), new Uint8Array(16));
      writeFileSync(
        join(directory, `${orphanMetadataKey}.json`),
        JSON.stringify({
          key: orphanMetadataKey,
          sourceUrl: 'https://example.com/orphan.png',
          finalUrl: 'https://example.com/orphan.png',
          contentType: 'image/png',
          byteLength: 4,
          createdAtMs: 1,
          lastAccessedAtMs: 1,
        }),
      );
      writeFileSync(join(directory, `${tempKey}.body.bin.tmp`), new Uint8Array(4));
      writeFileSync(join(directory, `${tempKey}.metadata.json.tmp`), '{}');
      writeFileSync(join(directory, 'unmanaged.txt'), 'keep');

      const cache = createMediaCache({ directory, maxBytes: 8 });

      expect(await cache.getStatus()).toEqual({ byteCount: 0, entryCount: 0, maxByteCount: 8 });
      expect(readdirSync(directory)).toEqual(['unmanaged.txt']);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('rejects a final body whose actual length would bypass metadata accounting', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'agent-collab-media-cache-'));
    const key = 'd'.repeat(64);
    try {
      writeFileSync(join(directory, `${key}.bin`), new Uint8Array(16));
      writeFileSync(
        join(directory, `${key}.json`),
        JSON.stringify({
          key,
          sourceUrl: 'https://example.com/mismatched.png',
          finalUrl: 'https://example.com/mismatched.png',
          contentType: 'image/png',
          byteLength: 4,
          createdAtMs: 1,
          lastAccessedAtMs: 1,
        }),
      );

      const cache = createMediaCache({ directory, maxBytes: 8 });

      await expect(cache.getStatus()).rejects.toThrow(`Media cache body length does not match metadata for ${key}`);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
