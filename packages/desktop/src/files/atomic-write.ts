import path from 'node:path';

export type AtomicWriteFileSystem = {
  open: (filePath: string, flags: 'wx') => Promise<AtomicWriteFileHandle>;
  rename: (oldPath: string, newPath: string) => Promise<void>;
  unlink: (filePath: string) => Promise<void>;
};

export type AtomicWriteFileHandle = {
  close: () => Promise<void>;
  sync: () => Promise<void>;
  writeFile: (data: string, options: { encoding: 'utf8' }) => Promise<void>;
};

export async function writeUtf8FileAtomically(
  fileSystem: AtomicWriteFileSystem,
  filePath: string,
  document: string,
  temporarySuffix: string,
): Promise<void> {
  const temporaryPath = path.join(path.dirname(filePath), `.${path.basename(filePath)}.${temporarySuffix}.tmp`);
  let temporaryCreated = false;
  let handle: AtomicWriteFileHandle | undefined;
  try {
    handle = await fileSystem.open(temporaryPath, 'wx');
    temporaryCreated = true;
    await handle.writeFile(document, { encoding: 'utf8' });
    await handle.sync();
    await handle.close();
    handle = undefined;
    await fileSystem.rename(temporaryPath, filePath);
  } catch (error) {
    let closeFailure: unknown;
    if (handle !== undefined) {
      try {
        await handle.close();
      } catch (closeError) {
        closeFailure = closeError;
      }
    }
    let cleanupFailure: unknown;
    if (temporaryCreated) {
      try {
        await fileSystem.unlink(temporaryPath);
      } catch (cleanupError) {
        if (!isMissingFileError(cleanupError)) cleanupFailure = cleanupError;
      }
    }
    const sensitivePaths = [temporaryPath, filePath];
    const closeMessage =
      closeFailure === undefined ? '' : `；关闭临时文件失败：${safeFileErrorMessage(closeFailure, sensitivePaths)}`;
    const cleanupMessage =
      cleanupFailure === undefined ? '' : `；清理临时文件失败：${safeFileErrorMessage(cleanupFailure, sensitivePaths)}`;
    const failures = [error, closeFailure, cleanupFailure].filter((failure) => failure !== undefined);
    throw new Error(`${safeFileErrorMessage(error, sensitivePaths)}${closeMessage}${cleanupMessage}`, {
      cause: failures.length === 1 ? error : new AggregateError(failures),
    });
  }
}

export function safeFileErrorMessage(error: unknown, sensitivePaths: readonly string[]): string {
  let message = error instanceof Error ? error.message : String(error);
  for (const sensitivePath of [...new Set(sensitivePaths)].sort((a, b) => b.length - a.length)) {
    message = message.replaceAll(sensitivePath, path.basename(sensitivePath));
  }
  return message;
}

function isMissingFileError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';
}
