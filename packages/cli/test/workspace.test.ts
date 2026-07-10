import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

import { describe, expect, test } from 'bun:test';

type CliManifest = {
  name: string;
  packageManager?: string;
  bin?: Record<string, string>;
  scripts?: Record<string, string>;
};

const packageRoot = new URL('../', import.meta.url);

describe('CLI workspace contract', () => {
  test('uses the Agent Collab package and binary identity', async () => {
    const manifest = JSON.parse(await readFile(new URL('package.json', packageRoot), 'utf8')) as CliManifest;

    expect(manifest.name).toBe('@agent-collab/cli');
    expect(manifest.packageManager).toBeUndefined();
    expect(manifest.bin).toEqual({ 'agent-collab': './bin/agent-collab.mjs' });
  });

  test('points build and validation scripts at real workspace tools', async () => {
    const manifest = JSON.parse(await readFile(new URL('package.json', packageRoot), 'utf8')) as CliManifest;

    expect(manifest.scripts).toMatchObject({
      build: 'bun run build:js && bun run build:types',
      test: 'bun test',
      typecheck: 'tsgo --noEmit -p tsconfig.json',
    });
    expect(existsSync(new URL('bin/agent-collab.mjs', packageRoot))).toBe(true);
  });
});
