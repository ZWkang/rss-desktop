# P3 进阶检索实施计划

## 0. Dependency gate

- [ ] 确认父任务 Checkpoint A/B 已完成，migration `010`、`011`、`012` 已合入当前分支且顺序、表名、外键与真实测试稳定。
- [ ] 确认 revision 提供 current `baseRevisionId` 与 `EntryChangeSet`；content 提供同 revision effective content 与 `contentSnapshotId/contentKind`；tags 提供 Tag ID/name、assignment 和 `tags-all` AND 语义。
- [ ] 确认本分支只拥有进阶检索，未复制兄弟 migration、schema 或 Feed 写事务模型。
- [ ] 任一依赖未合入或实际契约不符时停止产品实现并回父任务协调；不得建立 nullable 假外键、临时兼容表或 post-commit 补写。

## 1. Runtime and packaging proof

- [ ] 固定并安装 `@node-rs/jieba@2.0.1`、`@huggingface/transformers@4.2.0`；记录 lockfile、licenses、native/WASM transitive resources。
- [ ] 把固定模型 commit 的 quantized ONNX、config/tokenizer/vocab/special-token 与 license 放入受版本控制的资源获取/校验流程；构建不得依赖用户 cache。
- [ ] 写最小 POC：Jieba 中文/中英混合 golden tokens；Transformers.js local-only CLS/L2 512-d golden vector；模型/资源 hash 不符显式失败。
- [ ] 在 Bun dev、`bun build --target=bun` sidecar、arm64/x64 resource resolution 和真实 packaged Electron 中运行 POC；禁网、清空模型 cache、`PATH=/usr/bin:/bin` 后仍成功。
- [ ] 若 N-API、WASM、模型大小/license 或打包资源不成立，停止在此 gate 并更新设计，不继续写业务索引。

## 2. Contracts first

- [x] 为 `EntryQueryV1`、递归 filter AST、canonicalization、sort refinements、SearchHit/filter trace、status/rebuild/response 和 typed errors 写红测试。
- [ ] 覆盖 unknown field、空/重复/未排序 tagIds、重复 AST child、非法 text/sort 组合、semantic/hybrid rule rejection helper 和深层 nested AST。
- [ ] 冻结 cursor payload 的 queryHash/filterHash/sort/indexGeneration/last rank+Entry ID；坏 cursor 与跨身份 cursor 均为失败。
- [ ] 保留现有 `SearchEntries*` schema/types 原样；Contracts 只新增真实 POST/status/rebuild 结构，不暴露 row/vector/raw HTML。

Validation:

```bash
bun run --filter @agent-collab/contracts test
bun run --filter @agent-collab/contracts typecheck
```

## 3. Migration 013 and generation state

- [ ] 先以真实只到 012 的文件库写 migration 红测试，seed P2/revision/content/tag/reading facts 和 migration 009 projection。
- [ ] 追加唯一 `013_advanced_search`，创建 state、dirty、manifest、FTS5 与 embedding chunks；约束 BLOB 长度、generation/Entry/chunk identity 和状态枚举。
- [ ] initialize 后旧 Entry 全部 dirty，advanced status building；009、current revision/content/tags/reading/position 完全不变。
- [ ] 覆盖重复 initialize、close/reopen、Entry cascade、FTS orphan、manifest/chunk 缺失/篡改、状态损坏和 migration 失败阻止 ready。

Validation:

```bash
bun test packages/server/src/db/advanced-search-migration.test.ts
bun run --filter @agent-collab/server typecheck
```

## 4. Lexical slice

- [ ] 用 golden fixture 锁定 NFKC/lowercase/空白、Han segmentation、中英文混合、数字、标点、词典 hash 与 query/index 同函数。
- [ ] 构建六列 manifest 与预分词文档，使用 FTS5 unicode61 消费显式空格边界；raw query 只通过安全 query builder 和参数绑定进入 MATCH。
- [ ] 实现固定 BM25 权重、column matches、纯文本 240-code-point excerpt 和完整 lexical ranking。
- [ ] 真实 SQLite 覆盖中文短/长词、英文、Tag、字段隔离、归档/filter、同分、重启、缺 FTS5/native/dict 和损坏 FTS。

