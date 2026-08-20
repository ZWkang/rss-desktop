import { lstat, readFile, readlink } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const APPROVED_GIT_NAME = 'zwkang';
export const APPROVED_GIT_EMAIL = 'ZWkang@users.noreply.github.com';

export type ResidueFinding = {
  file: string;
  line: number;
  rule: string;
  value: string;
};

type ResidueRule = {
  name: string;
  pattern: RegExp;
  redact?: boolean;
  isAllowed?: (value: string) => boolean;
};

const allowedDefinitionFiles = new Set(['scripts/check-residue.ts', 'tests/residue.test.ts']);
const ignoredFiles = new Set(['LICENSE', 'bun.lock', 'skills-lock.json']);
const allowedEmailDomains = new Set(['example.com', 'example.net', 'example.org', 'users.noreply.github.com']);
const allowedEmailAddresses = new Set(['noreply@anthropic.com']);

const residueRules: readonly ResidueRule[] = [
  { name: 'legacy-brand', pattern: /StockBuddy|stockbuddy/giu },
  { name: 'legacy-package-scope', pattern: /@stock(?:\/|\b)/gu },
  { name: 'legacy-style-prefix', pattern: /\bstock-/gu },
  { name: 'legacy-market-table', pattern: /market_(?:quote|candle|overview)_cache/gu },
  { name: 'legacy-watchlist-table', pattern: /watchlists|watchlist_items/gu },
  { name: 'legacy-chinese-domain', pattern: /自选股|持仓|行情|股票分析|A\s*股/gu },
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

const privacyResidueRules = residueRules.filter(
  (rule) => rule.name === 'non-public-email' || rule.name === 'absolute-user-path',
);

function findResidueWithRules(relativePath: string, content: string, rules: readonly ResidueRule[]): ResidueFinding[] {
  if (allowedDefinitionFiles.has(relativePath)) {
    return [];
  }

  const findings: ResidueFinding[] = [];

  for (const rule of rules) {
    const pattern = new RegExp(rule.pattern.source, rule.pattern.flags);
    for (const match of content.matchAll(pattern)) {
      const matchIndex = match.index;
      const matchedValue = match[0];
      if (matchIndex === undefined || matchedValue === undefined) {
        throw new Error(`Residue rule ${rule.name} produced an invalid match.`);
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

export function findResidueInText(relativePath: string, content: string): ResidueFinding[] {
  return findResidueWithRules(relativePath, content, residueRules);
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

export async function scanRepository(rootDirectory: string): Promise<ResidueFinding[]> {
  const files = listRepositoryFiles(rootDirectory).filter(shouldScan);
  const findings: ResidueFinding[] = [];

  for (const relativePath of files) {
    const absolutePath = path.join(rootDirectory, relativePath);
    const fileStat = await lstat(absolutePath);
    if (fileStat.isSymbolicLink()) {
      findings.push(...findResidueInText(relativePath, await readlink(absolutePath)));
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
    findings.push(...findResidueInText(relativePath, content));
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

export function scanGitIdentity(rootDirectory: string): ResidueFinding[] {
  const findings: ResidueFinding[] = [];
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

function scanGitCommitMetadata(rootDirectory: string): ResidueFinding[] {
  const logOutput = runGit(rootDirectory, [
    'log',
    '--branches',
    '--tags',
    '--format=%H%x00%an%x00%ae%x00%cn%x00%ce%x00%B%x00%x1e',
  ]);
  const findings: ResidueFinding[] = [];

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

    for (const finding of findResidueInText('commit-message', commitMessage)) {
      if (finding.rule !== 'non-public-email' && finding.rule !== 'absolute-user-path') {
        continue;
      }

      findings.push({
        ...finding,
        file: `commit:${commit}:message`,
      });
    }
  }

  return findings;
}

function appendGitHistoryContentFindings(outputLine: string, findings: ResidueFinding[]): void {
  const match = outputLine.match(/^([0-9a-f]{40,64}):(.+?):([0-9]+):(.*)$/u);
  if (match === null) {
    return;
  }

  const [, commit, relativePath, lineText, content] = match;
  if (commit === undefined || relativePath === undefined || lineText === undefined || content === undefined) {
    throw new Error('Unable to parse Git history content while checking public repository hygiene.');
  }

  for (const finding of findPrivacyResidueInText(relativePath, content)) {
    findings.push({
      ...finding,
      file: `${commit}:${relativePath}`,
      line: Number(lineText),
    });
  }
}

async function scanGitCommitContent(rootDirectory: string): Promise<ResidueFinding[]> {
  const commits = runGit(rootDirectory, ['rev-list', '--branches', '--tags'])
    .split('\n')
    .filter((commit) => commit.length > 0);

  if (commits.length === 0) {
    return [];
  }

  let child: ReturnType<typeof Bun.spawn>;
  try {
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
        '/Users/|/home/|[A-Za-z]:[\\\\/]+Users[\\\\/]',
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

  const findings: ResidueFinding[] = [];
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

export async function scanGitHistory(rootDirectory: string): Promise<ResidueFinding[]> {
  return [...scanGitCommitMetadata(rootDirectory), ...(await scanGitCommitContent(rootDirectory))];
}

function findPrivacyResidueInText(relativePath: string, content: string): ResidueFinding[] {
  return findResidueWithRules(relativePath, content, privacyResidueRules);
}

async function scanCommitMessageFile(messageFile: string): Promise<ResidueFinding[]> {
  let content: string;
  try {
    content = await readFile(messageFile, 'utf8');
  } catch {
    throw new Error('Unable to read the commit message file.');
  }

  return findPrivacyResidueInText('commit-message', content);
}

function writeFindings(findings: readonly ResidueFinding[]): void {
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
    process.stdout.write('领域残留检查通过。\n');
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

  throw new Error('Invalid arguments. Usage: check-residue.ts [--commit-message-file <path>]');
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
    process.stderr.write(`${error instanceof Error ? error.message : 'Residue check failed.'}\n`);
    process.exitCode = 1;
  }
}
