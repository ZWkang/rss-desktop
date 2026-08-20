import { describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { PUBLIC_HYGIENE_SPEC_PATH, ensurePublicHygieneContext } from '../scripts/ensure-trellis-public-hygiene-context';
import {
  APPROVED_GIT_EMAIL,
  findPublicHygieneFindingsInText,
  scanGitHistory,
  scanGitIdentity,
  scanRepository,
} from '../scripts/check-public-hygiene';

const PRIVATE_EMAIL_FIXTURE = ['developer', 'private.invalid'].join('@');
const MACOS_PRIVATE_PATH_FIXTURE = ['', 'Users', 'alice', 'project'].join('/');
const LINUX_PRIVATE_PATH_FIXTURE = ['', 'home', 'alice', 'project'].join('/');
const WINDOWS_PRIVATE_PATH_FIXTURE = ['C:', 'Users', 'bob', 'project'].join('\\');

function runGit(repositoryDirectory: string, arguments_: string[]): void {
  const result = spawnSync('git', arguments_, {
    cwd: repositoryDirectory,
    encoding: 'utf8',
  });

  expect(result.status, result.stderr).toBe(0);
}

describe('public repository hygiene checker', () => {
  test('checks commit message files through the CLI without exposing private values', async () => {
    const temporaryDirectory = await mkdtemp(path.join(tmpdir(), 'agent-collab-commit-message-'));
    const repositoryDirectory = path.resolve(import.meta.dirname, '..');

    try {
      const messageFile = path.join(temporaryDirectory, 'COMMIT_EDITMSG');
      await writeFile(messageFile, `fix: remove ${PRIVATE_EMAIL_FIXTURE} from ${MACOS_PRIVATE_PATH_FIXTURE}\n`, 'utf8');

      const blockedResult = spawnSync(
        'bun',
        ['scripts/check-public-hygiene.ts', '--commit-message-file', messageFile],
        {
          cwd: repositoryDirectory,
          encoding: 'utf8',
        },
      );

      expect(blockedResult.status).toBe(1);
      expect(blockedResult.stderr).toContain('[non-public-email] <redacted>');
      expect(blockedResult.stderr).toContain('[absolute-user-path] <redacted>');
      expect(blockedResult.stderr).not.toContain(PRIVATE_EMAIL_FIXTURE);
      expect(blockedResult.stderr).not.toContain(MACOS_PRIVATE_PATH_FIXTURE);

      await writeFile(
        messageFile,
        [
          `chore: retain ${APPROVED_GIT_EMAIL}`,
          'Co-Authored-By: Agent <noreply@anthropic.com>',
          'Fixture: reader@example.com',
          'Historical product wording is not a commit-message privacy rule.',
        ].join('\n'),
        'utf8',
      );

      const allowedResult = spawnSync(
        'bun',
        ['scripts/check-public-hygiene.ts', '--commit-message-file', messageFile],
        {
          cwd: repositoryDirectory,
          encoding: 'utf8',
        },
      );

      expect(allowedResult.status, allowedResult.stderr).toBe(0);
    } finally {
      await rm(temporaryDirectory, { recursive: true, force: true });
    }
  });

  test('fails explicitly for invalid commit message CLI arguments and unreadable files', () => {
    const repositoryDirectory = path.resolve(import.meta.dirname, '..');

    for (const arguments_ of [['--commit-message-file'], ['--unknown']]) {
      const result = spawnSync('bun', ['scripts/check-public-hygiene.ts', ...arguments_], {
        cwd: repositoryDirectory,
        encoding: 'utf8',
      });

      expect(result.status).toBe(1);
      expect(result.stderr).toContain(
        'Invalid arguments. Usage: check-public-hygiene.ts [--commit-message-file <path>]',
      );
    }

    const missingMessageFile = path.join(tmpdir(), 'agent-collab-missing-commit-message');
    const unreadableResult = spawnSync(
      'bun',
      ['scripts/check-public-hygiene.ts', '--commit-message-file', missingMessageFile],
      {
        cwd: repositoryDirectory,
        encoding: 'utf8',
      },
    );

    expect(unreadableResult.status).toBe(1);
    expect(unreadableResult.stderr).toContain('Unable to read the commit message file.');
    expect(unreadableResult.stderr).not.toContain(missingMessageFile);
  });

  test('injects the public hygiene spec into Trellis task manifests exactly once', async () => {
    const repositoryDirectory = await mkdtemp(path.join(tmpdir(), 'agent-collab-trellis-context-'));

    try {
      const taskDirectory = path.join(repositoryDirectory, '.trellis', 'tasks', '07-23-example');
      const taskJsonPath = path.join(taskDirectory, 'task.json');
      await mkdir(taskDirectory, { recursive: true });
      await writeFile(taskJsonPath, '{"status":"planning"}\n', 'utf8');
      await writeFile(
        path.join(taskDirectory, 'implement.jsonl'),
        ['{"_example":"seed"}', '{"file":".trellis/spec/shared/index.md","reason":"shared rules"}', ''].join('\n'),
        'utf8',
      );
      await writeFile(
        path.join(taskDirectory, 'check.jsonl'),
        [
          '{"file":".trellis/spec/shared/public-repository-hygiene.md","reason":"existing reason"}',
          '{"file":".trellis/spec/shared/index.md","reason":"shared rules"}',
          '',
        ].join('\n'),
        'utf8',
      );

      await ensurePublicHygieneContext(repositoryDirectory, taskJsonPath);
      await ensurePublicHygieneContext(repositoryDirectory, taskJsonPath);

      for (const manifestName of ['implement.jsonl', 'check.jsonl']) {
        const manifestContent = await readFile(path.join(taskDirectory, manifestName), 'utf8');
        const records = manifestContent
          .trimEnd()
          .split('\n')
          .map((line) => JSON.parse(line) as { file?: string });

        expect(records.filter((record) => record.file === PUBLIC_HYGIENE_SPEC_PATH)).toHaveLength(1);
      }

      expect(await readFile(path.join(taskDirectory, 'implement.jsonl'), 'utf8')).toStartWith(
        '{"_example":"seed"}\n{"file":".trellis/spec/shared/index.md","reason":"shared rules"}\n',
      );
      expect(await readFile(path.join(taskDirectory, 'check.jsonl'), 'utf8')).toStartWith(
        '{"file":".trellis/spec/shared/public-repository-hygiene.md","reason":"existing reason"}\n' +
          '{"file":".trellis/spec/shared/index.md","reason":"shared rules"}\n',
      );
    } finally {
      await rm(repositoryDirectory, { recursive: true, force: true });
    }
  });

  test('rejects Trellis context targets outside the repository task directory', async () => {
    const repositoryDirectory = await mkdtemp(path.join(tmpdir(), 'agent-collab-trellis-boundary-'));
    const outsideDirectory = await mkdtemp(path.join(tmpdir(), 'agent-collab-outside-task-'));

    try {
      await mkdir(path.join(repositoryDirectory, '.trellis', 'tasks'), { recursive: true });
      const taskJsonPath = path.join(outsideDirectory, 'task.json');
      const manifestPath = path.join(outsideDirectory, 'implement.jsonl');
      await writeFile(taskJsonPath, '{"status":"planning"}\n', 'utf8');
      await writeFile(manifestPath, '{"_example":"unchanged"}\n', 'utf8');
      await writeFile(path.join(outsideDirectory, 'check.jsonl'), '{"_example":"unchanged"}\n', 'utf8');

      await expect(ensurePublicHygieneContext(repositoryDirectory, taskJsonPath)).rejects.toThrow(
        'must be inside the repository Trellis tasks directory',
      );
      expect(await readFile(manifestPath, 'utf8')).toBe('{"_example":"unchanged"}\n');
    } finally {
      await rm(repositoryDirectory, { recursive: true, force: true });
      await rm(outsideDirectory, { recursive: true, force: true });
    }
  });

  test('rejects invalid Trellis JSONL without partially updating another manifest', async () => {
    const repositoryDirectory = await mkdtemp(path.join(tmpdir(), 'agent-collab-trellis-jsonl-'));

    try {
      const taskDirectory = path.join(repositoryDirectory, '.trellis', 'tasks', '07-23-invalid');
      const taskJsonPath = path.join(taskDirectory, 'task.json');
      const implementPath = path.join(taskDirectory, 'implement.jsonl');
      await mkdir(taskDirectory, { recursive: true });
      await writeFile(taskJsonPath, '{"status":"planning"}\n', 'utf8');
      await writeFile(implementPath, '{"_example":"unchanged"}\n', 'utf8');
      await writeFile(path.join(taskDirectory, 'check.jsonl'), '{invalid json}\n', 'utf8');

      await expect(ensurePublicHygieneContext(repositoryDirectory, taskJsonPath)).rejects.toThrow(
        'check.jsonl contains invalid JSONL',
      );
      expect(await readFile(implementPath, 'utf8')).toBe('{"_example":"unchanged"}\n');
    } finally {
      await rm(repositoryDirectory, { recursive: true, force: true });
    }
  });

  test('reports non-public email addresses without echoing them', () => {
    const findings = findPublicHygieneFindingsInText(
      'package.json',
      JSON.stringify({
        author: {
          email: PRIVATE_EMAIL_FIXTURE,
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
    expect(findPublicHygieneFindingsInText('package.json', APPROVED_GIT_EMAIL)).toEqual([]);
    expect(findPublicHygieneFindingsInText('docs/example.md', 'reader@example.com')).toEqual([]);
    expect(findPublicHygieneFindingsInText('commit-message', 'Co-Authored-By: Agent <noreply@anthropic.com>')).toEqual(
      [],
    );
  });

  test('reports real user-directory paths across platforms without echoing them', () => {
    const content = [MACOS_PRIVATE_PATH_FIXTURE, LINUX_PRIVATE_PATH_FIXTURE, WINDOWS_PRIVATE_PATH_FIXTURE].join('\n');

    expect(findPublicHygieneFindingsInText('docs/private-paths.md', content)).toEqual([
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

    expect(findPublicHygieneFindingsInText('docs/portable-paths.md', content)).toEqual([]);
  });

  test('ignores tracked files deleted from the working tree', async () => {
    const repositoryDirectory = await mkdtemp(path.join(tmpdir(), 'agent-collab-public-hygiene-'));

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
      await writeFile(path.join(repositoryDirectory, '.npmrc'), `contact=${PRIVATE_EMAIL_FIXTURE}\n`, 'utf8');
      await writeFile(
        path.join(repositoryDirectory, 'task.jsonl'),
        `${JSON.stringify({ workspace: MACOS_PRIVATE_PATH_FIXTURE })}\n`,
        'utf8',
      );
      await symlink(MACOS_PRIVATE_PATH_FIXTURE, path.join(repositoryDirectory, 'workspace-link'));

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
      runGit(repositoryDirectory, ['config', '--local', 'user.email', PRIVATE_EMAIL_FIXTURE]);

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
      runGit(repositoryDirectory, ['config', '--local', 'user.email', PRIVATE_EMAIL_FIXTURE]);
      await writeFile(path.join(repositoryDirectory, 'private.md'), `${MACOS_PRIVATE_PATH_FIXTURE}\n`, 'utf8');
      runGit(repositoryDirectory, ['add', 'private.md']);
      runGit(repositoryDirectory, ['commit', '--quiet', '-m', `add private fixture for ${PRIVATE_EMAIL_FIXTURE}`]);

      const findings = await scanGitHistory(repositoryDirectory);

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

  test('ignores only the removed historical hygiene fixture paths', async () => {
    const repositoryDirectory = await mkdtemp(path.join(tmpdir(), 'agent-collab-historical-fixtures-'));
    const removedFixtureStem = ['resi', 'due'].join('');

    try {
      runGit(repositoryDirectory, ['init', '--quiet']);
      runGit(repositoryDirectory, ['config', '--local', 'user.name', 'zwkang']);
      runGit(repositoryDirectory, ['config', '--local', 'user.email', APPROVED_GIT_EMAIL]);

      const fixturePaths = [
        path.join(repositoryDirectory, 'scripts', `check-${removedFixtureStem}.ts`),
        path.join(repositoryDirectory, 'tests', `${removedFixtureStem}.test.ts`),
      ];
      const nonFixturePath = path.join(repositoryDirectory, 'docs', 'not-ignored.md');
      await Promise.all(fixturePaths.map((fixturePath) => mkdir(path.dirname(fixturePath), { recursive: true })));
      await mkdir(path.dirname(nonFixturePath), { recursive: true });
      await Promise.all(
        fixturePaths.map((fixturePath) => writeFile(fixturePath, `${PRIVATE_EMAIL_FIXTURE}\n`, 'utf8')),
      );
      await writeFile(nonFixturePath, `${PRIVATE_EMAIL_FIXTURE}\n`, 'utf8');
      runGit(repositoryDirectory, ['add', '.']);
      runGit(repositoryDirectory, ['commit', '--quiet', '-m', 'test: add removed hygiene fixtures']);

      const findings = await scanGitHistory(repositoryDirectory);

      expect(findings).toHaveLength(1);
      expect(findings[0]?.file.endsWith(':docs/not-ignored.md')).toBe(true);
      expect(findings[0]).toMatchObject({
        line: 1,
        rule: 'non-public-email',
        value: '<redacted>',
      });
    } finally {
      await rm(repositoryDirectory, { recursive: true, force: true });
    }
  });

  test('streams Git history matches beyond the child-process buffer limit', async () => {
    const repositoryDirectory = await mkdtemp(path.join(tmpdir(), 'agent-collab-large-git-history-'));

    try {
      runGit(repositoryDirectory, ['init', '--quiet']);
      runGit(repositoryDirectory, ['config', '--local', 'user.name', 'zwkang']);
      runGit(repositoryDirectory, ['config', '--local', 'user.email', APPROVED_GIT_EMAIL]);
      await writeFile(
        path.join(repositoryDirectory, 'allowed-emails.txt'),
        `${'a'.repeat(1_100_000)}@example.com\n`,
        'utf8',
      );
      runGit(repositoryDirectory, ['add', 'allowed-emails.txt']);
      runGit(repositoryDirectory, ['commit', '--quiet', '-m', 'test: add large allowed history fixture']);

      await expect(scanGitHistory(repositoryDirectory)).resolves.toEqual([]);
    } finally {
      await rm(repositoryDirectory, { recursive: true, force: true });
    }
  });
});