## 5. Semantic slice

- [ ] 实现本地模型 loader：固定 commit/hash、local model/WASM path、`allowRemoteModels=false`、CLS pooling、512-d 与 L2 validation。
- [ ] 用 model tokenizer 实现 96-token header、384-token body、64-token overlap 和稳定 chunk ID/text hash。
- [ ] 写入 little-endian 2048-byte Float32 BLOB；拒绝 NaN/Infinity、维度/norm/config mismatch。
- [ ] repository 流式 exact cosine，按 Entry 取 max chunk；覆盖长正文、相同正文、中文/英文同义、同分、模型缺失/坏 hash/backend 失败和查询网络计数 0。
- [ ] 不安装或调用 sqlite-vec，不增加隐藏 top-k candidate cap。

## 6. Source integration and builder

- [ ] 建立 `factRevision/documentRevision/buildGeneration/indexGeneration` 的纯函数与 repository 状态机测试。
- [ ] 在已冻结事务内接入最小 dirty 标记：Entry insert/revision、effective content、Feed title、Tag rename/assignment、Entry delete；reading mutation 只 bump factRevision。
- [ ] builder 复制 sourceHash 未变的 current rows，只重建 dirty/mismatch Entry；lexical/semantic 分别发布，hybrid 检查同 current documentRevision。
- [ ] publish transaction 重读 documentRevision；竞态时不发布。全量 coverage/hash/FTS/chunk 校验后才清 dirty。
- [ ] 首次/正常 mutation 自动进入 building；failed 后只由显式 rebuild 重试，不能热循环或把旧 generation 报 ready。
- [ ] trigger 注入 dirty enqueue、copy、FTS insert、embedding insert、publish 和 cleanup 失败，逐项证明权威事实不受影响且 status/error 真实。

## 7. Query, filter, ranking and cursor

- [x] canonical filter AST 复用 ReadingRepository scope predicate 与 Tag membership predicate；不存在 identity 显式 404。
- [ ] 实现 lexical、semantic 和等权 RRF 完整排名；固定同分顺序，不截断候选。
- [x] 构建 recursive `EntryFilterTrace`，逐叶验证 all/any/not/scope/tags-all 的 matched 结果。
- [ ] 实现 relevance 与 filter-only created-at 排序；分页重算当前 generation 并校验 last rank/Entry ID。
- [ ] fact、document、build、config 任一变化使旧 cursor 409；query/filter/sort 不同为 400。
- [ ] capability 非 ready 时返回 mode-specific building/failed/unavailable；断言 POST 从未调用 P2 contains repository。

## 8. HTTP and server composition

- [ ] 保持现有 GET route/service/repository contract 与测试不变。
- [x] 同一路径增加 POST query，并增加 GET status、POST rebuild；body/success 都过共享 schema，已知错误映射稳定 code，未知错误继续抛出。
- [ ] 更新 service index 与 createApp/server dependency injection；路由不得自己创建数据库、模型或 worker。
- [ ] 覆盖 bearer auth、invalid JSON、AST/cursor、identity 404、status matrix、rebuild 幂等/冲突、request id 与 query/rebuild 零网络。

Validation:

```bash
bun run --filter @agent-collab/server test
bun run --filter @agent-collab/server typecheck
bun run --cwd packages/server build:sidecar
```

## 9. Desktop boundary and single search UX

- [ ] 新增 query/status/rebuild IPC handlers/path builders/actions；schema parse 后比较 canonical queryHash/indexGeneration 与请求。
- [ ] 在现有唯一 Search selection 接入 mode、SearchHit explanation、status/rebuild；不创建第二个导航或未挂载按钮。
- [ ] 覆盖 Enter/button/blank/clear、mode 切换、loading/empty/building/failed/unavailable、显式 rebuild、initial/load-more error、旧 query/status/generation response。
- [ ] 结果点击、归档状态命令、无自动选择、无 scope position/scope command 与 P2 GET compatibility 同时回归。
- [ ] 复用现有 shadcn primitives；实现非平凡 React 状态前加载 `vercel-react-best-practices`，实质 UI 完成后运行 `web-design-guidelines`。

