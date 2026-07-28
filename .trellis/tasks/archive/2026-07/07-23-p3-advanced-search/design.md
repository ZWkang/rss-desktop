# P3 进阶检索设计

## 1. 现有事实与唯一拥有者

- `packages/contracts/src/index.ts:436` 的 `SearchEntriesQuery` 只有 `query/limit/cursor`；`packages/server/src/db/search-repository.ts:45` 对 migration 009 的六列执行 `instr`，并固定按 created time/id 排序。
- `packages/server/src/db/schema.ts:148` 的最后一个迁移是 `009_entry_search_documents`。migration 013 必须等待父任务顺序中的 010/011/012 合入，不能在本分支复制兄弟迁移。
- `packages/server/scripts/build-sidecar.ts:13` 把 server bundle 成单个 Bun JS，再由 Desktop 把 runtime 与 entrypoint 作为 extra resources 打包。Jieba native artifact、Transformers.js WASM 和模型目录不会自动成为现有两个资源的一部分，必须显式纳入打包与验收。
- Contracts 拥有跨 HTTP/IPC 的 `EntryQuery`、`SearchHit`、status/error；Server 拥有 canonicalization、SQLite、分词、embedding、索引 worker 与排序；Desktop 只通过 IPC/action 消费。
- revision/content/tags 是权威输入。Search 只保存派生 manifest/FTS/vector，不修改 current Entry、revision、content snapshot、Tag 或 reading state。

## 2. Version 1 公共契约

### 2.1 `EntryQueryV1`

```ts
type EntryQueryV1 = {
  queryVersion: 1;
  text:
    | {
        value: string;
        retrieval: 'lexical' | 'semantic' | 'hybrid';
      }
    | null;
  filter: EntryFilterNode | null;
  sort:
    | { kind: 'relevance' }
    | { kind: 'created-at'; direction: 'asc' | 'desc' };
  limit: number; // integer 1..100
  cursor?: string;
};

type EntryFilterNode =
  | { type: 'scope'; scope: ReadingScope }
  | { type: 'tags-all'; tagIds: string[] }
  | { type: 'all'; children: EntryFilterNode[] }
  | { type: 'any'; children: EntryFilterNode[] }
  | { type: 'not'; child: EntryFilterNode };
```

约束：

- `text` 与 `filter` 至少一个非空。
- 有 `text` 时 `sort` 必须为 `relevance`；无 `text` 时必须有 `filter`，且 `sort` 必须为 `created-at`。
- `text.value` 执行 NFKC、Unicode 空白折叠和 trim 后非空；retrieval 没有默认值，调用方必须明确选择。
- `tags-all.tagIds` 非空、唯一、code-unit 排序，语义固定为全部 Tag 同时存在。
- `all/any` 至少两个 child。canonicalizer 递归规范化 child、展平同类节点、按稳定 JSON code-unit 排序并拒绝重复；`not` 保留唯一 child。
- `scope` 直接嵌入现有 strict `ReadingScope`。其集合、归档、Feed、递归 Folder 语义只由 ReadingRepository 的公共 predicate 拥有。
- Query AST 不含数据库 row、SQL、模型参数或未来 placeholder。保存搜索可以原样持久化 version 1；规则任务必须额外拒绝 semantic/hybrid，保证规则判断零模型。

### 2.2 `SearchHit`

```ts
type SearchHit = {
  entry: ReadingEntry;
  ranking: {
    overallRank: number;
    score: number | null;
    lexical: {
      rank: number;
      bm25: number;
      matchedFields: SearchField[];
      excerpt: string | null;
    } | null;
    semantic: {
      rank: number;
      cosineSimilarity: number;
      bestChunk: {
        chunkId: string;
        ordinal: number;
        excerpt: string;
      };
    } | null;
  };
  indexedSource: {
    baseRevisionId: string;
    contentSnapshotId: string | null;
    contentKind: 'web' | 'feed-html' | 'feed-text' | 'summary' | 'metadata-only';
    tagIds: string[];
    indexGeneration: string;
  };
  filterTrace: EntryFilterTrace | null;
};
```

`SearchField = title | author | feed-title | summary | body | tags`。`EntryFilterTrace` 严格镜像 AST：

- scope：`{ type, matched, scope }`
- tags-all：`{ type, matched, tagIds, matchedTagIds }`
- all/any：`{ type, matched, children }`
- not：`{ type, matched, child }`

trace 记录真实叶子判断，包括 any/not 下没有决定最终命中的 false 分支；这让保存搜索和规则审计复用同一解释，不需要解析 SQL。excerpt 只来自规范化纯文本；词法片段与最佳 chunk 最多保留 240 个 Unicode code point，这只限制解释载荷，不限制参与检索的内容。

