# P3 高级信息管理协调计划

## 1. Worktree 与任务启动

- [ ] 父任务与六个子任务各自使用独立 worktree 和 `feat/p3-*` 分支。
- [ ] 每个 worktree 先加载 `trellis-start`，完成 PRD/design/implement 和 context manifest，再执行 `task.py start`。
- [ ] 各子任务只提交自身 task 与实现，不修改其他 worktree 的任务状态。

## 2. 实施波次

1. Wave 1：文章修订追踪先建立 `EntryChangeSet`、revision identity 和 migration `010`。
2. Checkpoint A：冻结 current revision、内容 hash、inserted/revised/unchanged change-set 与 Feed 写事务消费点。
3. Wave 2：网页正文提取、标签与批量整理，分别使用 migration `011`、`012`。
4. Checkpoint B：稳定有效正文选择、Tag identity 与公共查询字段。
5. Wave 3：进阶检索，使用 migration `013`，冻结 query AST、词法/向量结果、排序、游标与索引重建边界。
6. Wave 4：保存搜索与规则、近重复聚合，分别使用 migration `014`、`015`。
7. 父任务作为唯一 UI integrator，并统一阅读数据 version 2、routes/IPC、migration/materializer 顺序和完整回归。

## 3. 子任务执行协议

- 每个行为按 Red → Green → Refactor 完成，测试公共接口，不 mock SQLite/parser/核心算法。
- 每个子任务运行最窄包级测试、全仓质量门、隐私残留检查和 `git diff --check`。
- Desktop/打包链路变更还需 package 与 packaged Electron E2E。
- 发现跨任务契约冲突时回到父任务 checkpoint，不创建临时兼容层或静默 fallback。

## 4. 最终集成验收

- [x] 真实受控网页覆盖正文成功、无正文、超时、重定向、安全拒绝和修订。
- [x] 真实 SQLite 覆盖升级、重启、索引重建、标签/规则持久化、修订与聚合一致性。
- [x] P2 基础搜索入口平滑升级，旧阅读状态、位置、归档和备份恢复不受影响。
- [x] P3 输出可回到原始 Feed Entry、网页来源与触发规则。
- [x] 无 P4/P5 模型调用、调度或不可用入口。

## 5. 归档验收映射（2026-07-27）

| 验收面 | 当前证据 |
| --- | --- |
| 六项独立交付 | 子任务提交 `fcbd34b`、`ccdfb70`、`d0409c6`、`eb9a068`、`3a14edd`、`524eefe` 均可从当前基线到达 |
| SQLite 与跨层集成 | migration `010..015` 的真实升级/重开测试、P3 routes 与 Desktop action/IPC/component 聚焦测试通过 |
| 生产挂载 | 首页全局检索、正文提取、修订历史和近重复视图的 `FeedWorkspace` 测试通过；设置页管理入口暂不展示但底层能力保留 |
| 父任务集成 | `90881d6` 可从当前基线到达，contracts/server/desktop 聚焦测试与 typecheck 通过 |

- [x] PRD 的当前产品行为由上述提交和聚焦测试覆盖。
- [x] 全仓质量门、desktop package 与真实 packaged Electron E2E 通过后归档。
