import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { ADVANCED_SEARCH_MODEL_DIMENSION, ADVANCED_SEARCH_QUERY_INSTRUCTION } from './constants';
import { AdvancedSearchResourceError, assertAdvancedSearchSemanticResources } from './resource-manifest';

type FeatureExtractionOutput = {
  data: Float32Array;
  dims: number[];
};

type FeatureExtractor = (
  input: string,
  options: { pooling: 'cls'; normalize: true },
) => Promise<FeatureExtractionOutput>;

export type LocalEmbeddingRuntime = {
  embedDocument: (text: string) => Promise<Float32Array>;
  embedQuery: (text: string) => Promise<Float32Array>;
  tokenize: (text: string) => number[];
  decode: (tokenIds: number[]) => string;
  networkRequestCount: () => number;
};

let transformersModulePromise: Promise<typeof import('@huggingface/transformers')> | undefined;

export async function createLocalEmbeddingRuntime(resourceRoot: string): Promise<LocalEmbeddingRuntime> {
  assertAdvancedSearchSemanticResources(resourceRoot);
  let transformers: typeof import('@huggingface/transformers');
  try {
    transformers = await loadWasmTransformers(resourceRoot);
  } catch (error) {
    throw new AdvancedSearchResourceError('Advanced search semantic runtime is unavailable', { cause: error });
  }
  const { AutoTokenizer, env, pipeline } = transformers;
  const wasmDirectory = resolve(resourceRoot, 'wasm');
  const wasmBackend = env.backends.onnx.wasm;
  if (wasmBackend === undefined) {
    throw new AdvancedSearchResourceError('Transformers.js did not expose the required local WASM backend');
  }
  let networkRequests = 0;

  env.allowLocalModels = true;
  env.allowRemoteModels = false;
  env.useFS = false;
  env.useFSCache = false;
  env.useBrowserCache = false;
  env.useCustomCache = false;
  env.useWasmCache = false;
  wasmBackend.numThreads = 1;
  wasmBackend.proxy = false;
  wasmBackend.wasmPaths = {
    mjs: pathToFileURL(resolve(wasmDirectory, 'ort-wasm-simd-threaded.asyncify.mjs')).href,
    wasm: pathToFileURL(resolve(wasmDirectory, 'ort-wasm-simd-threaded.asyncify.wasm')).href,
  };
  env.fetch = async (input) => {
    const target = String(input);
    if (/^https?:/iu.test(target)) {
      networkRequests += 1;
      throw new Error('Advanced search model runtime forbids network access');
    }
    const file = Bun.file(target.startsWith('file:') ? new URL(target) : target);
    const exists = await file.exists();
    return new Response(exists ? file : null, {
      status: exists ? 200 : 404,
      headers: exists ? { 'content-length': String(file.size) } : undefined,
    });
  };

  const modelDirectory = resolve(resourceRoot, 'model');
  let tokenizer: Awaited<ReturnType<typeof AutoTokenizer.from_pretrained>>;
  let extractor: FeatureExtractor;
  try {
    tokenizer = await AutoTokenizer.from_pretrained(modelDirectory, {
      local_files_only: true,
    });
    extractor = (await pipeline('feature-extraction', modelDirectory, {
      dtype: 'q8',
      device: 'wasm',
    })) as FeatureExtractor;
  } catch (error) {
    throw new AdvancedSearchResourceError('Advanced search local model runtime is unavailable', { cause: error });
  }

  const embed = async (text: string): Promise<Float32Array> => {
    const output = await extractor(text, { pooling: 'cls', normalize: true });
    if (
      output.dims.length !== 2 ||
      output.dims[0] !== 1 ||
      output.dims[1] !== ADVANCED_SEARCH_MODEL_DIMENSION ||
      output.data.length !== ADVANCED_SEARCH_MODEL_DIMENSION
    ) {
      throw new Error(`Advanced search model returned an invalid embedding dimension: ${output.data.length}`);
    }
    const vector = new Float32Array(output.data);
    let squaredNorm = 0;
    for (const value of vector) {
      if (!Number.isFinite(value)) throw new Error('Advanced search model returned a non-finite embedding');
      squaredNorm += value * value;
    }
    const norm = Math.sqrt(squaredNorm);
    if (Math.abs(norm - 1) > 1e-4) {
      throw new Error(`Advanced search model returned a non-normalized embedding: ${norm}`);
    }
    return vector;
  };

  return {
    embedDocument: embed,
    embedQuery: (text) => embed(`${ADVANCED_SEARCH_QUERY_INSTRUCTION}${text}`),
    tokenize: (text) => tokenizer.encode(text, { add_special_tokens: false }),
    decode: (tokenIds) =>
      tokenIds.length === 0
        ? ''
        : tokenizer.decode(tokenIds, {
            skip_special_tokens: true,
            clean_up_tokenization_spaces: true,
          }),
    networkRequestCount: () => networkRequests,
  };
}