### 2.3 Response、cursor 与 status

POST 成功数据：

```ts
{
  query: EntryQueryV1; // canonical form, cursor omitted
  queryHash: string;
  filterHash: string;
  indexGeneration: string;
  hits: SearchHit[];
  nextCursor: string | null;
}
```

cursor version 1 包含 `queryHash/filterHash/sort/indexGeneration/lastRank/lastEntryId`。每次翻页重新运行同一 generation 的确定性排名，并校验 lastRank 与 lastEntryId；不依赖浮点 boundary continuation。

status：

```ts
type SearchCapabilityStatus = {
  status: 'building' | 'ready' | 'failed' | 'unavailable';
  generation: string | null;
  error: { code: string; message: string; requestId: string } | null;
};

type AdvancedSearchStatus = {
  indexGeneration: string;
  dirtyEntryCount: number;
  lexical: SearchCapabilityStatus;
  semantic: SearchCapabilityStatus;
  hybrid: SearchCapabilityStatus;
};
```

hybrid 只有 lexical 与 semantic 都 ready 且覆盖当前 document revision 时才 ready。

## 3. 当前内容与标签投影

每个 Entry 的 source snapshot 由 Server 一次性读取：

```text
current revision
  → baseRevisionId + current Entry fields
  → current revision 的 effective content
      web snapshot(current extractor 优先)
      > feed contentHtml 的安全可见文本
      > feed contentText
      > feed summary
      > metadata-only
  → current Tag assignments + Tag names
  → reading facts（只参与 filter/result，不进入 embedding）
```

- 网页 snapshot 必须属于同一 Entry 和 current `baseRevisionId`；旧 revision snapshot 不参与。
- manifest 保存 `baseRevisionId/contentSnapshotId/contentKind/sourceHash/tagIds`。`sourceHash` 对规范化六字段、Tag identity/name、分块配置和模型/分词配置做带字段名的稳定序列化后 SHA-256。
- current revision 变化后立即把 Entry 标脏。网页正文尚未为新 revision 成功提取时，索引明确使用该 revision 的 Feed fallback；以后成功 snapshot 再触发新 generation。
- Tag filter 比较 Tag ID；Tag 名同时作为检索文本。assignment 或 Tag rename 会标脏受影响 Entry。

## 4. 词法分词与 FTS5

### 4.1 Runtime

- 固定 `@node-rs/jieba@2.0.1` 与其内置 dictionary；`tokenizerVersion` 包含 package version 和 dict SHA-256。
- `@node-rs/jieba` 是预编译 N-API binding。Bun 文档声明大多数 Node-API extension 可工作，但这不是打包证明；Section 0 POC 必须验证本项目的 Bun 版本、arm64/x64 artifact 与 sidecar bundle。
- 文本规范化为 NFKC、Unicode lowercase、空白折叠。Jieba precise mode 处理 Han span；Latin/number span 保留 unicode61 可识别 token；丢弃仅标点/空白 token。索引与 query 调用同一纯函数。
- 预分词 token 以单空格写入 FTS5，FTS table 仍使用内建 `unicode61 remove_diacritics 2` 解析这些已经有边界的 token。禁止注册/加载 SQLite custom tokenizer。

### 4.2 Columns 与 ranking

FTS 列：`title/author/feed_title/summary/body/tags`，另有 `generation/entry_id` UNINDEXED。固定 BM25 权重依次为：

```text
title=8.0
author=4.0
feed_title=3.0
summary=2.0
body=1.0
tags=2.0
```

BM25 值越小越优。column-specific MATCH/snippet 产生稳定 `matchedFields` 和纯文本 excerpt；用户 query 始终以参数绑定生成 FTS expression，不能把 raw query 当 SQL 或未转义 FTS 语法。

## 5. 向量模型、分块与存储

### 5.1 固定模型

- Runtime：`@huggingface/transformers@4.2.0`，强制本地模型与本地 WASM backend；`allowRemoteModels=false`，model/WASM path 由生产 sidecar 配置显式提供。
- Model：`Xenova/bge-small-zh-v1.5` commit `75c43b069aac4d136ba6bc1122f995fedcfd2781`。
- Artifact：`onnx/model_quantized.onnx`，24,010,842 bytes，SHA-256/LFS oid `15b717c382bcb518ba457b93ea6850ede7f4f1cd8937454aa06972366cd19bcc`；同 revision 的 config/tokenizer/vocab/special-token 文件一并固定。
- Base model 为 MIT；Transformers.js 为 Apache-2.0。资源 license/notice 进入打包检查。
- CLS pooling、512 维、L2 normalization。查询前缀固定为 `为这个句子生成表示以用于检索相关文章：`，document 不加前缀。

