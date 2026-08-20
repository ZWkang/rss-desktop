import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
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
const packageDirectories = ['contracts', 'desktop', 'server', 'cli', 'mcp'] as const;

function findWorkspaceDependencyCycle(manifests: readonly PackageManifest[]): string[] | undefined {
  const packageNames = new Set(manifests.map((manifest) => manifest.name));
  const dependencies = new Map(
    manifests.map((manifest) => [
      manifest.name,
      Object.keys(manifest.dependencies ?? {}).filter((dependency) => packageNames.has(dependency)),
    ]),
  );
  const completed = new Set<string>();
  const active = new Set<string>();
  const path: string[] = [];

  const visit = (packageName: string): string[] | undefined => {
    if (completed.has(packageName)) return undefined;
    if (active.has(packageName)) {
      const cycleStart = path.indexOf(packageName);
      return [...path.slice(cycleStart), packageName];
    }

    active.add(packageName);
    path.push(packageName);
    for (const dependency of dependencies.get(packageName) ?? []) {
      const cycle = visit(dependency);
      if (cycle !== undefined) return cycle;
    }
    path.pop();
    active.delete(packageName);
    completed.add(packageName);
    return undefined;
  };

  for (const packageName of packageNames) {
    const cycle = visit(packageName);
    if (cycle !== undefined) return cycle;
  }
  return undefined;
}

async function readManifest(relativePath: string): Promise<PackageManifest> {
  const content = await readFile(new URL(relativePath, rootUrl), 'utf8');
  return JSON.parse(content) as PackageManifest;
}

async function readText(relativePath: string): Promise<string> {
  return readFile(new URL(relativePath, rootUrl), 'utf8');
}

async function readProductionSourceTree(relativeDirectory: string): Promise<string> {
  const directoryUrl = new URL(`${relativeDirectory}/`, rootUrl);
  const entries = await readdir(directoryUrl, { recursive: true });
  const sourceFiles = entries.filter((entry) => entry.endsWith('.ts') && !entry.endsWith('.test.ts'));
  return (await Promise.all(sourceFiles.map((entry) => readFile(new URL(entry, directoryUrl), 'utf8')))).join('\n');
}

