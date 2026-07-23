# P3 标签与批量整理

## Goal

让用户能够用自定义标签长期整理文章：既可对单篇或明确选中的多篇文章原子添加/移除标签，也可为 Feed 配置只作用于未来新文章的默认标签，并在明确预览后选择性回填历史文章。

## Background

- 父任务把本任务安排在 Wave 2；必须消费文章修订任务冻结的 `EntryChangeSet.insertedEntryIds` 和 Feed 写事务消费点，不得自行改造 Entry insert/update 或创建平行 change-set。
- 当前 `ReadingEntry` 将 Feed Entry 与 P2 阅读状态组合，`ReadingEntriesQuery` 只包含 `scope/limit/cursor`；标签过滤应扩展同一查询，不创建新的列表状态机。
- 当前显式批量阅读命令已经具备“非空唯一 IDs、整批预验证、单事务写入、真实影响数、响应身份绑定”的行为基线，但标签不能加入 `ReadingEntryCommand`。
- 父任务固定 migration 顺序为 `010` 修订、`011` 网页正文、`012` 标签、`013` 进阶检索、`014` 保存搜索/规则、`015` 近重复。
- 标签和 Feed 默认标签是用户事实，必须进入父任务统一设计的 reading-data version 2；本子任务不单独修改 version 1 文档或实现平行备份格式。

## Requirements

- R1：migration `012` 独立建立 `tags`、`entry_tag_assignments`、`feed_default_tags`；Tag、EntryTagAssignment、FeedDefaultTag 各有严格共享契约，原始 Feed category 与 Entry 内容保持不变。
- R2：标签显示名统一执行 Unicode NFKC、首尾去空白和连续空白折叠；唯一键在此基础上使用 locale-independent lowercase。规范化后为空必须拒绝，同一唯一键不得创建第二个 Tag。
- R3：Tag 使用单调 `version` 处理重命名与删除的并发写入。重命名冲突、过期版本、删除仍被 Entry 或 Feed 默认项引用的 Tag 都返回稳定错误；删除引用中的 Tag 不级联清除用户事实，并返回两类引用数。
- R4：单篇命令与显式批量命令使用独立的 `EntryTagCommand`，接受非空唯一 `tagIds`；批量额外接受非空唯一 `entryIds`。添加/移除均幂等，响应绑定请求的 Entry/Tag ID 集合并返回实际变化的 assignment 数；任一 Entry/Tag 非法时整批零写入。
- R5：Feed 默认标签使用独立的 add/remove 命令。新增默认标签不处理既有 Entry，删除默认标签也不移除已经写入的 EntryTagAssignment。
- R6：未来 Entry 的默认标签只在 revision 子任务提供的同一 Feed 写事务消费点读取 `EntryChangeSet.insertedEntryIds`；`revisedEntryIds` 与 `unchangedEntryIds` 不触发默认标签，默认标签写入失败必须回滚该次 Feed 写事务。
- R7：历史回填使用独立 preview/confirm 接口，且只能回填该 Feed 当前仍配置的默认标签。preview 零写入并给出候选 Entry 数和 assignment 数；confirm 在一个 transaction 内重新验证并返回真实影响数，过期或非法默认项显式失败。
- R8：`ReadingEntriesQuery` 增加可选、非空唯一、规范化排序的 `tagIds`。多个 `tagIds` 固定为 AND，游标绑定完整 scope 与排序后的 tagIds；Tag 不存在返回错误而不是空页。不带 tagIds 时保持 P2 查询、排序和分页行为不变。
- R9：tag filter 只是 `ReadingEntriesQuery` 及后续统一 `EntryQuery` 的过滤维度，不进入 `ReadingScope`、位置恢复、scope command 或 `ReadingEntryCommand`。激活 tag filter 时 Desktop 不执行 scope position 恢复或跨分页 scope command。
- R10：Desktop 通过独立 tag IPC/action 消费严格契约，提供标签 CRUD、文章标签查看/修改、明确选择的批量添加/移除、Feed 默认标签配置和历史回填确认。成功只应用服务端确认结果；失败保留已确认列表、选择与对话框，并显示 request id。
- R11：本子任务向父任务交付 reading-data version 2 所需稳定身份规则：本地关系使用 Tag ID，便携文档不得包含本地 Tag/Feed/Entry UUID，应以规范化标签名、Feed URL 和 Entry sourceKey 表达。version 2 schema、preview/restore 与 UI 挂载由父任务统一实现。
- R12：不实现 AI 标签建议、自动主题建议、规则触发打标、OR/matchMode、层级标签或未接通的入口；未来 OR 语义不预留协议字段。

