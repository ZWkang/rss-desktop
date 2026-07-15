import { resolve } from 'node:path';

interface ResolveLocalSidecarPathsOptions {
  isPackaged: boolean;
  resourcesPath: string;
  desktopPackagePath: string;
}

export function resolveLocalSidecarPaths({
  isPackaged,
  resourcesPath,
  desktopPackagePath,
}: ResolveLocalSidecarPathsOptions): { runtimePath: string; entrypointPath: string } {
  const basePath = isPackaged ? resourcesPath : resolve(desktopPackagePath, '../server/dist/sidecar');

  return {
    runtimePath: resolve(basePath, 'agent-collab-bun'),
    entrypointPath: resolve(basePath, 'agent-collab-server.js'),
  };
}
