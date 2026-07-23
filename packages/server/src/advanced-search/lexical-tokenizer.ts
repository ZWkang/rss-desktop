import { createRequire } from 'node:module';
import { resolve } from 'node:path';

import { ADVANCED_SEARCH_TOKENIZER_VERSION } from './constants';
import { AdvancedSearchResourceError, assertAdvancedSearchJiebaResources } from './resource-manifest';

type JiebaInstance = {
  cut: (text: string, hmm?: boolean) => string[];
};

type JiebaModule = {
  Jieba: {
    withDict: (dict: Uint8Array) => JiebaInstance;
  };
};

type JiebaDictionaryModule = {
  dict: Uint8Array;
};

export type LocalJiebaTokenizer = {
  version: string;
  tokenize: (text: string) => string[];
  toFtsText: (text: string) => string;
};

export function normalizeAdvancedSearchText(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase('und').replace(/\s+/gu, ' ').trim();
}

export function createLocalJiebaTokenizer(resourceRoot: string): LocalJiebaTokenizer {
  assertAdvancedSearchJiebaResources(resourceRoot);
  let jieba: JiebaInstance;
  try {
    const requireFromResource = createRequire(resolve(resourceRoot, 'jieba/node_modules/@node-rs/jieba/package.json'));
    const { Jieba } = requireFromResource('@node-rs/jieba') as JiebaModule;
    const { dict } = requireFromResource('@node-rs/jieba/dict') as JiebaDictionaryModule;
    jieba = Jieba.withDict(dict);
  } catch (error) {
    throw new AdvancedSearchResourceError('Advanced search Jieba runtime is unavailable', { cause: error });
  }

  const tokenize = (text: string): string[] => {
    const normalized = normalizeAdvancedSearchText(text);
    if (normalized.length === 0) return [];
    return jieba
      .cut(normalized, false)
      .map((token) => token.trim())
      .filter((token) => token.length > 0 && /[\p{L}\p{N}]/u.test(token));
  };

  return {
    version: ADVANCED_SEARCH_TOKENIZER_VERSION,
    tokenize,
    toFtsText: (text) => tokenize(text).join(' '),
  };
}
