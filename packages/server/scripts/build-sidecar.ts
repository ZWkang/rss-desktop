import { accessSync, chmodSync, constants, copyFileSync, cpSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

import { assertAdvancedSearchResources } from '../src/advanced-search/resource-manifest';

const packageDirectory = resolve(import.meta.dir, '..');
const outputDirectory = resolve(packageDirectory, 'dist/sidecar');
const runtimePath = resolve(outputDirectory, 'agent-collab-bun');
const entrypointPath = resolve(outputDirectory, 'agent-collab-server.js');
const advancedSearchPocPath = resolve(outputDirectory, 'advanced-search-runtime-poc.js');
const searchResourceSourcePath = resolve(packageDirectory, 'resources/advanced-search');
const searchResourceOutputPath = resolve(outputDirectory, 'search-resources');
const sourcePath = resolve(packageDirectory, 'src/index.ts');
const advancedSearchPocSourcePath = resolve(packageDirectory, 'scripts/advanced-search-runtime-poc.ts');

rmSync(outputDirectory, { recursive: true, force: true });
mkdirSync(outputDirectory, { recursive: true });
assertAdvancedSearchResources(searchResourceSourcePath);

const build = Bun.spawnSync([process.execPath, 'build', '--target=bun', `--outfile=${entrypointPath}`, sourcePath], {
  cwd: packageDirectory,
  stdout: 'inherit',
  stderr: 'inherit',
});
if (build.exitCode !== 0) {
  throw new Error(`Failed to bundle the local sidecar entrypoint (exit=${build.exitCode})`);
}

const pocBuild = Bun.spawnSync(
  [process.execPath, 'build', '--target=bun', `--outfile=${advancedSearchPocPath}`, advancedSearchPocSourcePath],
  {
    cwd: packageDirectory,
    stdout: 'inherit',
    stderr: 'inherit',
  },
);
if (pocBuild.exitCode !== 0) {
  throw new Error(`Failed to bundle the advanced search runtime POC (exit=${pocBuild.exitCode})`);
}

copyFileSync(process.execPath, runtimePath);
cpSync(searchResourceSourcePath, searchResourceOutputPath, { recursive: true });
chmodSync(runtimePath, 0o755);
accessSync(runtimePath, constants.X_OK);
accessSync(entrypointPath, constants.R_OK);
accessSync(advancedSearchPocPath, constants.R_OK);
assertAdvancedSearchResources(searchResourceOutputPath);

if (process.platform === 'darwin') {
  const signatureCheck = Bun.spawnSync(['/usr/bin/codesign', '--verify', '--strict', runtimePath], {
    stdout: 'inherit',
    stderr: 'inherit',
  });
  if (signatureCheck.exitCode !== 0) {
    throw new Error(`Bundled Bun runtime failed code-signature verification (exit=${signatureCheck.exitCode})`);
  }

  const signatureDetails = Bun.spawnSync(['/usr/bin/codesign', '-dv', '--verbose=2', runtimePath], {
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const decoder = new TextDecoder();
  const signatureText = `${decoder.decode(signatureDetails.stdout)}${decoder.decode(signatureDetails.stderr)}`;
  if (
    signatureDetails.exitCode !== 0 ||
    signatureText.includes('Signature=adhoc') ||
    !signatureText.includes('Authority=')
  ) {
    throw new Error('Bundled Bun runtime must retain a non-ad-hoc code-signing authority on macOS');
  }
}

console.info(
  JSON.stringify({
    event: 'sidecar_built',
    bunVersion: Bun.version,
    runtimePath,
    entrypointPath,
    advancedSearchPocPath,
    searchResourcePath: searchResourceOutputPath,
  }),
);
