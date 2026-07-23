import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';

import {
  ADVANCED_SEARCH_RESOURCE_ARTIFACTS,
  assertAdvancedSearchResources,
} from '../src/advanced-search/resource-manifest';
import { ADVANCED_SEARCH_MODEL_REVISION } from '../src/advanced-search/constants';

const packageDirectory = resolve(import.meta.dir, '..');
const workspaceRoot = resolve(packageDirectory, '../..');
const resourceRoot = resolve(packageDirectory, 'resources/advanced-search');
const verifyOnly = process.argv.includes('--verify-only');
const embeddedBuildPath = ['', 'home', 'web_user'].join('/');

const MODEL_FILES = [
  'config.json',
  'quantize_config.json',
  'special_tokens_map.json',
  'tokenizer.json',
  'tokenizer_config.json',
  'vocab.txt',
  'onnx/model_quantized.onnx',
  'README.md',
] as const;

const REMOTE_LICENSES = [
  {
    url: 'https://raw.githubusercontent.com/FlagOpen/FlagEmbedding/master/LICENSE',
    targetRelative: 'licenses/bge-MIT.txt',
  },
] as const;

const LOCAL_COPIES = [
  [
    'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm',
    'wasm/ort-wasm-simd-threaded.asyncify.wasm',
  ],
  ['node_modules/@node-rs/jieba/index.js', 'jieba/node_modules/@node-rs/jieba/index.js'],
  ['node_modules/@node-rs/jieba/index.d.ts', 'jieba/node_modules/@node-rs/jieba/index.d.ts'],
  ['node_modules/@node-rs/jieba/dict.js', 'jieba/node_modules/@node-rs/jieba/dict.js'],
  ['node_modules/@node-rs/jieba/dict.d.ts', 'jieba/node_modules/@node-rs/jieba/dict.d.ts'],
  ['node_modules/@node-rs/jieba/LICENSE', 'licenses/jieba-MIT.txt'],
  ['node_modules/@huggingface/transformers/LICENSE', 'licenses/transformers-Apache-2.0.txt'],
] as const;

const SANITIZED_JIEBA_TEXT_COPIES = [
  {
    sourceRelative: 'node_modules/@node-rs/jieba/dict.txt',
    targetRelative: 'jieba/node_modules/@node-rs/jieba/dict.txt',
    sourceByteLength: 5_071_843,
    sourceSha256: '139519822fe8ab9e10d9d07e68ea0451045380aedaf54ecc51e2a28c6b42a13f',
    removedLineCount: 18,
  },
  {
    sourceRelative: 'node_modules/@node-rs/jieba/idf.txt',
    targetRelative: 'jieba/node_modules/@node-rs/jieba/idf.txt',
    sourceByteLength: 6_200_957,
    sourceSha256: '501b70ec56c34d90f3f590f1918ca4b1bd617d5b46cd99bd6d17c7de6e4f80ed',
    removedLineCount: 14,
  },
] as const;

const JIEBA_PACKAGE_SOURCE = {
  sourceRelative: 'node_modules/@node-rs/jieba/package.json',
  sourceByteLength: 2_705,
  sourceSha256: '9ea2627a3bed9d0c2e706fa08ba10f3b3803e5788781f5e14efa2850cc36bfd4',
  targetRelative: 'jieba/node_modules/@node-rs/jieba/package.json',
} as const;

const SANITIZED_LOCAL_COPIES = [
  {
    sourceRelative: 'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.mjs',
    targetRelative: 'wasm/ort-wasm-simd-threaded.asyncify.mjs',
    sourceByteLength: 47_389,
    sourceSha256: '5959c6733039619c9af710d8e1bae8d6e84402787990637be987c2b1bd6c5fa9',
  },
  {
    sourceRelative: 'node_modules/onnxruntime-web/dist/ort.webgpu.bundle.min.mjs',
    targetRelative: 'runtime/ort.webgpu.bundle.min.mjs',
    sourceByteLength: 112_901,
    sourceSha256: '2ec70f685749470635e64dd142c2510dc13b37bb593d9cd6ab4f8923e5204479',
  },
] as const;

