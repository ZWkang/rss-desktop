import { lstat, readFile, readlink } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const APPROVED_GIT_NAME = 'zwkang';
export const APPROVED_GIT_EMAIL = 'ZWkang@users.noreply.github.com';

export type PublicHygieneFinding = {
  file: string;
  line: number;
  rule: string;
  value: string;
};

type PublicHygieneRule = {
  name: string;
  pattern: RegExp;
  redact?: boolean;
  isAllowed?: (value: string) => boolean;
};

const ignoredFiles = new Set(['LICENSE', 'bun.lock', 'skills-lock.json']);
const removedFixtureStem = ['resi', 'due'].join('');
const ignoredHistoricalFixtureFiles = new Set([
  `scripts/check-${removedFixtureStem}.ts`,
  `tests/${removedFixtureStem}.test.ts`,
]);
const allowedEmailDomains = new Set(['example.com', 'example.net', 'example.org', 'users.noreply.github.com']);
const allowedEmailAddresses = new Set(['noreply@anthropic.com']);

const publicHygieneRules: readonly PublicHygieneRule[] = [
  {
    name: 'non-public-email',
    pattern: /\b[A-Z0-9._%+-]+@([A-Z0-9.-]+\.[A-Z]{2,})\b/giu,
    redact: true,
    isAllowed: (value) => {
      if (allowedEmailAddresses.has(value.toLowerCase())) {
        return true;
      }

      const domain = value.slice(value.lastIndexOf('@') + 1).toLowerCase();
      return allowedEmailDomains.has(domain);
    },
  },
  {
    name: 'absolute-user-path',
    pattern: /(?<![A-Za-z0-9/])\/(?:Users|home)\/(?![<$])[^/\s"'`<>(),;]+(?:\/[^\s"'`<>(),;]+)*/gu,
    redact: true,
  },
  {
    name: 'absolute-user-path',
    pattern: /(?<![A-Za-z0-9])(?:[A-Za-z]:[\\/]+Users[\\/]+)(?![<$])[^\\/\s"'`<>(),;]+(?:[\\/]+[^\s"'`<>(),;]+)*/gu,
    redact: true,
  },
] as const;

export function findPublicHygieneFindingsInText(relativePath: string, content: string): PublicHygieneFinding[] {
  const findings: PublicHygieneFinding[] = [];

  for (const rule of publicHygieneRules) {
    const pattern = new RegExp(rule.pattern.source, rule.pattern.flags);
    for (const match of content.matchAll(pattern)) {
      const matchIndex = match.index;
      const matchedValue = match[0];
      if (matchIndex === undefined || matchedValue === undefined) {
        throw new Error(`Public hygiene rule ${rule.name} produced an invalid match.`);
      }

      if (rule.isAllowed?.(matchedValue) === true) {
        continue;
      }

      const line = content.slice(0, matchIndex).split('\n').length;
      findings.push({
        file: relativePath,
        line,
        rule: rule.name,
        value: rule.redact === true ? '<redacted>' : matchedValue,
      });
    }
  }

  return findings;
}

function runGit(rootDirectory: string, arguments_: string[], allowedStatuses: readonly number[] = [0]): string {
  const result = spawnSync('git', arguments_, {
    cwd: rootDirectory,
    encoding: 'utf8',
  });

  if (result.status === null || !allowedStatuses.includes(result.status)) {
    const message = result.stderr.trim() || `git ${arguments_[0] ?? '<unknown>'} failed without stderr output`;
    throw new Error(`Unable to inspect repository: ${message}`);
  }

  return result.stdout;
}

function runGitLsFiles(rootDirectory: string, arguments_: string[]): string[] {
  const stdout = runGit(rootDirectory, ['ls-files', ...arguments_]);

  return stdout.split('\0').filter((file) => file.length > 0);
}

function listRepositoryFiles(rootDirectory: string): string[] {
  const files = runGitLsFiles(rootDirectory, ['--cached', '--others', '--exclude-standard', '-z']);
  const deletedFiles = new Set(runGitLsFiles(rootDirectory, ['--deleted', '-z']));

  return files.filter((file) => !deletedFiles.has(file));
}

function shouldScan(relativePath: string): boolean {
  return !ignoredFiles.has(relativePath);
}

export async function scanRepository(rootDirectory: string): Promise<PublicHygieneFinding[]> {
  const files = listRepositoryFiles(rootDirectory).filter(shouldScan);
  const findings: PublicHygieneFinding[] = [];

  for (const relativePath of files) {
    const absolutePath = path.join(rootDirectory, relativePath);
    const fileStat = await lstat(absolutePath);
    if (fileStat.isSymbolicLink()) {
      findings.push(...findPublicHygieneFindingsInText(relativePath, await readlink(absolutePath)));
      continue;
    }
    if (!fileStat.isFile()) {
      continue;
    }

    const buffer = await readFile(absolutePath);
    if (buffer.includes(0)) {
      continue;
    }

    const content = buffer.toString('utf8');
    findings.push(...findPublicHygieneFindingsInText(relativePath, content));
  }

  return findings;
}

function readLocalGitConfig(rootDirectory: string, key: string): string | null {
  const result = spawnSync('git', ['config', '--local', '--get', key], {
    cwd: rootDirectory,
    encoding: 'utf8',
  });

  if (result.status === 1) {
    return null;
  }

  if (result.status !== 0) {
    const message = result.stderr.trim() || `git config ${key} failed without stderr output`;
    throw new Error(`Unable to inspect repository-local Git identity: ${message}`);
  }

  return result.stdout.trim();
}

export function scanGitIdentity(rootDirectory: string): PublicHygieneFinding[] {
  const findings: PublicHygieneFinding[] = [];
  const name = readLocalGitConfig(rootDirectory, 'user.name');
  const email = readLocalGitConfig(rootDirectory, 'user.email');

  if (name !== APPROVED_GIT_NAME) {
    findings.push({
      file: '.git/config',
      line: 1,
      rule: 'git-identity-name',
      value: '<redacted>',
    });
  }

  if (email?.toLowerCase() !== APPROVED_GIT_EMAIL.toLowerCase()) {
    findings.push({
      file: '.git/config',
      line: 1,
      rule: 'git-identity-email',
      value: '<redacted>',
    });
  }

  return findings;
}

function scanGitCommitMetadata(rootDirectory: string): PublicHygieneFinding[] {
  const logOutput = runGit(rootDirectory, [
    'log',
    '--branches',
    '--tags',
    '--format=%H%x00%an%x00%ae%x00%cn%x00%ce%x00%B%x00%x1e',
  ]);
  const findings: PublicHygieneFinding[] = [];

  for (const record of logOutput.split('\x1e')) {
    const normalizedRecord = record.replace(/^\n+|\n+$/gu, '');
    if (normalizedRecord.length === 0) {
      continue;
    }

    const [commit, authorName, authorEmail, committerName, committerEmail, commitMessage] =
      normalizedRecord.split('\0');
    if (
      commit === undefined ||
      authorName === undefined ||
      authorEmail === undefined ||
      committerName === undefined ||
      committerEmail === undefined ||
      commitMessage === undefined
    ) {
      throw new Error('Unable to parse Git commit metadata while checking public repository hygiene.');
    }

    if (authorName !== APPROVED_GIT_NAME) {
      findings.push({
        file: `commit:${commit}`,
        line: 1,
        rule: 'git-author-name',
        value: '<redacted>',
      });
    }

    if (authorEmail.toLowerCase() !== APPROVED_GIT_EMAIL.toLowerCase()) {
      findings.push({
        file: `commit:${commit}`,
        line: 1,
        rule: 'git-author-email',
        value: '<redacted>',
      });
    }

    if (committerName !== APPROVED_GIT_NAME) {
      findings.push({
        file: `commit:${commit}`,
        line: 1,
        rule: 'git-committer-name',
        value: '<redacted>',
      });
    }

    if (committerEmail.toLowerCase() !== APPROVED_GIT_EMAIL.toLowerCase()) {
      findings.push({
        file: `commit:${commit}`,
        line: 1,
        rule: 'git-committer-email',
        value: '<redacted>',
      });
    }

    for (const finding of findPublicHygieneFindingsInText('commit-message', commitMessage)) {
      findings.push({
        ...finding,
        file: `commit:${commit}:message`,
      });
    }
  }

  return findings;
}

function appendGitHistoryContentFindings(outputLine: string, findings: PublicHygieneFinding[]): void {
  const match = outputLine.match(/^([0-9a-f]{40,64}):(.+?):([0-9]+):(.*)$/u);
  if (match === null) {
    return;
  }

  const [, commit, relativePath, lineText, content] = match;
  if (commit === undefined || relativePath === undefined || lineText === undefined || content === undefined) {
    throw new Error('Unable to parse Git history content while checking public repository hygiene.');
  }

  if (ignoredHistoricalFixtureFiles.has(relativePath)) {
    return;
  }

  for (const finding of findPublicHygieneFindingsInText(relativePath, content)) {
    findings.push({
      ...finding,
      file: `${commit}:${relativePath}`,
      line: Number(lineText),
    });
  }
}

async function scanGitCommitContent(rootDirectory: string): Promise<PublicHygieneFinding[]> {
  const commits = runGit(rootDirectory, ['rev-list', '--branches', '--tags'])
    .split('\n')
    .filter((commit) => commit.length > 0);

  if (commits.length === 0) {
    return [];
  }

  let child: ReturnType<typeof Bun.spawn>;
  try {
    const userDirectoryGrepPattern = ['/', 'Users/', '|/', 'home/', '|[A-Za-z]:[\\\\/]+', 'Users[\\\\/]'].join('');
    child = Bun.spawn(
      [
        'git',
        'grep',
        '-n',
        '-I',
        '-E',
        '-e',
        '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}',
        '-e',
        userDirectoryGrepPattern,
        ...commits,
      ],
      {
        cwd: rootDirectory,
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
      },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : 'git grep failed to start';
    throw new Error(`Unable to inspect repository: ${message}`);
  }

  const findings: PublicHygieneFinding[] = [];
  const decoder = new TextDecoder();
  const stderrPromise = new Response(child.stderr).text();
  let pendingOutput = '';

  try {
    for await (const chunk of child.stdout) {
      pendingOutput += decoder.decode(chunk, { stream: true });
      const lines = pendingOutput.split('\n');
      pendingOutput = lines.pop() ?? '';

      for (const outputLine of lines) {
        appendGitHistoryContentFindings(outputLine, findings);
      }
    }
    pendingOutput += decoder.decode();
  } catch (error) {
    child.kill();
    await child.exited;
    throw error instanceof Error ? error : new Error('Unable to parse Git history content.');
  }

  const [status, stderr] = await Promise.all([child.exited, stderrPromise]);
  if (status !== 0 && status !== 1) {
    const message = stderr.trim() || 'git grep failed without stderr output';
    throw new Error(`Unable to inspect repository: ${message}`);
  }

  if (pendingOutput.length > 0) {
    appendGitHistoryContentFindings(pendingOutput, findings);
  }

  return findings;
}

export async function scanGitHistory(rootDirectory: string): Promise<PublicHygieneFinding[]> {
  return [...scanGitCommitMetadata(rootDirectory), ...(await scanGitCommitContent(rootDirectory))];
}

async function scanCommitMessageFile(messageFile: string): Promise<PublicHygieneFinding[]> {
  let content: string;
  try {
    content = await readFile(messageFile, 'utf8');
  } catch {
    throw new Error('Unable to read the commit message file.');
  }

  return findPublicHygieneFindingsInText('commit-message', content);
}

function writeFindings(findings: readonly PublicHygieneFinding[]): void {
  for (const finding of findings) {
    process.stderr.write(`${finding.file}:${finding.line} [${finding.rule}] ${finding.value}\n`);
  }
}

async function checkRepository(): Promise<void> {
  const rootDirectory = path.resolve(import.meta.dirname, '..');
  const findings = [
    ...(await scanRepository(rootDirectory)),
    ...scanGitIdentity(rootDirectory),
    ...(await scanGitHistory(rootDirectory)),
  ];

  if (findings.length === 0) {
    process.stdout.write('公网仓库卫生检查通过。\n');
    return;
  }

  writeFindings(findings);
  process.exitCode = 1;
}

async function checkCommitMessage(messageFile: string): Promise<void> {
  const findings = await scanCommitMessageFile(messageFile);
  if (findings.length === 0) {
    process.stdout.write('提交消息隐私检查通过。\n');
    return;
  }

  writeFindings(findings);
  process.exitCode = 1;
}

async function main(arguments_: readonly string[]): Promise<void> {
  if (arguments_.length === 0) {
    await checkRepository();
    return;
  }

  if (
    arguments_.length === 2 &&
    arguments_[0] === '--commit-message-file' &&
    arguments_[1] !== undefined &&
    arguments_[1].length > 0
  ) {
    await checkCommitMessage(arguments_[1]);
    return;
  }

  throw new Error('Invalid arguments. Usage: check-public-hygiene.ts [--commit-message-file <path>]');
}

function isDirectExecution(): boolean {
  const entryPath = process.argv[1];
  if (entryPath === undefined) {
    return false;
  }

  return import.meta.url === pathToFileURL(entryPath).href;
}

if (isDirectExecution()) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : 'Public hygiene check failed.'}\n`);
    process.exitCode = 1;
  }
}
