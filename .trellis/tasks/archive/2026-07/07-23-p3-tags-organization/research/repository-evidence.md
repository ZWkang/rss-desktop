# P3 标签规划的仓库证据

## 产品与父任务

- `BLUEPRINT.md:87` 说明 P3 的标签能力尚未实现；`BLUEPRINT.md:111` 把标签归类为用户数据。
- `.trellis/tasks/07-23-p3-information-management/prd.md:9-13` 固定原始 Entry 不被覆盖、revision-first 波次和禁止下游创建平行 schema/临时迁移。
- `.trellis/tasks/07-23-p3-information-management/design.md:17-29` 把 Feed 写事务/EntryChangeSet、migration 列表、公共 UI 热区与 reading-data version 2 的所有权留给父任务协调。
- `.trellis/tasks/07-23-p3-revision-tracking/prd.md:9-14` 规定 revision 子任务产出 `EntryChangeSet { insertedEntryIds, revisedEntryIds, unchangedEntryIds }`，新修订不能重置标签或 P2 用户事实。

## 当前实现边界

- `packages/contracts/src/index.ts:301-424` 中 `ReadingEntry` 只组合 Entry/reading state，`ReadingScope` 是七类稳定范围，`ReadingEntriesQuery` 当前只有 scope/limit/cursor。
- `packages/contracts/src/index.ts:475-548` 中 ReadingEntryCommand 与显式批量命令只拥有 P2 阅读状态动作；批量 schema 已要求非空唯一 Entry IDs、唯一响应 IDs 和真实 affectedCount 上界。
- `packages/server/src/db/feed-repository.ts:147-225` 中 Feed 更新、Entry insert、reading state 和 search projection 位于同一 SQLite transaction；当前只返回 insertedEntryCount，没有稳定 Entry ID change-set。
- `packages/server/src/db/reading-repository.ts:508-558` 统一组合 scope membership、P2 状态过滤、排序和游标；这是 tagIds AND predicate 的唯一接入点。
- `packages/server/src/db/reading-repository.ts:719-773` 的 cursor 当前只绑定 scope/sortAtMs/id，必须加入 canonical tagIds 才能阻止跨过滤器复用。
- `packages/server/src/db/schema.ts:148-181` 当前最后一个迁移是 `009_entry_search_documents`；父任务预留的 010-015 尚未在本基线实现。
- `packages/desktop/src/ipc/reading/handlers.ts:27-120` 证明 Renderer 意图经 oRPC handler 转为认证 loopback HTTP，输入和响应都由共享 schema 解析。
- `packages/desktop/src/actions/reading.ts:42-75` 证明 action 会再次解析 IPC 结果并把批量响应 ID 集合绑定到原请求。
- `packages/desktop/src/components/feed-workspace.tsx:166-359` 当前 WorkspaceSelection、ReadingEntry、显式选择 Set 和并发版本集中在共享热区；父任务应负责最终挂载，子任务提供独立组件/action。
- `packages/desktop/src/components/feed-workspace.tsx:923-960` 与 `packages/desktop/src/components/selection-action-bar.tsx` 提供显式选择、失败保留和服务端确认后更新的现有交互基线。

## 适用规范

- `.trellis/spec/shared/index.md`：跨包契约、显式错误、中文规划和全仓质量门。
- `.trellis/spec/contracts/backend/index.md` 与 `.trellis/spec/contracts/frontend/index.md`：共享 schema 是生产者/消费者的唯一类型来源。
- `.trellis/spec/server/backend/index.md`：SQL 只在 db 层，migration 有稳定 ID/transaction，路由覆盖成功与错误。
- `.trellis/spec/desktop/frontend/index.md`：action 边界解析，复用 shadcn，错误可见，打包 E2E 使用真实 app.asar。
- `.trellis/spec/shared/reading-state.md`：刷新不覆盖用户事实；显式批量先验证全部目标再原子写入。
- `.trellis/spec/shared/reading-data-portability.md`：便携身份不能泄漏本地 UUID，preview 零写入，restore 单事务。

## 收敛决定

- 多标签过滤固定 AND；tagIds 规范化排序并写入 cursor 身份。
- Tag filter 只扩展 ReadingEntriesQuery/后续 EntryQuery，不进入 ReadingScope、ReadingEntryCommand、position 或 scope command。
- 默认标签只消费 insertedEntryIds；revised/unchanged 不触发。
- Tag/EntryTagAssignment/FeedDefaultTag 是独立契约；标签关系命令与 ReadingEntryCommand 分离。
- OR/matchMode、AI 标签和规则自动打标不在本任务，也不创建占位字段。
