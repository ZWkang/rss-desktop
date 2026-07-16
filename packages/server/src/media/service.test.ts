import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { createMediaCache } from './cache';
import { createMediaService } from './service';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
let server: Bun.Server<undefined>;
let directory: string;
let requestCount: number;

beforeEach(() => {
  requestCount = 0;
  directory = mkdtempSync(join(tmpdir(), 'agent-collab-media-service-'));
  server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: async () => {
      requestCount += 1;
      await Bun.sleep(10);
      return new Response(PNG, { headers: { 'content-type': 'image/png' } });
    },
  });
});

afterEach(async () => {
  await server.stop(true);
  rmSync(directory, { recursive: true, force: true });
});

describe('media service', () => {
  test('coalesces concurrent misses and serves later requests from disk', async () => {
    const service = createMediaService({
      cache: createMediaCache({ directory }),
      addressPolicy: { assertAllowed: async () => {} },
    });
    const url = `http://${server.hostname}:${server.port}/image`;
    const [first, second] = await Promise.all([service.get(url), service.get(url)]);

    expect(first.body).toEqual(PNG);
    expect(second.body).toEqual(PNG);
    expect(requestCount).toBe(1);
    expect((await service.get(url)).body).toEqual(PNG);
    expect(requestCount).toBe(1);
  });
});