describe('repository structure', () => {
  test('uses the Agent Collab Bun workspace identity', async () => {
    const rootManifest = await readManifest('package.json');

    expect(rootManifest.name).toBe('agent-collab');
    expect(rootManifest.private).toBe(true);
    expect(rootManifest.workspaces).toEqual(['packages/*']);
  });

  test('contains exactly the five implemented workspace packages', async () => {
    const actualDirectories = (await readdir(new URL('packages/', rootUrl), { withFileTypes: true }))
      .filter((entry) => entry.isDirectory() && existsSync(new URL(`packages/${entry.name}/package.json`, rootUrl)))
      .map((entry) => entry.name)
      .toSorted();
    expect(actualDirectories).toEqual([...packageDirectories].toSorted());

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
      '@agent-collab/mcp',
    ]);
  });

  test('defines a complete root quality gate', async () => {
    const rootManifest = await readManifest('package.json');

    expect(rootManifest.scripts).toMatchObject({
      lint: 'oxlint . --deny-warnings',
      typecheck: "bun run --filter '*' typecheck",
      test: "bun run --cwd packages/server build:sidecar && bun run --filter '*' test:run && bun test ./tests",
      'format:check': 'prettier --check --ignore-unknown .',
      'check:public-hygiene': 'bun scripts/check-public-hygiene.ts',
      check:
        'bun run lint && bun run typecheck && bun run test && bun run format:check && bun run check:public-hygiene',
    });
  });

  test('builds the production workspace graph and keeps it acyclic', async () => {
    const manifests = await Promise.all(
      packageDirectories.map(async (directory) => readManifest(`packages/${directory}/package.json`)),
    );
    const byName = new Map(manifests.map((manifest) => [manifest.name, manifest]));

    expect(byName.get('@agent-collab/contracts')?.dependencies).toEqual({ zod: '^4.4.3' });
    expect(byName.get('@agent-collab/mcp')?.dependencies?.['@agent-collab/cli']).toBe('workspace:*');
    expect(byName.get('@agent-collab/cli')?.dependencies?.['@agent-collab/mcp']).toBeUndefined();
    expect(findWorkspaceDependencyCycle(manifests)).toBeUndefined();
  });

  test('keeps CLI command ownership singular and MCP as an in-process protocol adapter', async () => {
    const cliProduction = await readProductionSourceTree('packages/cli/src');
    const cliCommandCore = await readProductionSourceTree('packages/cli/src/command-core');
    const mcpProduction = await readProductionSourceTree('packages/mcp/src');
    const mcpIndex = await readText('packages/mcp/src/index.ts');
    const cliPublicRuntime = [
      await readText('packages/cli/src/cli.ts'),
      await readText('packages/cli/src/mcp-command-executor.ts'),
      await readText('packages/cli/README.md'),
    ].join('\n');

    expect(existsSync(new URL('packages/mcp/src/business-api-client.ts', rootUrl))).toBe(false);
    expect(existsSync(new URL('packages/mcp/src/reading-executor.ts', rootUrl))).toBe(false);
    expect(mcpIndex).not.toMatch(/business-api-client|reading-executor/u);
    expect(mcpProduction).not.toMatch(/createReadingToolExecutor|type ReadingToolExecutor|class BusinessApiError/u);
    expect(mcpProduction).not.toMatch(/\.(?:listUnread|markRead|markUnread)\(/u);
    expect(mcpProduction).not.toMatch(/(?:child_process|Bun\.spawn|\bspawn\(|\bexec\()/u);
    expect(mcpProduction).toContain("from '@agent-collab/cli/command-core'");

    expect(cliProduction).not.toContain("from '@agent-collab/mcp'");
    expect(cliCommandCore).not.toMatch(/@modelcontextprotocol|process\.(?:argv|env|exit)|stdout|stderr/u);
    expect(cliPublicRuntime).not.toMatch(/LOCAL_API_TOKEN|MCP_BUSINESS_API_BASE_URL|--token|token-file/iu);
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
      'pre-commit': 'bun run check:public-hygiene && bunx lint-staged --config lint-staged.config.mjs',
      'commit-msg': 'bun scripts/check-public-hygiene.ts --commit-message-file "$1" && bunx commitlint --edit "$1"',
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
    expect(workflow).toContain('The check agent must run `bun run check:public-hygiene`');
    expect(workflow).toContain('提交前运行 `bun run check:public-hygiene`');
    expect(workflow).toContain('提交后立即重新运行 `bun run check:public-hygiene`');
    expect(workflow).toContain('公网发布、push、历史重写、敏感信息、提交身份或本机路径');
    expect(workflow).toContain('`trellis-public-repository-hygiene`');
    expect(workflow).toContain('不得自动 push、force push 或 mirror push');
  });

  test('provides one project-local skill for public repository publication and history safety', async () => {
    const skill = await readText('.agents/skills/trellis-public-repository-hygiene/SKILL.md');

    expect(skill).toContain('name: trellis-public-repository-hygiene');
    expect(skill).toContain('.trellis/spec/shared/public-repository-hygiene.md');
    expect(skill).toContain('bun run check:public-hygiene');
    expect(skill).toContain('push');
    expect(skill).toContain('敏感信息');
    expect(skill).toContain('Git 历史');
    expect(skill).toContain('force push');
    expect(skill).toContain('mirror push');
    expect(skill).toContain('明确授权');
  });

  test('requires every Trellis check agent entry point to run the blocking public hygiene gate', async () => {
    const checkAgentPaths = [
      '.claude/agents/trellis-check.md',
      '.codebuddy/agents/trellis-check.md',
      '.codex/agents/trellis-check.toml',
      '.trellis/agents/check.md',
    ];

    for (const checkAgentPath of checkAgentPaths) {
      const checkAgent = await readText(checkAgentPath);
      expect(checkAgent).toContain('bun run check:public-hygiene');
      expect(checkAgent).toMatch(/blocking|阻断/iu);
    }
  });
});
