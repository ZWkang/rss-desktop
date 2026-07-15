import { accessSync, chmodSync, constants, copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

const packageDirectory = resolve(import.meta.dir, '..');
const outputDirectory = resolve(packageDirectory, 'dist/sidecar');
const runtimePath = resolve(outputDirectory, 'agent-collab-bun');
const entrypointPath = resolve(outputDirectory, 'agent-collab-server.js');
const sourcePath = resolve(packageDirectory, 'src/index.ts');

rmSync(outputDirectory, { recursive: true, force: true });
mkdirSync(outputDirectory, { recursive: true });

const build = Bun.spawnSync([process.execPath, 'build', '--target=bun', `--outfile=${entrypointPath}`, sourcePath], {
  cwd: packageDirectory,
  stdout: 'inherit',
  stderr: 'inherit',
});
if (build.exitCode !== 0) {
  throw new Error(`Failed to bundle the local sidecar entrypoint (exit=${build.exitCode})`);
}

copyFileSync(process.execPath, runtimePath);
chmodSync(runtimePath, 0o755);
accessSync(runtimePath, constants.X_OK);
accessSync(entrypointPath, constants.R_OK);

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
  }),
);
