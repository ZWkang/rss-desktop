import { describe, expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { findResidueInText, scanRepository } from '../scripts/check-residue';

describe('residue checker', () => {
  test('reports legacy domain identifiers outside the checker allowlist', () => {
    const findings = findResidueInText('packages/example/src/legacy.ts', 'const app = "StockBuddy";');

    expect(findings).toHaveLength(1);
    expect(findings[0]?.rule).toBe('legacy-brand');
  });

  test('accepts neutral Agent Collab source text', () => {
    const findings = findResidueInText('packages/example/src/index.ts', 'export const appName = "Agent Collab";');

    expect(findings).toEqual([]);
  });

  test('allows the checker and its focused test to define forbidden patterns', () => {
    expect(findResidueInText('scripts/check-residue.ts', 'StockBuddy')).toEqual([]);
    expect(findResidueInText('tests/residue.test.ts', 'StockBuddy')).toEqual([]);
  });

  test('ignores tracked files deleted from the working tree', async () => {
    const repositoryDirectory = await mkdtemp(path.join(tmpdir(), 'agent-collab-residue-'));

    try {
      const deletedFile = path.join(repositoryDirectory, 'deleted.ts');
      await writeFile(deletedFile, 'export const removed = true;\n', 'utf8');

      expect(spawnSync('git', ['init', '--quiet'], { cwd: repositoryDirectory }).status).toBe(0);
      expect(spawnSync('git', ['add', 'deleted.ts'], { cwd: repositoryDirectory }).status).toBe(0);

      await rm(deletedFile);

      await expect(scanRepository(repositoryDirectory)).resolves.toEqual([]);
    } finally {
      await rm(repositoryDirectory, { recursive: true, force: true });
    }
  });
});