export function embeddingToBlob(vector: Float32Array): Uint8Array {
  if (vector.length !== ADVANCED_SEARCH_MODEL_DIMENSION) {
    throw new Error(`Advanced search embedding dimension mismatch: ${vector.length}`);
  }
  const bytes = new Uint8Array(vector.length * Float32Array.BYTES_PER_ELEMENT);
  const view = new DataView(bytes.buffer);
  let squaredNorm = 0;
  for (const [index, value] of vector.entries()) {
    if (!Number.isFinite(value)) throw new Error('Advanced search embedding contains a non-finite value');
    view.setFloat32(index * Float32Array.BYTES_PER_ELEMENT, value, true);
    squaredNorm += value * value;
  }
  if (Math.abs(Math.sqrt(squaredNorm) - 1) > 1e-4) {
    throw new Error('Advanced search embedding is not L2-normalized');
  }
  return bytes;
}

export function embeddingFromBlob(blob: Uint8Array): Float32Array {
  if (blob.byteLength !== ADVANCED_SEARCH_MODEL_DIMENSION * Float32Array.BYTES_PER_ELEMENT) {
    throw new Error(`Advanced search embedding BLOB length mismatch: ${blob.byteLength}`);
  }
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
  const vector = new Float32Array(ADVANCED_SEARCH_MODEL_DIMENSION);
  for (let index = 0; index < vector.length; index += 1) {
    const value = view.getFloat32(index * Float32Array.BYTES_PER_ELEMENT, true);
    if (!Number.isFinite(value)) throw new Error('Advanced search embedding BLOB contains a non-finite value');
    vector[index] = value;
  }
  return vector;
}

export function exactCosineSimilarity(left: Float32Array, right: Float32Array): number {
  if (left.length !== ADVANCED_SEARCH_MODEL_DIMENSION || right.length !== ADVANCED_SEARCH_MODEL_DIMENSION) {
    throw new Error('Advanced search cosine input dimension mismatch');
  }
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let index = 0; index < left.length; index += 1) {
    const leftValue = left[index]!;
    const rightValue = right[index]!;
    if (!Number.isFinite(leftValue) || !Number.isFinite(rightValue)) {
      throw new Error('Advanced search cosine input contains a non-finite value');
    }
    dot += leftValue * rightValue;
    leftNorm += leftValue * leftValue;
    rightNorm += rightValue * rightValue;
  }
  if (leftNorm === 0 || rightNorm === 0) throw new Error('Advanced search cosine input has zero norm');
  return dot / Math.sqrt(leftNorm * rightNorm);
}

export function stableEmbeddingHash(vector: Float32Array): string {
  return createHash('sha256').update(embeddingToBlob(vector)).digest('hex');
}

async function loadWasmTransformers(resourceRoot: string): Promise<typeof import('@huggingface/transformers')> {
  transformersModulePromise ??= (async () => {
    const onnxRuntime = (await import(
      pathToFileURL(resolve(resourceRoot, 'runtime/ort.webgpu.bundle.min.mjs')).href
    )) as {
      env: {
        wasm: {
          numThreads: number;
          proxy: boolean;
          wasmPaths:
            | string
            | {
                mjs: string;
                wasm: string;
              };
        };
      };
    };
    onnxRuntime.env.wasm.numThreads = 1;
    onnxRuntime.env.wasm.proxy = false;
    onnxRuntime.env.wasm.wasmPaths = {
      mjs: pathToFileURL(resolve(resourceRoot, 'wasm/ort-wasm-simd-threaded.asyncify.mjs')).href,
      wasm: pathToFileURL(resolve(resourceRoot, 'wasm/ort-wasm-simd-threaded.asyncify.wasm')).href,
    };
    const previousRelease = process.release;
    try {
      Object.defineProperty(process, 'release', {
        configurable: true,
        enumerable: true,
        writable: true,
        value: { ...previousRelease, name: 'browser' },
      });
      return (await import(
        pathToFileURL(resolve(resourceRoot, 'runtime/transformers.web.mjs')).href
      )) as typeof import('@huggingface/transformers');
    } finally {
      Object.defineProperty(process, 'release', {
        configurable: true,
        enumerable: true,
        writable: true,
        value: previousRelease,
      });
    }
  })();
  return transformersModulePromise;
}
