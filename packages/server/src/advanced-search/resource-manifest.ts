import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  ADVANCED_SEARCH_BODY_TOKEN_LIMIT,
  ADVANCED_SEARCH_BODY_TOKEN_OVERLAP,
  ADVANCED_SEARCH_CONFIG_HASH,
  ADVANCED_SEARCH_EXCERPT_CODE_POINT_LIMIT,
  ADVANCED_SEARCH_HEADER_TOKEN_LIMIT,
  ADVANCED_SEARCH_LEXICAL_WEIGHTS,
  ADVANCED_SEARCH_MODEL_DIMENSION,
  ADVANCED_SEARCH_MODEL_FILE,
  ADVANCED_SEARCH_MODEL_ID,
  ADVANCED_SEARCH_MODEL_REVISION,
  ADVANCED_SEARCH_QUERY_INSTRUCTION,
  ADVANCED_SEARCH_RRF_K,
  ADVANCED_SEARCH_TOKENIZER_VERSION,
  ADVANCED_SEARCH_TRANSFORMERS_VERSION,
} from './constants';

export type AdvancedSearchResourceArtifact = {
  path: string;
  byteLength: number;
  sha256: string;
};

export const ADVANCED_SEARCH_RESOURCE_ARTIFACTS: readonly AdvancedSearchResourceArtifact[] = [
  {
    path: 'model/config.json',
    byteLength: 716,
    sha256: 'd4193ead3a810fd694fa8a31d7fc72fbaebc0668b603e398734bf2f6538ff42f',
  },
  {
    path: 'model/quantize_config.json',
    byteLength: 674,
    sha256: '2cc488b20fa05fe86aba2fdc2be44d24827e11e2b7c7a0753d1427da6797b46f',
  },
  {
    path: 'model/special_tokens_map.json',
    byteLength: 125,
    sha256: 'b6d346be366a7d1d48332dbc9fdf3bf8960b5d879522b7799ddba59e76237ee3',
  },
  {
    path: 'model/tokenizer.json',
    byteLength: 439_125,
    sha256: '48cea5d44424912a6fd1ea647bf4fe50b55ab8b1e5879c3275f80e339e8fae26',
  },
  {
    path: 'model/tokenizer_config.json',
    byteLength: 367,
    sha256: 'e6f3b96db926a37d4039995fbf5ad17de158dfb8f6343d607e4dbaad18d75f5a',
  },
  {
    path: 'model/vocab.txt',
    byteLength: 109_540,
    sha256: '45bbac6b341c319adc98a532532882e91a9cefc0329aa57bac9ae761c27b291c',
  },
  {
    path: `model/${ADVANCED_SEARCH_MODEL_FILE}`,
    byteLength: 24_010_842,
    sha256: '15b717c382bcb518ba457b93ea6850ede7f4f1cd8937454aa06972366cd19bcc',
  },
  {
    path: 'model/README.md',
    byteLength: 1_057,
    sha256: 'cb22054df1a98f7ee9d5b281d023e67c27cc316e1733baf03fc994d95c3048ab',
  },
  {
    path: 'wasm/ort-wasm-simd-threaded.asyncify.mjs',
    byteLength: 47_390,
    sha256: '0cac797ae18586c569da67e61bca442b3e49f85b17b8d8594fee5751014021db',
  },
  {
    path: 'wasm/ort-wasm-simd-threaded.asyncify.wasm',
    byteLength: 23_567_050,
    sha256: 'e0c0c6d3e73d43b8a249972f8358f845b08cc16fec3c80efafdf8bed40366786',
  },
  {
    path: 'runtime/ort.webgpu.bundle.min.mjs',
    byteLength: 112_902,
    sha256: '2909b58acb28e163eefaa20f45712493b8e3255355ae164ae1d031604706d730',
  },
  {
    path: 'runtime/transformers.web.mjs',
    byteLength: 1_099_123,
    sha256: '0e8a8b69a0aa5f8a883e9f8e1ee83bee32292f84866de71ee78080b199060a89',
  },
  {
    path: 'jieba/node_modules/@node-rs/jieba/index.js',
    byteLength: 9_062,
    sha256: 'e4ea9c09fbedf6db37a961d13e204c5e96b2528b114681cdf687f7cca9bd877e',
  },
  {
    path: 'jieba/node_modules/@node-rs/jieba/index.d.ts',
    byteLength: 3_987,
    sha256: '80e74d6f84cc360463ec864f20e1de08cbb09213b8b50c5f559eb6d3191f500f',
  },
  {
    path: 'jieba/node_modules/@node-rs/jieba/dict.js',
    byteLength: 191,
    sha256: '270bbe931af1ee40e6bf827ef771fe02cc752c285a45761d0d5c4dcbaa9f5d0f',
  },
  {
    path: 'jieba/node_modules/@node-rs/jieba/dict.d.ts',
    byteLength: 59,
    sha256: 'cb6e3073913110f2e564eb1b926a196a5ce6133104e82d21c0b096549ac56d63',
  },
  {
    path: 'jieba/node_modules/@node-rs/jieba/dict.txt',
    byteLength: 5_071_568,
    sha256: 'dd45e397a1456ecdc3c358bfa2a777893cce3582c80a8750a96d572ade939b54',
  },
  {
    path: 'jieba/node_modules/@node-rs/jieba/idf.txt',
    byteLength: 6_200_606,
    sha256: 'a6522bb1d42b960185781e79c6b91cdcd293b2b2aaba0254d49e360023c4261e',
  },
  {
    path: 'jieba/node_modules/@node-rs/jieba/package.json',
    byteLength: 100,
    sha256: '067bad277c571e568fb9ff9fbaec41f1fc8bbdac990e945439072e6faa04e932',
  },
  {
    path: 'jieba/node_modules/@node-rs/jieba-darwin-arm64/jieba.darwin-arm64.node',
    byteLength: 2_687_304,
    sha256: '1a5fd4247abd459ff7a8dc039de577151130a9e238af95cd00d5454c763b5b72',
  },
  {
    path: 'jieba/node_modules/@node-rs/jieba-darwin-arm64/package.json',
    byteLength: 103,
    sha256: 'a66b412a3dd4602c2b656d823b50b541589c6e1eb72c4d9a26245a1f71d4246f',
  },
  {
    path: 'jieba/node_modules/@node-rs/jieba-darwin-x64/jieba.darwin-x64.node',
    byteLength: 2_818_120,
    sha256: '1419bc78a827f4ef2663bd11789285f5fb5c918c1685986353aa08c3c7950537',
  },
  {
    path: 'jieba/node_modules/@node-rs/jieba-darwin-x64/package.json',
    byteLength: 99,
    sha256: 'c484733e4cff6a4ef91480e16b68e1627291b5880188baa9b792dce119fea0a4',
  },
  {
    path: 'licenses/bge-MIT.txt',
    byteLength: 1_065,
    sha256: '587a673933425dbc36ec61268d3b954051b2d3ef3c9b322ede357976055ffdd5',
  },
  {
    path: 'licenses/jieba-MIT.txt',
    byteLength: 1_074,
    sha256: 'c748f2e7f93fadae76fcb1ccf6b4199e2a4013611871b5fa61000d11a50011c7',
  },
  {
    path: 'licenses/transformers-Apache-2.0.txt',
    byteLength: 11_358,
    sha256: 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30',
  },
] as const;

