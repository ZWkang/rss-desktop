import { readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

export const PUBLIC_HYGIENE_SPEC_PATH = '.trellis/spec/shared/public-repository-hygiene.md';

const PUBLIC_HYGIENE_CONTEXT_RECORD = {
  file: PUBLIC_HYGIENE_SPEC_PATH,
  reason: '检查公网发布、提交身份、本机路径与 Git 历史卫生。',
} as const;

type ManifestUpdate = {
  path: string;
  content: string;
  changed: boolean;
};

function isPathInside(parentDirectory: string, candidatePath: string): boolean {
  const relativePath = path.relative(parentDirectory, candidatePath);
  return (
    relativePath.length > 0 &&
    relativePath !== '..' &&
    !relativePath.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relativePath)
  );
}

async function resolveRequiredPath(pathToResolve: string, errorMessage: string): Promise<string> {
  try {
    return await realpath(pathToResolve);
  } catch {
    throw new Error(errorMessage);
  }
}

async function prepareManifestUpdate(taskDirectory: string, manifestName: string): Promise<ManifestUpdate> {
  const manifestPath = path.join(taskDirectory, manifestName);
  const resolvedManifestPath = await resolveRequiredPath(
    manifestPath,
    `${manifestName} is required and could not be read.`,
  );
  if (path.dirname(resolvedManifestPath) !== taskDirectory) {
    throw new Error(`${manifestName} must remain inside the Trellis task directory.`);
  }

  let content: string;
  try {
    content = await readFile(resolvedManifestPath, 'utf8');
  } catch {
    throw new Error(`${manifestName} is required and could not be read.`);
  }

  const lines = content.split(/\r?\n/u);
  const matchingLineIndexes: number[] = [];

  for (const [index, line] of lines.entries()) {
    if (line.trim().length === 0) {
      continue;
    }

    let record: unknown;
    try {
      record = JSON.parse(line);
    } catch {
      throw new Error(`${manifestName} contains invalid JSONL.`);
    }

    if (record === null || typeof record !== 'object' || Array.isArray(record)) {
      throw new Error(`${manifestName} contains invalid JSONL.`);
    }

    if ('file' in record && record.file === PUBLIC_HYGIENE_SPEC_PATH) {
      matchingLineIndexes.push(index);
    }
  }

  if (matchingLineIndexes.length === 1) {
    return { path: resolvedManifestPath, content, changed: false };
  }

  if (matchingLineIndexes.length > 1) {
    const duplicateIndexes = new Set(matchingLineIndexes.slice(1));
    return {
      path: resolvedManifestPath,
      content: lines.filter((_, index) => !duplicateIndexes.has(index)).join('\n'),
      changed: true,
    };
  }

  const serializedRecord = JSON.stringify(PUBLIC_HYGIENE_CONTEXT_RECORD);
  const separator = content.length === 0 || content.endsWith('\n') ? '' : '\n';
  return {
    path: resolvedManifestPath,
    content: `${content}${separator}${serializedRecord}\n`,
    changed: true,
  };
}

export async function ensurePublicHygieneContext(repositoryDirectory: string, taskJsonPath: string): Promise<void> {
  const tasksDirectory = await resolveRequiredPath(
    path.join(repositoryDirectory, '.trellis', 'tasks'),
    'The repository Trellis tasks directory could not be resolved.',
  );
  const resolvedTaskJsonPath = await resolveRequiredPath(
    taskJsonPath,
    'TASK_JSON_PATH is required and must point to an existing task.json.',
  );

  if (path.basename(resolvedTaskJsonPath) !== 'task.json' || !isPathInside(tasksDirectory, resolvedTaskJsonPath)) {
    throw new Error('TASK_JSON_PATH must be inside the repository Trellis tasks directory.');
  }

  const taskDirectory = path.dirname(resolvedTaskJsonPath);
  const updates = await Promise.all(
    ['implement.jsonl', 'check.jsonl'].map((manifestName) => prepareManifestUpdate(taskDirectory, manifestName)),
  );

  for (const update of updates) {
    if (update.changed) {
      await writeFile(update.path, update.content, 'utf8');
    }
  }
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
    const taskJsonPath = process.env.TASK_JSON_PATH;
    if (taskJsonPath === undefined || taskJsonPath.length === 0) {
      throw new Error('TASK_JSON_PATH is required.');
    }

    await ensurePublicHygieneContext(path.resolve(import.meta.dirname, '..'), taskJsonPath);
    process.stdout.write('公网仓库隐私规范上下文已确认。\n');
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : 'Trellis context injection failed.'}\n`);
    process.exitCode = 1;
  }
}