## Public Behavior

| Interface | Input / action | Expected outcome |
| --- | --- | --- |
| Tag CRUD | 创建、列出、带 expectedVersion 重命名/删除 | 名称规范化、稳定排序、并发冲突和引用阻断均可观察 |
| Entry tags | 单篇 Entry + tagIds + add/remove | 原子返回请求身份与真实 assignment 变化数 |
| Explicit batch | 明确选择的 entryIds + tagIds + add/remove | 任一非法目标整批回滚；幂等重复返回 0 |
| Feed defaults | Feed + tagIds + add/remove | 只改变未来 Entry 的默认映射，不追溯修改历史 |
| Backfill | 当前默认 tagIds 的 preview 后 confirm | preview 零写入；confirm 原子回填并返回真实 Entry/assignment 数 |
| Reading page | ReadingScope + 可选 tagIds + cursor | 标签 AND P2 scope/state/archive；稳定分页且游标不可跨过滤器复用 |

## Acceptance Criteria

- [ ] AC1：真实只应用到 migration `011` 的文件数据库升级到 `012` 后，三类表、约束、索引与迁移记录正确；重复 initialize 幂等，旧 Entry/P2 状态/位置/正文事实保持不变。
- [ ] AC2：NFKC、空白折叠、大小写重名、同名重命名、过期 version 和被引用删除均有 contracts/repository/route 测试；冲突不会改写既有 Tag 或关系。
- [ ] AC3：单篇和显式批量 add/remove 在真实 SQLite 中覆盖幂等、多个 Tag、部分缺失 Entry/Tag、外键和整批回滚；响应 ID 集合与请求精确绑定，`affectedCount` 是 assignment 实际变化数。
- [ ] AC4：Feed 默认标签 add/remove 跨关闭重开保持；新增默认不回填旧 Entry，移除默认不清理旧 assignment。
- [ ] AC5：同一 Feed 写事务中，只有 `insertedEntryIds` 获得当前默认标签；revised/unchanged 不变，默认标签 materialize 失败会连同 Entry/revision 写入一起失败。
- [ ] AC6：历史回填 preview 零写入；confirm 只接受当前默认标签并原子回填，覆盖 0 候选、幂等确认、预览后并发变化和真实影响数。
- [ ] AC7：inbox/unread/feed/folder/favorite/later/archive 与 tagIds AND 组合遵守既有 archived/filter/sort 语义；缺失 Tag、坏游标和跨 tag filter 游标显式失败，稳定翻页无重复或遗漏。
- [ ] AC8：Tag 不进入 ReadingScope、ReadingEntryCommand、scope position 或 scope command contracts；不带 tagIds 的 P2 contracts 与行为回归通过。
- [ ] AC9：Desktop action 二次解析响应并校验请求身份；组件覆盖键盘 Escape、明确选择、确认回填、失败保留状态和过期响应失效。父任务集成时只挂载这些独立组件，不复制协议或状态机。
- [ ] AC10：父任务收到 reading-data version 2 的标签/默认标签身份与事实清单；本分支不修改 version 1 schema、不导出本地 UUID。
- [ ] AC11：contracts/server/desktop 最窄测试、`bun run check`、`bun run check:residue`、`git diff --check` 通过；涉及真实挂载后的最终父任务还需 desktop package 与 packaged Electron E2E。

## Dependency Gates

- 开始产品代码前，revision 子任务必须已合入并冻结 `EntryChangeSet { insertedEntryIds, revisedEntryIds, unchangedEntryIds }` 以及同事务 consumer 入口；若只有事务提交后的通知，本任务必须停止并回到父任务 Checkpoint A，不能用第二次补写或静默重试代替原子性。
- migration `010`、`011` 必须已合入后才能添加 `012`；不得在本分支复制临时 migration 或重编号。
- 父任务保留 `packages/contracts/src/index.ts` 公共 query 区、server route/app 聚合、Desktop router/FeedWorkspace/Sidebar/ArticlePane/SelectionActionBar/SourceDetailPane 和 reading-data version 2 的最终集成所有权。

## Out of Scope

- AI/模型标签建议、规则自动打标、多人共享、跨设备同步、层级标签和通用知识图谱。
- 多标签 OR、自定义 matchMode、标签颜色/图标、标签合并与任意规则语言。
- 修改原始 Feed category、刷新 revised/unchanged Entry 的标签、删除默认项时追溯清理文章标签。
- 本子任务独立挂载父任务共享 UI 热区，或独立升级 reading-data version 1。