export const ADVANCED_SEARCH_CONFIG_IDENTITY = Object.freeze({
  modelId: ADVANCED_SEARCH_MODEL_ID,
  modelRevision: ADVANCED_SEARCH_MODEL_REVISION,
  modelFile: ADVANCED_SEARCH_MODEL_FILE,
  modelDimension: ADVANCED_SEARCH_MODEL_DIMENSION,
  queryInstruction: ADVANCED_SEARCH_QUERY_INSTRUCTION,
  tokenizerVersion: ADVANCED_SEARCH_TOKENIZER_VERSION,
  transformersVersion: ADVANCED_SEARCH_TRANSFORMERS_VERSION,
  chunking: {
    headerTokenLimit: ADVANCED_SEARCH_HEADER_TOKEN_LIMIT,
    bodyTokenLimit: ADVANCED_SEARCH_BODY_TOKEN_LIMIT,
    bodyTokenOverlap: ADVANCED_SEARCH_BODY_TOKEN_OVERLAP,
    excerptCodePointLimit: ADVANCED_SEARCH_EXCERPT_CODE_POINT_LIMIT,
  },
  ranking: {
    rrfK: ADVANCED_SEARCH_RRF_K,
    lexicalWeights: ADVANCED_SEARCH_LEXICAL_WEIGHTS,
  },
  artifacts: ADVANCED_SEARCH_RESOURCE_ARTIFACTS.map(({ path, byteLength, sha256 }) => ({
    path,
    byteLength,
    sha256,
  })),
});

export function assertAdvancedSearchResources(resourceRoot: string): void {
  assertAdvancedSearchConfigIdentity();
  assertResourceArtifacts(resourceRoot, ADVANCED_SEARCH_RESOURCE_ARTIFACTS);
}

export function assertAdvancedSearchJiebaResources(resourceRoot: string): void {
  assertAdvancedSearchConfigIdentity();
  assertResourceArtifacts(
    resourceRoot,
    ADVANCED_SEARCH_RESOURCE_ARTIFACTS.filter((artifact) => artifact.path.startsWith('jieba/')),
  );
}

export function assertAdvancedSearchSemanticResources(resourceRoot: string): void {
  assertAdvancedSearchConfigIdentity();
  assertResourceArtifacts(
    resourceRoot,
    ADVANCED_SEARCH_RESOURCE_ARTIFACTS.filter(
      (artifact) => !artifact.path.startsWith('jieba/') && artifact.path !== 'licenses/jieba-MIT.txt',
    ),
  );
}

export function assertAdvancedSearchConfigIdentity(): void {
  const digest = createHash('sha256').update(JSON.stringify(ADVANCED_SEARCH_CONFIG_IDENTITY)).digest('hex');
  if (digest !== ADVANCED_SEARCH_CONFIG_HASH) {
    throw new AdvancedSearchResourceError('Advanced search config hash does not match its canonical identity');
  }
}

export class AdvancedSearchResourceError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'AdvancedSearchResourceError';
  }
}

function assertResourceArtifacts(resourceRoot: string, artifacts: readonly AdvancedSearchResourceArtifact[]): void {
  for (const artifact of artifacts) {
    const artifactPath = resolve(resourceRoot, artifact.path);
    let stat;
    try {
      stat = statSync(artifactPath);
    } catch (error) {
      throw new AdvancedSearchResourceError(`Advanced search resource is unavailable: ${artifact.path}`, {
        cause: error,
      });
    }
    if (!stat.isFile() || stat.size !== artifact.byteLength) {
      throw new AdvancedSearchResourceError(`Advanced search resource size mismatch: ${artifact.path}`);
    }
    let digest;
    try {
      digest = createHash('sha256').update(readFileSync(artifactPath)).digest('hex');
    } catch (error) {
      throw new AdvancedSearchResourceError(`Advanced search resource is unreadable: ${artifact.path}`, {
        cause: error,
      });
    }
    if (digest !== artifact.sha256) {
      throw new AdvancedSearchResourceError(`Advanced search resource hash mismatch: ${artifact.path}`);
    }
  }
}