const NATIVE_PACKAGES = [
  {
    packageName: 'jieba-darwin-arm64',
    fileName: 'jieba.darwin-arm64.node',
    tarball: 'https://registry.npmjs.org/@node-rs/jieba-darwin-arm64/-/jieba-darwin-arm64-2.0.1.tgz',
    sha512:
      'd74fa7c0643a2b35d726520bfec10b03a162ea6ede27bc4992c0622aec3593129481a270b557c01b48aa445f8d450bf449dabbaf79397b0f4af72d3e21868470',
  },
  {
    packageName: 'jieba-darwin-x64',
    fileName: 'jieba.darwin-x64.node',
    tarball: 'https://registry.npmjs.org/@node-rs/jieba-darwin-x64/-/jieba-darwin-x64-2.0.1.tgz',
    sha512:
      '209e512b45ffb8f41ad574664efc0a4a27b26bec352097a228bc3411e92804524ac9b5d076fa3cfeea8cffccf679527cbd0c56f57e8adaf915185bd841af5d60',
  },
] as const;

if (verifyOnly) {
  assertAdvancedSearchResources(resourceRoot);
  console.info(JSON.stringify({ event: 'advanced_search_resources_verified', resourceRoot }));
  process.exit(0);
}

mkdirSync(resourceRoot, { recursive: true });

for (const file of MODEL_FILES) {
  const targetPath = resolve(resourceRoot, 'model', file);
  const artifact = requireArtifact(`model/${file}`);
  if (isValidArtifact(targetPath, artifact.byteLength, artifact.sha256)) continue;
  const url =
    `https://huggingface.co/Xenova/bge-small-zh-v1.5/resolve/` +
    `${ADVANCED_SEARCH_MODEL_REVISION}/${file}?download=true`;
  await downloadVerified(url, targetPath, artifact.byteLength, artifact.sha256);
}

for (const license of REMOTE_LICENSES) {
  const targetPath = resolve(resourceRoot, license.targetRelative);
  const artifact = requireArtifact(license.targetRelative);
  if (isValidArtifact(targetPath, artifact.byteLength, artifact.sha256)) continue;
  await downloadVerified(license.url, targetPath, artifact.byteLength, artifact.sha256);
}

for (const [sourceRelative, targetRelative] of LOCAL_COPIES) {
  const sourcePath = resolve(workspaceRoot, sourceRelative);
  const targetPath = resolve(resourceRoot, targetRelative);
  const artifact = requireArtifact(targetRelative);
  if (!isValidArtifact(sourcePath, artifact.byteLength, artifact.sha256)) {
    throw new Error(`Installed dependency resource does not match the pinned manifest: ${sourceRelative}`);
  }
  mkdirSync(dirname(targetPath), { recursive: true });
  copyFileSync(sourcePath, targetPath);
}

const excludedJiebaTerms = ['\u81ea\u9009\u80a1', '\u6301\u4ed3', '\u884c\u60c5', '\u80a1\u7968\u5206\u6790'] as const;
const excludedJiebaPattern = new RegExp(`A\\s*\u80a1`, 'u');
for (const copy of SANITIZED_JIEBA_TEXT_COPIES) {
  const sourcePath = resolve(workspaceRoot, copy.sourceRelative);
  const source = readFileSync(sourcePath);
  if (
    source.byteLength !== copy.sourceByteLength ||
    createHash('sha256').update(source).digest('hex') !== copy.sourceSha256
  ) {
    throw new Error(`Installed Jieba text resource does not match the pinned source: ${copy.sourceRelative}`);
  }
  const lines = source.toString('utf8').split(/(?<=\n)/u);
  const preparedLines = lines.filter(
    (line) => !excludedJiebaTerms.some((term) => line.includes(term)) && !excludedJiebaPattern.test(line),
  );
  if (lines.length - preparedLines.length !== copy.removedLineCount) {
    throw new Error(`Jieba text resource sanitization count changed: ${copy.sourceRelative}`);
  }
  const prepared = preparedLines.join('');
  const artifact = requireArtifact(copy.targetRelative);
  if (
    Buffer.byteLength(prepared) !== artifact.byteLength ||
    createHash('sha256').update(prepared).digest('hex') !== artifact.sha256
  ) {
    throw new Error(`Sanitized Jieba text resource does not match the pinned manifest: ${copy.targetRelative}`);
  }
  const targetPath = resolve(resourceRoot, copy.targetRelative);
  mkdirSync(dirname(targetPath), { recursive: true });
  writeFileSync(targetPath, prepared);
}