Validation:

```bash
bun run --filter @agent-collab/desktop test
bun run --filter @agent-collab/desktop typecheck
```

## 10. Downstream and parent handoff

- [x] 向 saved-search/rules 冻结 `queryVersion=1`、exact AST/canonicalization、current revision/content/tag target、SearchHit/filter trace、cursor/sort/generation。
- [x] 明确规则只能使用 lexical/null text；semantic/hybrid saved search 可查询，但不能成为规则命中条件。
- [ ] 向父任务记录 migration 013 表、dirty mutation points、sidecar/model resources、Desktop mount 与 packaged E2E 场景。
- [x] 下游 migration 014/015 不复制 query parser、索引表、embedding 或 search generation。
- [x] 从 `@agent-collab/server/advanced-search` 公开逐 Entry evaluator；复用 canonical `EntryQueryV1`、current document/fact 与目标 Entry FTS 判断，命中和未命中都返回完整 lexical/filter trace，不执行全查询排名。
- [x] 非 `queryVersion=1` 的显式版本在 Contracts/HTTP 边界稳定返回 `ENTRY_QUERY_VERSION_UNSUPPORTED`；缺失版本及其他 strict Zod 错误仍为 `INVALID_REQUEST`。

## 11. Full validation and rollback points

Focused and repository gates:

```bash
bun run --filter @agent-collab/contracts test
bun run --filter @agent-collab/contracts typecheck
bun run --filter @agent-collab/server test
bun run --filter @agent-collab/server typecheck
bun run --filter @agent-collab/desktop test
bun run --filter @agent-collab/desktop typecheck
bun run check
bun run check:residue
git diff --check
```

Packaged gates:

```bash
bun run --filter @agent-collab/desktop package
bun run --filter @agent-collab/desktop test:e2e
```

Rollback points:

- Runtime/package POC 失败：停在 Section 1，删除未证明的产品接线并重新评审选型，不换静默实现。
- Migration defect：回到真实 012 fixture；不修改已经发布的 migration ID。
- generation/atomicity defect：不发布 build，保留 current facts 与 failed status；不返回旧/partial success。
- ranking defect：只回滚当前 lexical/semantic/fusion slice，不修改 P2 GET。
- Renderer 集成冲突：保留 action/contract，由父任务单点解决共享 UI 热区。

## 12. Pre-start review checklist

- [x] PRD 已完成 lossless convergence，无临时 brainstorm 或未解决产品问题。
- [x] design 明确了 query AST、模型/维度/分块/存储、融合权重、generation/status 与 P2 兼容。
- [x] research 记录当前运行时证据、官方来源、dependency/package gate 和 sqlite-vec 排除理由。
- [x] implement/check manifests 只包含真实 spec/research 项，无 seed row 或代码路径。
- [x] 开始业务实现仍受 Section 0/1 的真实依赖门约束。

## 13. 归档验收映射（2026-07-27）

| PRD 验收 | 当前证据 |
| --- | --- |
| AC1-AC3、AC6-AC8 | advanced-search contracts、`query-repository.test.ts`、`routes/search.test.ts` 与 Desktop 全局检索/`FeedWorkspace` 测试覆盖 AST、中文词法、融合、解释、游标、状态和唯一入口 |
| AC4、AC9 | `advanced-search-runtime-poc.ts` 在源码与受限 `PATH` 的随包 Bun/bundle 上真实运行，锁定 FTS5、Jieba、512 维本地模型、零网络和字节稳定结果；真实 `app.asar` E2E 校验随包模型/WASM 并完成全局混合检索 |
| AC5、AC7 | `index-builder.test.ts`、`mutation-integration.test.ts`、`advanced-search-migration.test.ts` 覆盖 generation、真实 `012→013`、dirty/publish、资源损坏与 unavailable/failed |
| AC11 | saved-search/rule contracts、repository、routes 与 evaluation 测试复用同一 `EntryQueryV1` |
| 实现提交 | `eb9a068` 可从当前基线到达 |

- [x] AC1-AC9、AC11 由当前生产代码和聚焦测试覆盖。
- [x] AC10 的全仓、package 与 packaged E2E 门通过后归档。