### 5.2 分块

使用同一固定 model tokenizer：

1. header 由 title、author、Feed title、Tag names 的带字段标签文本组成，最多 96 model tokens。
2. effective body 按 384 model-token window、64-token overlap（stride 320）切分。
3. 每个输入为 header + body window，并保留模型 special tokens；不足正文时仍建立一个 metadata/summary chunk。
4. chunk ID 对 `entryId/baseRevisionId/contentSnapshotId/ordinal/textHash/modelRevision/chunkConfig` 稳定序列化后 SHA-256。
5. 每个 chunk 保存 ordinal、body token start/end、规范化 text hash 与 embedding；explanation 文本从 source snapshot 按 token range 重建，不把 raw HTML 写入响应。

embedding 存为 little-endian Float32 BLOB，512 维固定 2048 bytes；写入时验证全部值有限、维度、L2 norm 和 model/config identity。当前 Bun SQLite 不能加载扩展，因此 P3 不依赖 sqlite-vec；repository 流式读取当前 generation 的 chunk BLOB，在应用层做 exact cosine，Entry score 取最大 chunk。没有 ANN/top-k candidate cap。

## 6. 混合排序

先在 filter 后的完整 Entry 集合上形成两个排名：

- lexical：有 MATCH 的 Entry，`bm25 ASC`，再 `createdAt DESC/id DESC`。
- semantic：全部过滤后 Entry，`maxChunkCosine DESC`，再 `createdAt DESC/id DESC`。

hybrid 取两个排名的 union，分数为：

```text
score(entry) =
  lexicalPresent ? 1.0 / (60 + lexicalRank) : 0
  + semanticPresent ? 1.0 / (60 + semanticRank) : 0
```

最终按 `score DESC`、lexical rank null-last、semantic rank null-last、`createdAt DESC`、`id DESC`。lexical-only 与 semantic-only 分别按本路 rank，仍用相同稳定破同分。filter-only query 按显式 created-at direction + id 同向排序，ranking score 为 null。

## 7. Migration 013

`013_advanced_search` 追加：

### `entry_search_index_state`

Singleton，保存 `fact_revision/document_revision`、active/target lexical 与 semantic build generation、四种 capability status、config hash、dirty count、最近稳定错误和更新时间。

### `entry_search_dirty_entries`

`entry_id` 主键/FK，保存目标 `document_revision`、reason 与 queued time。Entry 删除级联；reason 只记录稳定枚举，不保存正文。

### `entry_search_index_documents`

主键 `(build_generation, entry_id)`，保存 revision/content/tag binding、content kind、source hash、六个规范化原文列和六个预分词列。原文列用于完整性与 explanation；不含 raw HTML。

### `entry_search_lexical_fts`

独立 FTS5 virtual table，保存 build generation/Entry ID 和六个预分词列。FTS virtual table没有 FK；publish integrity 必须比较 manifest/FTS 双向覆盖、字段 hash 与 orphan。

### `entry_search_embedding_chunks`

主键 `(build_generation, chunk_id)`，唯一 `(build_generation, entry_id, ordinal)`；保存 manifest binding、token range/text hash/model/config identity 和 2048-byte embedding BLOB。

migration 本身不执行模型推理。升级后把全部现有 Entry 加入 dirty，lexical/semantic 状态进入 building；P2 GET 始终可用。013、009、revision、content、tag、reading facts 的真实文件升级和幂等重开必须由测试证明。

## 8. Generation、dirty 与发布

### 8.1 Revision definitions

- `factRevision`：任何影响 query filter/result identity 的事实变化时递增，包括 reading state。
- `documentRevision`：revision/effective content/Feed title/Tag text/assignment/Entry 集合变化时递增，并在同一权威写事务 upsert dirty Entry。
- `buildGeneration`：每次 lexical/semantic build 的单调本地 ID。
- 公开 `indexGeneration`：对 canonical `{ factRevision, documentRevision, activeLexicalBuild, activeSemanticBuild, configHash }` 做 SHA-256 后的 opaque token。

reading-only mutation 只增加 factRevision，立即产生新 indexGeneration 并使旧 cursor 失效，不重建文档。文档 mutation 同时增加两个 revision、进入 building；不得继续把旧 build 当 current success。

### 8.2 Builder

```text
claim target documentRevision
  → 建立新 buildGeneration
  → 从 active generation 复制 sourceHash 未变的 manifest/FTS/chunks
  → 对 dirty 或 fingerprint 不同的 Entry 重做 lexical/semantic
  → 全量校验 current Entry/revision/content/tag 覆盖、sourceHash、FTS、chunk/model
  → 短 transaction 重读 documentRevision
      相同：发布对应 capability generation，清理已覆盖 dirty
      已变化：放弃发布并继续 building
```

