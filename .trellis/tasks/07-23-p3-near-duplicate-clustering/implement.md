# P3 近重复文章聚合实施计划

## 0. Dependency Gate

- [ ] 确认父任务 Checkpoint A/B 已冻结 stable current revision identity、revision-bound effective content 和 `EntryChangeSet` 消费点。
- [ ] 确认 migration `010..014` 已在目标基线存在，并可构造真实只到 `014` 的文件型数据库。
- [ ] 确认本任务无需修改 FeedRepository 写事务；若需要新增共享触发点，回到父任务协调，不创建旁路 side effect。
- [ ] 可选向量只在进阶搜索冻结 revision identity、模型、维度、版本与 unavailable 错误后接入；否则按已确认的 deterministic-only 产品配置实现。

## 1. Contracts First

- [ ] Red：为 group query、独立 cursor、generation/freshness、source/member/reason/group/page 和 action result 增加合法/非法 schema tests。
- [ ] Green：在 `@agent-collab/contracts` 定义严格 schema/type；拒绝空 members、代表项不在成员、非法 score、重复 source/member 和未知字段。
- [ ] Refactor：复用已有 Entry/Feed/ReadingState/Error schema；不暴露数据库 row、向量 payload 或内部 signature。

## 2. Deterministic Feature Pipeline

- [ ] Red：覆盖 HTML 非正文子树、NFKC/lowercase/零宽/空白/标点、中文/英文、短文本、精确摘要、char-5 shingles、固定 MinHash/bands。
- [ ] Green：实现 `document-v1` 与 `char5-minhash128-v1` 的纯函数和版本常量；SHA-256、seed、阈值不读取环境或时间。
- [ ] Red/Green：覆盖 exact、near、同标题不同正文、链式 A-B-C、插入顺序变化、可选 vector candidate 仍被完整评分拒绝。
- [ ] Refactor：P2 HTML extraction 可抽取为服务端共用纯函数，但 P2 搜索和 P3 聚合各自保留显式 normalization version。

## 3. Migration `015` and Repository

- [ ] Red：从真实 `014` 文件库升级，验证旧 Entry/revision/content/search/tag/rule/reading/position facts、迁移顺序、约束、索引、重复 initialize 和关闭重开。
- [ ] Green：追加 `015_near_duplicate_groups` 派生表与外键/唯一/check/index；不改 `010..014`。
- [ ] Red/Green：feature/band 覆盖、孤儿、重复 member、代表项缺失、跨 generation 引用、score/reasons 篡改均显式失败。
- [ ] 构建 staging generation；完整校验后用短 transaction 切 active，失败保留上一 active 并记录诊断。

## 4. Service and HTTP

- [ ] Red：真实 SQLite 覆盖首次构建、incremental dirty/rebuild、current revision 变化、算法版本变化、失败保留、无 active unavailable、旧 cursor conflict 和稳定分页。
- [ ] Green：实现 deterministic candidate source、可选 vector adapter 边界、full score、complete-link、代表项和 generation state machine。
- [ ] Red/Green：增加认证 `GET /api/duplicate-groups` 与服务索引；非法 query 400、旧世代 409、无结果 200 空页、无 generation 503、完整性问题 500。
- [ ] 请求路径不访问网络；已启用 vector 适配器的失败不被捕获成 deterministic success。

## 5. Desktop IPC, Action, and Component

- [ ] Red：IPC URL/query 编码、shared schema parse、generation identity 绑定、malformed success/error 和 request id。
- [ ] Green：新增独立 group channel/handler/action；Renderer 不接触端口、token、SQLite 或向量配置。
- [ ] Red/Green：组件覆盖折叠代表项、展开全部 members/sources、score/reasons、打开原文、fresh/stale/unavailable、initial/load-more error、generation changed 和快速请求失效。
- [ ] 复用现有 shadcn primitive；若实现阶段涉及非平凡 React 状态则加载 `vercel-react-best-practices`，通用 primitive 变化才加载 `shadcn`，实质性界面变化完成后运行 `web-design-guidelines`。
- [ ] 不在本分支独占修改共享 `FeedWorkspace` 挂载；交付父任务集成所需的稳定 action/component 边界和测试。

## 6. Cross-Layer Integrity

- [ ] 展开每个 member 后读取/修改的是该 Entry 自己的 reading state；对一个 member 的命令不改变其他 member。
- [ ] group/source/member/revision/Entry/state identities 在 Contracts、Server 和 Desktop action 各边界绑定验证。
- [ ] rebuild 不写 Entry、revision/content、搜索、标签、reading state/position；备份恢复继续忽略纯派生 group。
- [ ] `rg` 检查无 event/topic/stance/P4/P5 模型语义、manual override 占位和第二套 Entry cursor。

## 7. Validation

最窄验证：

```bash
bun run --filter @agent-collab/contracts test
bun run --filter @agent-collab/contracts typecheck
bun run --filter @agent-collab/server test
bun run --filter @agent-collab/server typecheck
bun run --filter @agent-collab/desktop test
bun run --filter @agent-collab/desktop typecheck
```

真实桌面与全仓门：

```bash
bun run --filter @agent-collab/desktop package
bun run --filter @agent-collab/desktop test:e2e
bun run check
bun run check:residue
git diff --check
```

最后确认：

- [x] package E2E 从真实 `app.asar` 启动，无 Electron/sidecar 残留。
- [x] 可选 vector 未配置和显式配置失败是两个独立 fixture；后者不会报告构建成功。
- [x] PRD AC1-AC8 均有测试或父任务集成验收映射。
- [x] 修改范围仅含本任务与其明确拥有的实现；提交不包含其他 worktree/任务状态。

## Risk and Rollback Points

| Risk | Gate | Rollback point |
| --- | --- | --- |
| 上游 revision/content identity 漂移 | Step 0 停止实现并回父任务冻结 | 不创建临时表/schema |
| 阈值假阳性或链式误合并 | fixture + complete-link + pairwise minimum | 提升 algorithm version 后重建 |
| staging 部分写入 | generation status + integrity validation | active pointer 保持上一成功 |
| 可选向量 silently unavailable | enabled adapter error test | generation failure，不切 active |
| Desktop 混合旧/新世代 | generation-bound cursor/action identity | 清空旧页并显式重读 |
| 共享 UI 热区冲突 | 父任务统一集成 | 本任务只交付独立 component/action |

## 9. 归档验收映射（2026-07-27）

| PRD 验收 | 当前证据 |
| --- | --- |
| AC1、AC3、AC7 | `duplicate/feature.test.ts` 覆盖确定性特征、精确/近重复、complete-link、短文本和可选 vector 失败边界 |
| AC2、AC6 | `duplicate-group-migration.test.ts`、`duplicate/service.test.ts` 覆盖 `014→015`、重开、generation 原子切换、stale/failed/unavailable 与完整性损坏 |
| AC4-AC5 | duplicate contracts/routes、Desktop action/IPC/view 与 `FeedWorkspace` 生产挂载测试覆盖全部来源、独立状态和 generation cursor |
| 实现提交 | `524eefe` 可从当前基线到达 |

- [x] AC1-AC7 由当前生产代码和聚焦测试覆盖。
- [x] AC8 的全仓、package 与 packaged E2E 门通过后归档。
