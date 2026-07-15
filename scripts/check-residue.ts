import { readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export type ResidueFinding = {
  file: string;
  line: number;
  rule: string;
  value: string;
};

type ResidueRule = {
  name: string;
  pattern: RegExp;
};

const allowedDefinitionFiles = new Set(['scripts/check-residue.ts', 'tests/residue.test.ts']);
const ignoredRoots = ['.agents/', '.claude/', '.codebuddy/', '.codex/', '.trellis/'];
const ignoredFiles = new Set(['LICENSE', 'bun.lock', 'skills-lock.json']);
const textExtensions = new Set([
  '.css',
  '.html',
  '.js',
  '.json',
  '.jsx',
  '.md',
  '.mjs',
  '.ts',
  '.tsx',
  '.yaml',
  '.yml',
]);

const residueRules: readonly ResidueRule[] = [
  { name: 'legacy-brand', pattern: /StockBuddy|stockbuddy/giu },
  { name: 'legacy-package-scope', pattern: /@stock(?:\/|\b)/gu },
  { name: 'legacy-style-prefix', pattern: /\bstock-/gu },
  { name: 'legacy-market-table', pattern: /market_(?:quote|candle|overview)_cache/gu },
  { name: 'legacy-watchlist-table', pattern: /watchlists|watchlist_items/gu },
  { name: 'legacy-chinese-domain', pattern: /自选股|持仓|行情|股票分析|A\s*股/gu },
] as const;

export function findResidueInText(relativePath: string, content: string): ResidueFinding[] {
  if (allowedDefinitionFiles.has(relativePath)) {
    return [];
  }

  const findings: ResidueFinding[] = [];

  for (const rule of residueRules) {
    const pattern = new RegExp(rule.pattern.source, rule.pattern.flags);
    for (const match of content.matchAll(pattern)) {
      const matchIndex = match.index;
      const value = match[0];
      if (matchIndex === undefined || value === undefined) {
        throw new Error(`Residue rule ${rule.name} produced an invalid match.`);
      }

      const line = content.slice(0, matchIndex).split('\n').length;
      findings.push({ file: relativePath, line, rule: rule.name, value });
    }
  }

  return findings;
}

function runGitLsFiles(rootDirectory: string, arguments_: string[]): string[] {
  const result = spawnSync('git', ['ls-files', ...arguments_], {
    cwd: rootDirectory,
    encoding: 'utf8',
  });

  if (result.status !== 0) {
    const message = result.stderr.trim() || 'git ls-files failed without stderr output';
    throw new Error(`Unable to enumerate repository files: ${message}`);
  }

  return result.stdout.split('\0').filter((file) => file.length > 0);
}

function listRepositoryFiles(rootDirectory: string): string[] {
  const files = runGitLsFiles(rootDirectory, ['--cached', '--others', '--exclude-standard', '-z']);
  const deletedFiles = new Set(runGitLsFiles(rootDirectory, ['--deleted', '-z']));

  return files.filter((file) => !deletedFiles.has(file));
}

function shouldScan(relativePath: string): boolean {
  if (ignoredFiles.has(relativePath) || ignoredRoots.some((root) => relativePath.startsWith(root))) {
    return false;
  }

  return textExtensions.has(path.extname(relativePath));
}

export async function scanRepository(rootDirectory: string): Promise<ResidueFinding[]> {
  const files = listRepositoryFiles(rootDirectory).filter(shouldScan);
  const findings: ResidueFinding[] = [];

  for (const relativePath of files) {
    const content = await readFile(path.join(rootDirectory, relativePath), 'utf8');
    findings.push(...findResidueInText(relativePath, content));
  }

  return findings;
}

async function main(): Promise<void> {
  const rootDirectory = path.resolve(import.meta.dirname, '..');
  const findings = await scanRepository(rootDirectory);

  if (findings.length === 0) {
    process.stdout.write('领域残留检查通过。\n');
    return;
  }

  for (const finding of findings) {
    process.stderr.write(`${finding.file}:${finding.line} [${finding.rule}] ${finding.value}\n`);
  }

  process.exitCode = 1;
}

function isDirectExecution(): boolean {
  const entryPath = process.argv[1];
  if (entryPath === undefined) {
    return false;
  }

  return import.meta.url === pathToFileURL(entryPath).href;
}

if (isDirectExecution()) {
  await main();
}
