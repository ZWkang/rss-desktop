import { mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const packageDirectory = resolve(import.meta.dir, '..');
const outputDirectory = resolve(packageDirectory, 'dist');
const sourcePath = resolve(packageDirectory, 'src/sidecar.ts');

export async function buildMcpSidecar(): Promise<void> {
  rmSync(outputDirectory, { recursive: true, force: true });
  mkdirSync(outputDirectory, { recursive: true });
  const result = await Bun.build({
    entrypoints: [sourcePath],
    outdir: outputDirectory,
    naming: 'agent-collab-mcp.js',
    target: 'bun',
    format: 'esm',
    minify: false,
    sourcemap: 'none',
  });
  if (!result.success) {
    throw new AggregateError(result.logs, 'Failed to build the MCP sidecar entrypoint');
  }
}

if (import.meta.main) {
  await buildMcpSidecar();
}