const jiebaPackageSourcePath = resolve(workspaceRoot, JIEBA_PACKAGE_SOURCE.sourceRelative);
if (
  !isValidArtifact(jiebaPackageSourcePath, JIEBA_PACKAGE_SOURCE.sourceByteLength, JIEBA_PACKAGE_SOURCE.sourceSha256)
) {
  throw new Error('Installed Jieba package metadata does not match the pinned source');
}
const jiebaPackageMetadata = `${JSON.stringify(
  {
    name: '@node-rs/jieba',
    version: '2.0.1',
    main: 'index.js',
    types: 'index.d.ts',
  },
  null,
  2,
)}\n`;
const jiebaPackageArtifact = requireArtifact(JIEBA_PACKAGE_SOURCE.targetRelative);
if (
  Buffer.byteLength(jiebaPackageMetadata) !== jiebaPackageArtifact.byteLength ||
  createHash('sha256').update(jiebaPackageMetadata).digest('hex') !== jiebaPackageArtifact.sha256
) {
  throw new Error('Generated Jieba package metadata does not match the pinned manifest');
}
const jiebaPackageTargetPath = resolve(resourceRoot, JIEBA_PACKAGE_SOURCE.targetRelative);
mkdirSync(dirname(jiebaPackageTargetPath), { recursive: true });
writeFileSync(jiebaPackageTargetPath, jiebaPackageMetadata);

for (const copy of SANITIZED_LOCAL_COPIES) {
  const sourcePath = resolve(workspaceRoot, copy.sourceRelative);
  const source = readFileSync(sourcePath);
  if (
    source.byteLength !== copy.sourceByteLength ||
    createHash('sha256').update(source).digest('hex') !== copy.sourceSha256
  ) {
    throw new Error(`Installed dependency resource does not match the pinned source: ${copy.sourceRelative}`);
  }
  const sourceText = source.toString('utf8');
  const occurrences = sourceText.split(embeddedBuildPath).length - 1;
  if (occurrences !== 1) {
    throw new Error(`Expected one virtual build path in pinned dependency resource: ${copy.sourceRelative}`);
  }
  const prepared = sourceText.replace(embeddedBuildPath, '<home>/web_user');
  const artifact = requireArtifact(copy.targetRelative);
  if (
    Buffer.byteLength(prepared) !== artifact.byteLength ||
    createHash('sha256').update(prepared).digest('hex') !== artifact.sha256
  ) {
    throw new Error(`Sanitized dependency resource does not match the pinned manifest: ${copy.targetRelative}`);
  }
  const targetPath = resolve(resourceRoot, copy.targetRelative);
  mkdirSync(dirname(targetPath), { recursive: true });
  writeFileSync(targetPath, prepared);
}

const transformersRuntimePath = resolve(resourceRoot, 'runtime/transformers.web.mjs');
const transformersRuntimeArtifact = requireArtifact('runtime/transformers.web.mjs');
const transformersSource = readFileSync(
  resolve(workspaceRoot, 'node_modules/@huggingface/transformers/dist/transformers.web.js'),
  'utf8',
);
const transformersRuntime = transformersSource
  .replace('"onnxruntime-web/webgpu"', '"./ort.webgpu.bundle.min.mjs"')
  .replace('"onnxruntime-common"', '"./ort.webgpu.bundle.min.mjs"');
if (
  Buffer.byteLength(transformersRuntime) !== transformersRuntimeArtifact.byteLength ||
  createHash('sha256').update(transformersRuntime).digest('hex') !== transformersRuntimeArtifact.sha256
) {
  throw new Error('Prepared Transformers.js local runtime does not match the pinned manifest');
}
mkdirSync(dirname(transformersRuntimePath), { recursive: true });
writeFileSync(transformersRuntimePath, transformersRuntime);

