import { mkdtempSync, rmSync } from 'node:fs';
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
});
