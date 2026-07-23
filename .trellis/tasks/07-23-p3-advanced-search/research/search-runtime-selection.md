# P3 进阶检索运行时与选型证据

## 结论

P3 使用“Jieba 预分词 + SQLite FTS5 BM25 + 本地 BGE 512 维 exact cosine + 等权 RRF”。不依赖 sqlite-vec，不允许联网下载模型；native/WASM/model 资源必须先通过真实 sidecar 与 packaged Electron POC。

## 当前仓库与运行时证据

- `packages/server/src/db/schema.ts:148` 当前最后迁移是 `009_entry_search_documents`；P2 六字段 projection 不能被 013 覆盖。
- `packages/server/src/db/search-repository.ts:45` 当前 GET 使用六列 `instr` contains，并按 created time/id 分页。它是兼容基线，不是 advanced failure fallback。
- 使用仓库锁定的 Bun `1.2.19` 实测 `PRAGMA compile_options`：`ENABLE_FTS5=1` 且 `OMIT_LOAD_EXTENSION=1`。所以可以创建 FTS5 virtual table，但不能假设生产连接能加载 sqlite-vec/custom tokenizer。
- `packages/server/scripts/build-sidecar.ts:13` 当前只 bundle JS 并复制 Bun runtime；`packages/desktop/forge.config.ts:29` 也只打包 runtime/entrypoint。native Jieba、Transformers.js WASM 与模型目录必须新增明确资源清单。

## 中文词法分词

SQLite FTS5 官方文档说明：

- 内建 tokenizer 只有 unicode61、ascii、porter、trigram。
- unicode61 把连续一个或多个 Unicode letter/number 视为同一 token；连续中文文本没有词语边界时会成为长 token。
- custom tokenizer 需要通过 FTS5 C API 注册；当前 Bun SQLite 的 `OMIT_LOAD_EXTENSION` 使动态 extension 路线不可依赖。

来源：https://www.sqlite.org/fts5.html

选择 `@node-rs/jieba@2.0.1`：

- 官方仓库说明它是 jieba-rs 的预编译 N-API binding，提供默认 dictionary 与 precise cut。
- npm registry 当前 latest 为 `2.0.1`，MIT；平台包包含 macOS arm64/x64、Linux 与 Windows artifact。
- Bun 官方说明实现约 95% Node-API，多数 addon 可直接工作；这只是候选依据，不能替代本项目 bundle/package POC。

来源：

- https://github.com/napi-rs/node-rs/tree/main/packages/jieba
- https://raw.githubusercontent.com/napi-rs/node-rs/main/packages/jieba/package.json
- https://bun.sh/docs/runtime/node-api

选择方式：应用层对索引与 query 使用同一个固定 Jieba/dict 预分词器，把 token 用单空格写入 FTS5 unicode61。这样不需要 SQLite loadable tokenizer，并能把 tokenizer package/dictionary hash 纳入 index config。

## 本地向量模型

选择 `Xenova/bge-small-zh-v1.5`：

- BAAI model card：MIT，Chinese BGE small v1.5 为 512 维，max sequence length 512；retrieval query 推荐加入 `为这个句子生成表示以用于检索相关文章：`，document 不加 instruction；使用 CLS pooling 与 L2 normalization。
- Transformers.js 转换仓库提供 ONNX weights，可用 `feature-extraction` pipeline。
- 固定转换仓库 commit：`75c43b069aac4d136ba6bc1122f995fedcfd2781`。
- 固定 `onnx/model_quantized.onnx`：24,010,842 bytes，LFS SHA-256 `15b717c382bcb518ba457b93ea6850ede7f4f1cd8937454aa06972366cd19bcc`。float model 约 94.9 MB，quantized model 约 24.0 MB。

来源：

- https://huggingface.co/BAAI/bge-small-zh-v1.5
- https://huggingface.co/Xenova/bge-small-zh-v1.5
- https://huggingface.co/Xenova/bge-small-zh-v1.5/blob/main/onnx/model.onnx

Runtime 固定 `@huggingface/transformers@4.2.0`。官方文档支持 `env.localModelPath`、`env.allowRemoteModels=false` 与本地 WASM path，因此 production 必须把 model/tokenizer/WASM 都作为应用资源，而不是依赖 Hub/cache/CDN。

来源：https://huggingface.co/docs/transformers.js/main/en/custom_usage

## 分块与存储选择

- Header 最多 96 model tokens：title、author、Feed title、Tag names。
- Effective body 使用 384-token window、64-token overlap；加 special tokens 后仍低于模型 512 上限。
- 每个 chunk 输出 512-d L2 normalized Float32，little-endian BLOB 固定 2048 bytes。
- Repository exact scan 当前 generation 的全部 chunk，Entry 取 max cosine。P3 不设置 ANN/top-k candidate cap。

分块参数是本项目可复现合同，不是模型官方默认。任何修改都会改变 config hash 并触发全量新 generation。

## 为什么不使用 sqlite-vec

sqlite-vec 官方仓库当前版本为 `0.1.9`，明确标注 pre-v1、可能 breaking，并以 SQLite loadable extension/各平台二进制包工作。当前 Bun SQLite 明确 `OMIT_LOAD_EXTENSION`，所以不能把它当成已可用能力。

来源：https://github.com/asg017/sqlite-vec

本任务改用普通 SQLite BLOB + 应用层 exact cosine。若未来 Bun runtime 或打包链提供经过真实验证的静态 extension，再单独规划 ANN migration；当前不得探测失败后偷偷切换索引路径。

## 混合排序

选择 Reciprocal Rank Fusion，而不直接混合 BM25 与 cosine 的原始分数。原始论文用 rank 而非不同尺度的 score 组合多个检索系统，并引入常数 `k` 抑制异常高排名影响。

本项目固定：

- `k=60`
- lexical weight `1.0`
- semantic weight `1.0`
- 完整候选 union

来源：

- https://research.google/pubs/reciprocal-rank-fusion-outperforms-condorcet-and-individual-rank-learning-methods/
- https://cormack.uwaterloo.ca/cormacksigir09-rrf.pdf

## 实施前必须通过的依赖门

| Dependency | 必须证明 | 失败行为 |
| --- | --- | --- |
| `@node-rs/jieba@2.0.1` | Bun dev、bundle 后 native resolution、macOS arm64/x64 packaged resource、固定 dict hash | lexical unavailable；停止业务实现 |
| `@huggingface/transformers@4.2.0` | local WASM backend、bundle/package、无 CDN/cache、CLS/L2/512-d golden fixture | semantic unavailable；停止业务实现 |
| BGE quantized resources | commit/hash/size、license notice、真实 app resources、坏/缺文件 | semantic unavailable，绝不下载 |
| Sidecar packaging | 收窄 PATH、清空 cache、禁网启动、Jieba+embedding POC | dependency gate 失败 |
| SQLite FTS5 | migration/real file/reopen/FTS query | lexical unavailable；不退回 contains |

Firecrawl CLI 检索在本机因未认证只返回登录提示，没有产生研究结果；以上外部事实改由 SQLite、Bun、Hugging Face、node-rs、sqlite-vec 与论文官方页面核对。
