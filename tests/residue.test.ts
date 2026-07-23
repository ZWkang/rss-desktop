import { describe, expect, test } from 'bun:test';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import {
  APPROVED_GIT_EMAIL,
  findResidueInText,
  scanGitHistory,
  scanGitIdentity,
  scanRepository,
} from '../scripts/check-residue';

function runGit(repositoryDirectory: string, arguments_: string[]): void {
  const result = spawnSync('git', arguments_, {
    cwd: repositoryDirectory,
    encoding: 'utf8',
  });

  expect(result.status, result.stderr).toBe(0);
}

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

  test('reports non-public email addresses without echoing them', () => {
    const findings = findResidueInText(
      'package.json',
      JSON.stringify({
        author: {
          email: 'developer@private.invalid',
        },
      }),
    );

    expect(findings).toEqual([
      {
        file: 'package.json',
        line: 1,
        rule: 'non-public-email',
        value: '<redacted>',
      },
    ]);
  });

  test('accepts GitHub noreply and reserved example email addresses', () => {
    expect(findResidueInText('package.json', APPROVED_GIT_EMAIL)).toEqual([]);
    expect(findResidueInText('docs/example.md', 'reader@example.com')).toEqual([]);
    expect(findResidueInText('commit-message', 'Co-Authored-By: Agent <noreply@anthropic.com>')).toEqual([]);
  });

  test('reports real user-directory paths across platforms without echoing them', () => {
    const content = ['/Users/alice/project', '/home/alice/project', String.raw`C:\Users\bob\project`].join('\n');

    expect(findResidueInText('docs/private-paths.md', content)).toEqual([
      {
        file: 'docs/private-paths.md',
        line: 1,
        rule: 'absolute-user-path',
        value: '<redacted>',
      },
      {
        file: 'docs/private-paths.md',
        line: 2,
        rule: 'absolute-user-path',
        value: '<redacted>',
      },
      {
        file: 'docs/private-paths.md',
        line: 3,
        rule: 'absolute-user-path',
        value: '<redacted>',
      },
    ]);
  });

  test('accepts repository-independent path placeholders and shell compatibility examples', () => {
    const content = [
      '<repo-root>/packages/server',
      '<home>/workspace',
      '/d/Users/John/project',
      '/cygdrive/c/Users/John/project',
    ].join('\n');

    expect(findResidueInText('docs/portable-paths.md', content)).toEqual([]);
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

  test('scans extensionless files and Trellis jsonl records', async () => {
    const repositoryDirectory = await mkdtemp(path.join(tmpdir(), 'agent-collab-all-text-'));

    try {
      runGit(repositoryDirectory, ['init', '--quiet']);
      await writeFile(path.join(repositoryDirectory, '.npmrc'), 'contact=developer@private.invalid\n', 'utf8');
      await writeFile(path.join(repositoryDirectory, 'task.jsonl'), '{"workspace":"/Users/alice/project"}\n', 'utf8');
      await symlink('/Users/alice/project', path.join(repositoryDirectory, 'workspace-link'));

      const findings = await scanRepository(repositoryDirectory);

      expect(findings.map((finding) => finding.rule).sort()).toEqual([
        'absolute-user-path',
        'absolute-user-path',
        'non-public-email',
      ]);
      expect(findings.every((finding) => finding.value === '<redacted>')).toBe(true);
    } finally {
      await rm(repositoryDirectory, { recursive: true, force: true });
    }
  });

  test('requires the repository-local Git identity to use the approved noreply address', async () => {
    const repositoryDirectory = await mkdtemp(path.join(tmpdir(), 'agent-collab-git-identity-'));

    try {
      runGit(repositoryDirectory, ['init', '--quiet']);
      runGit(repositoryDirectory, ['config', '--local', 'user.name', 'developer']);
      runGit(repositoryDirectory, ['config', '--local', 'user.email', 'developer@private.invalid']);

      expect(scanGitIdentity(repositoryDirectory)).toEqual([
        {
          file: '.git/config',
          line: 1,
          rule: 'git-identity-name',
          value: '<redacted>',
        },
        {
          file: '.git/config',
          line: 1,
          rule: 'git-identity-email',
          value: '<redacted>',
        },
      ]);

      runGit(repositoryDirectory, ['config', '--local', 'user.name', 'zwkang']);
      runGit(repositoryDirectory, ['config', '--local', 'user.email', APPROVED_GIT_EMAIL]);

      expect(scanGitIdentity(repositoryDirectory)).toEqual([]);
    } finally {
      await rm(repositoryDirectory, { recursive: true, force: true });
    }
  });

  test('scans pushable Git history for private metadata and user-directory content', async () => {
    const repositoryDirectory = await mkdtemp(path.join(tmpdir(), 'agent-collab-git-history-'));

    try {
      runGit(repositoryDirectory, ['init', '--quiet']);
      runGit(repositoryDirectory, ['config', '--local', 'user.name', 'developer']);
      runGit(repositoryDirectory, ['config', '--local', 'user.email', 'developer@private.invalid']);
      await writeFile(path.join(repositoryDirectory, 'private.md'), '/Users/alice/project\n', 'utf8');
      runGit(repositoryDirectory, ['add', 'private.md']);
      runGit(repositoryDirectory, ['commit', '--quiet', '-m', 'add private fixture for developer@private.invalid']);

      const findings = scanGitHistory(repositoryDirectory);

      expect(findings.map((finding) => finding.rule).sort()).toEqual([
        'absolute-user-path',
        'git-author-email',
        'git-author-name',
        'git-committer-email',
        'git-committer-name',
        'non-public-email',
      ]);
      expect(findings.every((finding) => finding.value === '<redacted>')).toBe(true);
    } finally {
      await rm(repositoryDirectory, { recursive: true, force: true });
    }
  });
});
