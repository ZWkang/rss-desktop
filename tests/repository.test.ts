import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

import { describe, expect, test } from 'bun:test';

type PackageManifest = {
  name: string;
  private?: boolean;
  workspaces?: string[];
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

const rootUrl = new URL('../', import.meta.url);
const packageDirectories = ['contracts', 'desktop', 'server', 'cli'] as const;

async function readManifest(relativePath: string): Promise<PackageManifest> {
  const content = await readFile(new URL(relativePath, rootUrl), 'utf8');
  return JSON.parse(content) as PackageManifest;
}

describe('repository structure', () => {
  test('uses the Agent Collab Bun workspace identity', async () => {
    const rootManifest = await readManifest('package.json');

    expect(rootManifest.name).toBe('agent-collab');
    expect(rootManifest.private).toBe(true);
    expect(rootManifest.workspaces).toEqual(['packages/*']);
  });

  test('contains exactly the four planned workspace packages', async () => {
    const packageNames = await Promise.all(
      packageDirectories.map(async (directory) => {
        const manifest = await readManifest(`packages/${directory}/package.json`);
        return manifest.name;
      }),
    );

    expect(packageNames).toEqual([
      '@agent-collab/contracts',
      '@agent-collab/desktop',
      '@agent-collab/server',
      '@agent-collab/cli',
    ]);
  });

  test('defines a complete root quality gate', async () => {
    const rootManifest = await readManifest('package.json');

    expect(rootManifest.scripts).toMatchObject({
      lint: 'oxlint . --deny-warnings',
      typecheck: "bun run --filter '*' typecheck",
      test: "bun run --cwd packages/server build:sidecar && bun run --filter '*' test:run && bun test ./tests",
      'format:check': 'prettier --check --ignore-unknown .',
      'check:residue': 'bun scripts/check-residue.ts',
      check: 'bun run lint && bun run typecheck && bun run test && bun run format:check && bun run check:residue',
    });
  });

  test('keeps application package dependencies acyclic', async () => {
    const manifests = await Promise.all(
      packageDirectories.map(async (directory) => readManifest(`packages/${directory}/package.json`)),
    );
    const byName = new Map(manifests.map((manifest) => [manifest.name, manifest]));
    const applicationPackages = ['@agent-collab/desktop', '@agent-collab/server', '@agent-collab/cli'];

    expect(byName.get('@agent-collab/contracts')?.dependencies).toEqual({ zod: '^4.4.3' });

    for (const packageName of applicationPackages) {
      const dependencies = byName.get(packageName)?.dependencies ?? {};
      for (const forbiddenPackage of applicationPackages) {
        if (forbiddenPackage !== packageName) {
          expect(dependencies[forbiddenPackage]).toBeUndefined();
        }
      }
    }
  });

  test('uses one Bun lockfile and no package-local package manager', async () => {
    expect(existsSync(new URL('bun.lock', rootUrl))).toBe(true);

    for (const lockfile of ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock']) {
      expect(existsSync(new URL(lockfile, rootUrl))).toBe(false);
    }

    for (const directory of packageDirectories) {
      const manifest = await readManifest(`packages/${directory}/package.json`);
      expect('packageManager' in manifest).toBe(false);
    }
  });
});
