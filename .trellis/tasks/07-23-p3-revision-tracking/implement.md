# P3 文章修订追踪实施计划

## 0. 开始前冻结

- [ ] 读取 PRD/design、相关 context manifest 与父任务 checkpoint A。
- [ ] 确认当前分支只拥有本任务，其他 P3 worktree 未在本分支落入产品改动。
- [ ] 用测试先冻结 `EntryChangeSet`、semantic projection、revision ID/sequence/current 和 migration `010`；发现冲突先回父任务，不创建兼容层。

## 1. Contracts 与纯行为（Red → Green → Refactor）

1. 为 revision summary/page/detail/diff、列表 query、public refresh counts 增加合法与关键非法 contract 测试。
2. 实现 semantic projection、SHA-256 identity/hash 与 Myers diff 的纯函数测试：中文、emoji、NFKC、CRLF、空白、HTML 非正文子树、仅时间戳/markup 变化和 A → B → A。
3. 更新共享 schema/type，保持现有 `insertedEntryCount` 兼容；不增加网页正文、标签、规则或任意比较占位字段。

最窄验证：

```bash
bun run --filter @agent-collab/contracts test
bun run --filter @agent-collab/contracts typecheck
bun run --filter @agent-collab/server test:run
bun run --filter @agent-collab/server typecheck
```

## 2. Migration 010 与 materializer

1. 先写真实 `009` 文件升级测试，逐项保存 reading state、collections、entry/scope positions 和 search document 事实。
2. 新增 `010_entry_revisions` 表、约束和索引。
3. 实现 revision materializer/integrity check，并在 database initialize 中置于 search materializer 之前。
4. 覆盖重复 initialize、关闭重开、稳定 identity、级联删除、缺失/损坏/孤儿、多 current、sequence gap、hash/快照不一致和 backfill trigger 失败。
5. 验证失败按 migration stage 阻止 sidecar ready，连接仍可显式关闭和重开。

## 3. Feed 写事务与 EntryChangeSet

1. 先扩展 repository 测试：创建全 inserted；刷新同时含 inserted/revised/unchanged；仅 `updatedAtMs`、markup/空白变化 unchanged；A → B → A 新 sequence。
2. 把 create/recordSuccessfulFetch 的返回值收敛为 `{ feed, changeSet }`；三个数组按输入顺序精确分区。
3. inserted 路径加入 initial revision；revised 路径保留 Entry identity/created time，写新 current、更新 current Entry 与 search projection；unchanged 不写 Entry 侧事实。
4. 使用真实 SQLite trigger 分别拒绝 revision insert/current flip/Entry update/search replace/reading state，断言 Feed metadata、validators、Entry、revision、状态、位置和 projection 整笔回滚。
5. 保留 Feed title projection coverage 检查；Feed rename 不进入 revised。

## 4. Service、HTTP 与真实刷新

1. 更新 FeedService create/refresh counts 与 status：inserted 或 revised 即 `updated`。
2. 增加 revision repository/service/routes，先测列表分页、cursor Entry 绑定、首版、详情/前版 diff、404、坏 cursor 和完整性 500。
3. 在 app/routes/server wiring 与 service index 注册依赖；生产 response 在 route 边界 parse。
4. 使用受控真实 HTTP Feed 连续发布同一 sourceKey 的 A、A+timestamp、B、A，验证 single-flight、change-set、失败不覆盖和重启持久化，不 mock fetch。

## 5. Desktop 独立交付

1. 增加 revision IPC handler 与 action；测试 URL 编码、schema parse、请求/响应 Entry/Revision 绑定和 error request id。
2. 使用现有 shadcn `Dialog`、`Button`、`ScrollArea`、`Badge`、`Skeleton`/`Spinner` 组合 `RevisionHistoryDialog`，不自行创建通用 primitive。
3. 组件测试覆盖 lazy open、latest-first、current/source/time、initial/detail loading、empty、失败/重试、快速 Entry/版本切换、纯文本 diff 与安全原文动作。
4. 只导出父任务需要的 optional mount contract；本子任务不直接修改 `feed-workspace.tsx`、`article-topbar.tsx` 等共享集成热区，不提交不可用按钮。

## 6. 父任务 Checkpoint A

- [ ] 把 migration ID、revision schema、semantic hash、current selection、`EntryChangeSet` 和 public count 记录给父任务。
- [ ] 网页正文任务确认只消费 `baseRevisionId`；标签任务确认只消费 `insertedEntryIds`；其余任务不改 Feed Entry insert/update。
- [ ] 父任务确认 Article topbar 的最终挂载 props 与 revision Dialog 所有权；共享 UI 挂载未完成前不得宣称 P3 用户入口已完成。

## 7. 完整验证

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
bun run --filter @agent-collab/desktop package
bun run --filter @agent-collab/desktop test:e2e
```

packaged E2E 前先 package，并从真实 `app.asar` 启动；受控 Feed 用同一 sourceKey 产生 revision，关闭重开后重新读取。退出后确认没有当前 worktree 的 Electron/sidecar 残留。

## 8. 风险与回滚点

| 风险 | 阻断证据 | 回滚点 |
| --- | --- | --- |
| hash 噪声或漏变化 | semantic projection 纯函数 fixture 与真实 parser Feed | 只回滚 projection 函数和测试，不改 migration identity |
| 010 升级损坏 P2 facts | 真实 009 文件升级前后逐表断言 | migration 未发布前回滚本分支；已发布后只允许新前向 migration |
| revision/current/search 分叉 | transaction trigger + startup integrity test | 整笔失败，保留最近确认 current |
| Desktop 旧响应串位 | 单调请求版本与快速切换测试 | 保留最近确认列表/详情并显示真实错误 |
| 父任务共享 UI 冲突 | Checkpoint A mount contract | 子任务不编辑共享热区，由父任务单点集成 |

禁止用删除 revision、放宽完整性、默认空 diff、partial success 或回退旧 contains/旧 Entry 来让测试通过。

## 9. 归档验收映射（2026-07-27）

| PRD 验收 | 当前证据 |
| --- | --- |
| AC1-AC3 | `revision/semantic.test.ts`、`revision-migration.test.ts`、`feed-revision-repository.test.ts` 覆盖分类、`009→010`、重开、事务一致性和 P2 facts 保持 |
| AC4-AC5 | revision contracts/routes/diff、Desktop action/IPC/Dialog、ArticleTopbar 与 `FeedWorkspace` 生产挂载测试通过 |
| AC7 | content/tag/advanced-search/duplicate 聚焦测试共同消费稳定 revision identity 与 `EntryChangeSet` |
| 实现提交 | `fcbd34b` 可从当前基线到达 |

- [x] AC1-AC5、AC7 由当前生产代码和聚焦测试覆盖。
- [x] AC6 的全仓、package 与 packaged E2E 门通过后归档。