lexical 与 semantic 可分别发布；hybrid 要求两者都覆盖当前 documentRevision。首次索引与 source mutation 可由后台 worker自动进入 building；发生 failed 后不自动循环吞错，必须通过 `POST /rebuild` 显式重试。重建只读取本地事实和已打包资源。

## 9. HTTP、IPC 与 Desktop

HTTP：

- `GET /api/reading/search`：P2 原样保留。
- `POST /api/reading/search`：body 为 EntryQueryV1。
- `GET /api/reading/search/status`：返回三种 mode 的 generation/status。
- `POST /api/reading/search/rebuild`：显式开始当前 documentRevision 的 rebuild，返回 status。

Desktop：

- 保留 `reading.searchEntries`；新增 `reading.queryEntries/getSearchStatus/rebuildSearchIndex`。
- P3 搜索 input 仍在现有唯一 Search selection 中；提交时携带显式 mode。切换 mode 是新 query，不是错误 fallback。
- SearchHit row 可展示 title/Feed/时间与一条纯文本 explanation；详细解释可展开 lexical fields、semantic chunk 和 filter trace。
- building 显示进度/status；failed/unavailable 保留稳定 message/request id；只有 failed 提供显式 rebuild。unavailable 的缺资源问题不能用 rebuild 冒充可恢复。
- indexGeneration 变化、新 query、清空、导航切换均递增 UI request version；旧 initial/load-more/status response 失效。
- Search 继续不属于 ReadingScope，不读取/保存位置，不显示 scope command，不自动打开首条。

## 10. Error matrix

| Condition | Result |
| --- | --- |
| EntryQuery/AST/sort/cursor 非法 | `400 INVALID_REQUEST` |
| cursor query/filter/sort 不同 | `400 INVALID_REQUEST` |
| cursor generation 已过期 | `409 SEARCH_CURSOR_STALE` |
| Tag/Feed/Folder scope identity 不存在 | 对应 typed 404，不当空结果 |
| capability 正在重建 | `503 SEARCH_INDEX_BUILDING` |
| FTS5/Jieba/dict/native artifact 不可用 | `503 SEARCH_LEXICAL_UNAVAILABLE` |
| 模型/tokenizer/WASM/hash/backend 不可用 | `503 SEARCH_SEMANTIC_UNAVAILABLE` |
| 请求 hybrid 但任一路未 ready | `503 SEARCH_HYBRID_UNAVAILABLE`，包含两路状态 |
| build/inference/SQL 发生已知失败 | `500 SEARCH_INDEX_FAILED`，status 保留原因 |
| manifest/FTS/chunk coverage、维度、hash 损坏 | `500 SEARCH_INDEX_CORRUPTED`，零 partial result |
| build publish 时 documentRevision 改变 | 保持 building，目标 generation 不发布 |

所有错误保留 request id；message 不包含正文、query 外的本地路径、模型 cache 路径或向量。

## 11. 兼容、恢复与取舍

- migration 013 forward-only 且派生；回滚代码不得删除 009 或用户事实。重新启用 P3 时可显式全量 rebuild。
- P2 GET 和 009 在 P3 完成后仍有独立兼容测试；POST 不共享 fallback 分支。
- exact vector scan 比 ANN 慢，但不依赖当前被禁止加载的扩展，结果可重建且无隐藏 candidate cap。性能 benchmark 若未达产品门，任务显式失败并重新选型，不能私自限制候选。
- Jieba N-API 和 Transformers.js/WASM/model 均是实施依赖门，不是“理论上可用”即完成。packaged Electron 必须在禁网、收窄 PATH 和清空模型 cache 后验收。
- 模型/词典/config 任一升级都会改变 config hash 和 documentRevision，需要完整新 generation；不得原地混用不同维度或 tokenizer。

## 12. 下游冻结契约

本任务向 saved-search/rules 交付：

1. `queryVersion=1` 与 Section 2.1 的 exact `EntryQueryV1/EntryFilterNode`。
2. evaluation target 只包含 current Entry/current `baseRevisionId`；网页正文只取同 revision current effective content；Tag filter 用稳定 Tag ID 且 `tags-all` 为 AND。
3. Section 2.2 的 `SearchHit` 与递归 `EntryFilterTrace`，规则审计可复用但规则禁止 semantic/hybrid。
4. cursor 绑定 queryHash/filterHash/sort/indexGeneration/last rank+Entry ID；generation 由 fact/document/build/config 共同组成。
5. migration 013 的 state/dirty/manifest/FTS/chunk 输出；下游 migration 014 只能引用公开 query AST，不复制索引表或另建 query 语法。