for (const nativePackage of NATIVE_PACKAGES) {
  const targetRelative = `jieba/node_modules/@node-rs/${nativePackage.packageName}/${nativePackage.fileName}`;
  const artifact = requireArtifact(targetRelative);
  const targetPath = resolve(resourceRoot, targetRelative);
  if (!isValidArtifact(targetPath, artifact.byteLength, artifact.sha256)) {
    const temporaryDirectory = mkdtempSync(resolve(tmpdir(), 'agent-collab-search-native-'));
    try {
      const archivePath = resolve(temporaryDirectory, 'package.tgz');
      downloadFile(nativePackage.tarball, archivePath);
      const archive = readFileSync(archivePath);
      const archiveHash = createHash('sha512').update(archive).digest('hex');
      if (archiveHash !== nativePackage.sha512) {
        throw new Error(`Native package archive hash mismatch: ${nativePackage.packageName}`);
      }
      writeFileSync(archivePath, archive);
      const extract = Bun.spawnSync(['/usr/bin/tar', '-xzf', archivePath, '-C', temporaryDirectory], {
        stdout: 'inherit',
        stderr: 'inherit',
      });
      if (extract.exitCode !== 0) {
        throw new Error(`Failed to extract ${nativePackage.packageName} (exit=${extract.exitCode})`);
      }
      const extractedPath = resolve(temporaryDirectory, 'package', nativePackage.fileName);
      if (!isValidArtifact(extractedPath, artifact.byteLength, artifact.sha256)) {
        throw new Error(`Native package artifact mismatch: ${nativePackage.packageName}`);
      }
      mkdirSync(dirname(targetPath), { recursive: true });
      copyFileSync(extractedPath, targetPath);
    } finally {
      rmSync(temporaryDirectory, { recursive: true, force: true });
    }
  }
  const packageJsonPath = resolve(dirname(targetPath), 'package.json');
  const packageJsonArtifact = requireArtifact(`jieba/node_modules/@node-rs/${nativePackage.packageName}/package.json`);
  const packageJson = `${JSON.stringify(
    {
      name: `@node-rs/${nativePackage.packageName}`,
      version: '2.0.1',
      main: nativePackage.fileName,
    },
    null,
    2,
  )}\n`;
  if (
    Buffer.byteLength(packageJson) !== packageJsonArtifact.byteLength ||
    createHash('sha256').update(packageJson).digest('hex') !== packageJsonArtifact.sha256
  ) {
    throw new Error(`Native package metadata does not match the pinned manifest: ${nativePackage.packageName}`);
  }
  writeFileSync(packageJsonPath, packageJson);
}

assertAdvancedSearchResources(resourceRoot);
console.info(JSON.stringify({ event: 'advanced_search_resources_prepared', resourceRoot }));

function requireArtifact(path: string) {
  const artifact = ADVANCED_SEARCH_RESOURCE_ARTIFACTS.find((candidate) => candidate.path === path);
  if (artifact === undefined) throw new Error(`Missing advanced search resource manifest entry: ${path}`);
  return artifact;
}

function isValidArtifact(path: string, byteLength: number, sha256: string): boolean {
  if (!existsSync(path)) return false;
  const contents = readFileSync(path);
  return contents.byteLength === byteLength && createHash('sha256').update(contents).digest('hex') === sha256;
}

async function downloadVerified(url: string, targetPath: string, byteLength: number, sha256: string): Promise<void> {
  mkdirSync(dirname(targetPath), { recursive: true });
  const temporaryPath = `${targetPath}.tmp-${process.pid}`;
  try {
    downloadFile(url, temporaryPath);
    const contents = readFileSync(temporaryPath);
    if (contents.byteLength !== byteLength || createHash('sha256').update(contents).digest('hex') !== sha256) {
      throw new Error(`Downloaded advanced search resource failed integrity verification: ${targetPath}`);
    }
    renameSync(temporaryPath, targetPath);
  } finally {
    rmSync(temporaryPath, { force: true });
  }
}

function downloadFile(url: string, targetPath: string): void {
  const download = Bun.spawnSync(
    [
      '/usr/bin/curl',
      '--fail',
      '--location',
      '--retry',
      '5',
      '--retry-all-errors',
      '--connect-timeout',
      '15',
      '--output',
      targetPath,
      url,
    ],
    { stdout: 'inherit', stderr: 'inherit' },
  );
  if (download.exitCode !== 0) {
    throw new Error(`Failed to download pinned advanced search resource (exit=${download.exitCode})`);
  }
}
