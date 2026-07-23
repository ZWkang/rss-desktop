import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, test } from 'bun:test';

type PackageManifest = {
  name: string;
  private?: boolean;
  workspaces?: string[];
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  'simple-git-hooks'?: Record<string, string>;
};

const rootUrl = new URL('../', import.meta.url);
const packageDirectories = ['contracts', 'desktop', 'server', 'cli'] as const;

async function readManifest(relativePath: string): Promise<PackageManifest> {
  const content = await readFile(new URL(relativePath, rootUrl), 'utf8');
  return JSON.parse(content) as PackageManifest;
}

async function readText(relativePath: string): Promise<string> {
  return readFile(new URL(relativePath, rootUrl), 'utf8');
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

  test('runs public repository hygiene checks from both Git commit hooks', async () => {
    const rootManifest = await readManifest('package.json');

    expect(rootManifest['simple-git-hooks']).toEqual({
      'pre-commit': 'bun run check:residue && bunx lint-staged --config lint-staged.config.mjs',
      'commit-msg': 'bun scripts/check-residue.ts --commit-message-file "$1" && bunx commitlint --edit "$1"',
    });
  });

  test('excludes immutable advanced-search resources from every staged formatter task', async () => {
    const configModule = (await import(new URL('../lint-staged.config.mjs', import.meta.url).href)) as {
      default: Record<string, (filenames: string[]) => string | string[]>;
      excludeImmutableAdvancedSearchResources: (filenames: string[]) => string[];
    };
    const vendoredRelative = 'packages/server/resources/advanced-search/runtime/transformers.web.mjs';
    const vendoredAbsolute = resolve(fileURLToPath(rootUrl), vendoredRelative);
    const sourceRelative = 'packages/server/src/advanced-search/query-repository.ts';
    const sourceAbsolute = resolve(fileURLToPath(rootUrl), sourceRelative);

    expect(
      configModule.excludeImmutableAdvancedSearchResources([
        vendoredRelative,
        vendoredAbsolute,
        sourceRelative,
        sourceAbsolute,
      ]),
    ).toEqual([sourceRelative, sourceAbsolute]);
    for (const task of Object.values(configModule.default)) {
      expect(task([vendoredRelative, vendoredAbsolute])).toEqual([]);
      expect(String(task([vendoredRelative, sourceRelative]))).not.toContain(vendoredRelative);
      expect(String(task([vendoredRelative, sourceRelative]))).toContain(sourceRelative);
    }
  });

  test('injects the public repository hygiene spec after each Trellis task creation', async () => {
    const config = await readText('.trellis/config.yaml');

    expect(config).toContain('hooks:');
    expect(config).toContain('after_create:');
    expect(config).toContain('bun scripts/ensure-trellis-public-hygiene-context.ts');
  });

  test('keeps the public repository hygiene gate explicit throughout the Trellis workflow', async () => {
    const workflow = await readText('.trellis/workflow.md');
    const specPath = '.trellis/spec/shared/public-repository-hygiene.md';

    expect(workflow).toContain(`Sub-agent mode: ensure both manifests contain \`${specPath}\` before start.`);
    expect(workflow).toContain(`Both manifests must contain \`${specPath}\``);
    expect(workflow).toContain('The check agent must run `bun run check:residue`');
    expect(workflow).toContain('提交前运行 `bun run check:residue`');
    expect(workflow).toContain('提交后立即重新运行 `bun run check:residue`');
    expect(workflow).toContain('公网发布、push、历史重写、敏感信息、提交身份或本机路径');
    expect(workflow).toContain('`trellis-public-repository-hygiene`');
    expect(workflow).toContain('不得自动 push、force push 或 mirror push');
  });

  test('provides one project-local skill for public repository publication and history safety', async () => {
    const skill = await readText('.agents/skills/trellis-public-repository-hygiene/SKILL.md');

    expect(skill).toContain('name: trellis-public-repository-hygiene');
    expect(skill).toContain('.trellis/spec/shared/public-repository-hygiene.md');
    expect(skill).toContain('bun run check:residue');
    expect(skill).toContain('push');
    expect(skill).toContain('敏感信息');
    expect(skill).toContain('Git 历史');
    expect(skill).toContain('force push');
    expect(skill).toContain('mirror push');
    expect(skill).toContain('明确授权');
  });

  test('requires every Trellis check agent entry point to run the blocking residue gate', async () => {
    const checkAgentPaths = [
      '.claude/agents/trellis-check.md',
      '.codebuddy/agents/trellis-check.md',
      '.codex/agents/trellis-check.toml',
      '.trellis/agents/check.md',
    ];

    for (const checkAgentPath of checkAgentPaths) {
      const checkAgent = await readText(checkAgentPath);
      expect(checkAgent).toContain('bun run check:residue');
      expect(checkAgent).toMatch(/blocking|阻断/iu);
    }
  });
});
