# CLI 增加与删除信源：仓库证据

## 当前能力边界

- `packages/server/src/routes/feeds.ts` 已挂载 `POST /api/feeds`、Feed 列表/详情/Entries 与刷新；没有删除路由。
- `packages/server/src/feed/service.ts` 的 `createFeed()` 已完成 URL 规范化、重复检查、外部抓取、解析与 repository 写入；删除 service 方法不存在。
- `packages/server/src/db/feed-repository.ts` 的 `FeedRepository` 已拥有 create/read/refresh 写入，没有 preview/delete 方法。
- `packages/cli/src/command-core/index.ts` 是命令 ID、输入/结果 map 和 CLI registry 的唯一 owner；当前只有三个 Reading 能力。
- `packages/cli/src/cli.ts` 只解析 `reading` 命令，并把用户 binary 组合为 MCP client；它不能直接调用业务 API。
- `packages/mcp/src/protocol.ts` 从公共 capability registry 注册 tools，再进程内调用 CLI command executor；当前 annotations 从两类 risk 推导，并把所有工具视为非破坏、幂等、闭世界。

## 删除数据关系

- `entries.feed_id` 对 `feeds.id` 使用 `ON DELETE CASCADE`。
- reading state、Entry 正文位置、entry revision、content snapshot/extraction state、tag assignment、pending/rule decision、搜索文档等主要事实继续通过 Entry/Revision 外键级联。
- `reading_scope_positions` 的 Feed scope 只用 `scope_ref_id` 保存 Feed ID，没有 Feed 外键；永久删除时必须在同一事务内显式清理，其他 Feed/global/folder scope 保持不变。
- `entry_search_lexical_fts`、`entry_search_index_documents` 与 `entry_search_embedding_chunks` 保存 Entry/Revision 派生副本但没有外键，删除 Feed 时必须按目标 Entry ID 显式清理。
- `entry_duplicate_feature_bands` 没有外键，必须按目标 revision ID 显式清理；`entry_duplicate_features` 本身会随 Entry/Revision 级联。
- `duplicate_groups.representative_revision_id`、`duplicate_group_members.entry_revision_id` 与 `entry_id` 使用 `ON DELETE RESTRICT`。删除前必须失效并清理引用目标 Entry/Revision 的 generation，不能关闭 foreign keys 或依赖裸删除。
- succeeded duplicate generation 的 `input_manifest_json.features[]` 还会保存所有候选 Entry/Revision/content snapshot identity 与 source hash；即使目标 Entry 最终没有进入 group，也必须通过 JSON manifest 找出并删除包含它的 generation，才能满足永久删除且保持 generation integrity。
- `duplicate_group_state` 通过 `ON DELETE RESTRICT` 指向 active/last-failure generation。若删除相关 generation，必须在同一事务内先更新 state，并把 duplicate state 标记为 dirty，交由现有 worker 后续真实重建。
- `entry_search_entries_delete_revision` trigger 会在 Entry 删除时递增 advanced-search fact/document revision 并把 ready 状态转为 building；显式清理旧索引副本不能绕过该 trigger。

## 可复用模式

- Folder/Tag/Saved Search/Rule repository 已提供事务式删除、版本/引用冲突和 typed route error 的现有模式。
- 业务 API 使用 `x-request-id` 做跨层关联；CLI command context 已稳定携带 request ID，适合作为 Feed 删除幂等回执键。
- 父任务已冻结 CLI → MCP → CLI command core → Bearer loopback API 的唯一执行路径，以及现代/legacy MCP 共用 executor、结构化日志与敏感信息禁止项。

## 设计结论

- 新增继续复用现有 Feed create 路由，不复制抓取/解析语义。
- 删除采用 preview/commit 两阶段，同一个 `feed.delete` 能力用判别输入区分；CLI 不带确认时返回 preview，带完整确认时 commit。
- commit 用 `x-request-id` 写最小 `feed_deletion_receipts` 回执，保证同一传输重试返回相同成功；回执不保存 URL、标题、正文或其他用户内容。
- Desktop Feed 领域事件与 Renderer 静默协调不在当前 CLI 任务内；不能伪称 UI 已实时更新。
