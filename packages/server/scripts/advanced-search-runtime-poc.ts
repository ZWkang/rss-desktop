import { resolve } from 'node:path';

import { Database } from 'bun:sqlite';

import { createLocalEmbeddingRuntime } from '../src/advanced-search/embedding-runtime';
import { createLocalJiebaTokenizer } from '../src/advanced-search/lexical-tokenizer';
import { assertAdvancedSearchResources } from '../src/advanced-search/resource-manifest';

const resourceRoot = process.env.SEARCH_RESOURCES_PATH ?? resolve(import.meta.dir, '../resources/advanced-search');
assertAdvancedSearchResources(resourceRoot);

const database = new Database(':memory:');
const compileOptions = database
  .query<{ compile_options: string }, []>('PRAGMA compile_options')
  .all()
  .map((row) => row.compile_options);
if (!compileOptions.includes('ENABLE_FTS5') || !compileOptions.includes('OMIT_LOAD_EXTENSION')) {
  throw new Error('The bundled SQLite runtime does not expose the required FTS5/no-extension boundary');
}
database.run(`CREATE VIRTUAL TABLE runtime_poc USING fts5(body, tokenize='unicode61 remove_diacritics 2')`);
database.query('INSERT INTO runtime_poc(body) VALUES (?)').run('南京市 长江大桥 agent 2026');
if (
  database
    .query<{ count: number }, string>('SELECT COUNT(*) AS count FROM runtime_poc WHERE body MATCH ?')
    .get('长江大桥')?.count !== 1
) {
  throw new Error('FTS5 runtime POC did not return the indexed Chinese token');
}
database.close();

const tokenizer = createLocalJiebaTokenizer(resourceRoot);
const tokens = tokenizer.tokenize('南京市长江大桥 Agent 2026');
if (JSON.stringify(tokens) !== JSON.stringify(['南京市', '长江大桥', 'agent', '2026'])) {
  throw new Error(`Jieba runtime POC produced unexpected tokens: ${JSON.stringify(tokens)}`);
}

const embeddingRuntime = await createLocalEmbeddingRuntime(resourceRoot);
const first = await embeddingRuntime.embedQuery('本地优先 RSS 阅读器');
const second = await embeddingRuntime.embedQuery('本地优先 RSS 阅读器');
if (first.length !== 512 || second.length !== 512) {
  throw new Error(`BGE runtime POC returned an invalid dimension: ${first.length}`);
}
if (!first.every((value, index) => Object.is(value, second[index]))) {
  throw new Error('BGE runtime POC is not byte-stable for the golden input');
}
if (embeddingRuntime.networkRequestCount() !== 0) {
  throw new Error('BGE runtime POC attempted a network request');
}

console.info(
  JSON.stringify({
    event: 'advanced_search_runtime_poc_passed',
    fts5: true,
    jiebaTokens: tokens,
    embeddingDimension: first.length,
    embeddingNetworkRequestCount: embeddingRuntime.networkRequestCount(),
    embeddingHead: Array.from(first.slice(0, 5)),
  }),
);
