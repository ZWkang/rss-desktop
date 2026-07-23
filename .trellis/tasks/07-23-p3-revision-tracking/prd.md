# P3 文章修订追踪

## Goal

把同一 Feed 文章后续出现的实质内容变化保存为可追溯版本，让用户查看版本时间、来源和确定性差异，同时保持现有阅读事实与本地搜索一致。

## Background

- 当前 Feed 刷新以 `(feed_id, source_key)` 去重；同一 `sourceKey` 再次出现时会被忽略，因此已发布文章的内容更新不会进入本地数据库。
- 当前新 Entry、默认阅读状态和搜索投影已在同一 Feed 写事务内提交；本任务是 P3 第一前置任务，独占这条事务的分类与修订改造。
- 父任务固定 migration 顺序为 `010` 修订、`011` 网页正文、`012` 标签、`013` 进阶检索、`014` 保存搜索/规则、`015` 近重复。本任务必须先冻结 revision identity 与 `EntryChangeSet`，后续任务只能消费，不能平行改写 Entry insert/update。

## Requirements

- R1：Feed 创建和成功刷新必须产出互斥、无重复的
  `EntryChangeSet { insertedEntryIds, revisedEntryIds, unchangedEntryIds }`。三个集合只覆盖本次解析结果；未出现在本次 Feed 文档中的历史 Entry 不删除、不分类。
- R2：migration `010` 为每篇 Entry 建立稳定、可重开复用的 revision identity、连续版本序号、内容 hash、`feed` 来源、来源更新时间、发现时间和当前版本标记。升级前已有 Entry 回填为版本 1，相同语义内容连续刷新不得新增版本，内容回退到历史值仍产生新的连续版本。
- R3：修订判定只依据用户可观察的文章字段与安全正文文本；仅 `updatedAtMs` 改变、HTML 标签/属性或空白变化但可见文本不变时归为 unchanged。网页正文提取继续由 migration `011` 独立保存并绑定本任务的 base revision identity，不能写成 `feed` 修订。
- R4：revised Entry 保留原 `entry.id`、`feedId`、`sourceKey` 和 `createdAtMs`，把确认的新快照设为当前版本，并在同一事务更新现有搜索投影。`updatedAtMs` 不作为修订判定权威；当前版本按本地发现顺序选择，不按可能缺失或倒退的来源时间选择。
- R5：插入、修订、阅读状态、搜索投影、Feed 元数据和 validators 任一步失败时整笔 Feed 写事务回滚。抓取、解析、revision materialization 或完整性校验失败必须显式暴露，不能覆盖最近成功版本或返回 unchanged。
- R6：修订不得创建、重置或改写 Entry 的已读、收藏、稍后读、归档、正文位置和时间线位置；后续标签事实也只能由标签任务消费 change-set 后写入。
- R7：所有修订永久保留，不在 P3 自动压缩、覆盖或按数量/时间清理。删除 Feed/Entry 时才按现有级联语义删除其修订；未来保留策略必须另立产品决策和数据迁移。
- R8：共享契约提供严格的修订摘要、详情、分页和差异结构。Server 提供按 Entry 查询的版本列表与单版本详情，首版没有基准差异，后续版本默认与直接前一版比较；不存在的 Entry/Revision、坏游标和完整性损坏分别显式返回稳定错误。
- R9：差异只比较标题、作者、摘要、原文 URL、发布时间和安全提取的可见正文，输出稳定的 equal/insert/delete 文本片段；不得执行、加载或直接渲染外部 HTML。
- R10：Desktop action 与 IPC 必须重新解析响应并绑定请求的 Entry/Revision。子任务交付可独立验收的修订历史 Dialog：版本倒序、当前版本、来源/时间、差异、加载/空/错误/重试和所选版本原文入口；父任务是唯一共享 UI 热区 integrator，负责把 Dialog 挂入 Article topbar。
- R11：Feed 刷新公共结果保留现有 `insertedEntryCount`，并增加 revised/unchanged 计数；存在 inserted 或 revised 时状态为 `updated`。Desktop 刷新反馈不得把“修订”误报成“新增”或“无更新”。

## Observable Behavior Slices

| Slice | Public interface | Input / action | Expected outcome | Real boundary / mock boundary |
| --- | --- | --- | --- | --- |
| B1 迁移 | `createDatabase().initialize()` | 真实只应用到 `009` 的文件库 | 每个旧 Entry 恰有一个当前版本，重开 identity 不变，P2 状态/位置/搜索事实保留 | 使用真实临时 SQLite；不 mock migration/materializer |
| B2 创建 | `FeedRepository.createFeed` | 新 Feed 与多个 Entry | 全部 ID 位于 inserted，初始 revision、reading state、search document 同事务提交 | 使用真实 SQLite；失败用 trigger 注入 |
| B3 刷新分类 | `FeedRepository.recordSuccessfulFetch` | 同一 `sourceKey` 的相同、变化和回退内容 | 输入 Entry 被精确分为 inserted/revised/unchanged；回退产生新 sequence | 使用真实 SQLite；不 mock hash/分类 |
| B4 原子失败 | `FeedRepository.recordSuccessfulFetch` | revision 或 projection 写入失败 | Feed、Entry、revision、reading state、projection 和 validators 全部保持上次确认值 | 使用真实 SQLite trigger；不吞错 |
| B5 查询与差异 | revision HTTP routes | 分页列表、详情、坏 cursor、错配 ID | 严格契约响应；详情只与前一版本比较且输出安全稳定片段 | Hono `app.request` + 真实 repository；不 mock diff |
| B6 Desktop | revision action / IPC / Dialog | 打开、切换版本、失败重试、快速切换 Entry | 只显示当前请求事实；旧响应失效；原文经现有安全外链动作打开 | action/IPC 可 mock loopback；Dialog mock action，不 mock组件状态机 |
| B7 打包验收 | packaged Electron | 受控 Feed 用相同 `sourceKey` 发布变化并刷新 | UI 显示修订计数与版本差异，重启后版本仍可读 | 真实 `app.asar`、sidecar、SQLite 与受控 HTTP |

## Acceptance Criteria

- [ ] AC1（R1-R4）：创建与刷新对每个输入 Entry 产生唯一分类；连续相同、仅来源时间变化和仅 HTML 表现变化不新增版本，实质变化与内容回退产生连续、稳定 revision。
- [ ] AC2（R2、R5-R7）：真实 `009 → 010` 文件升级、重复 initialize、关闭重开、缺失/损坏/孤儿/多 current revision 和写入失败均有 SQLite 证据；最近成功版本与全部 P2 用户事实不受损。
- [ ] AC3（R4-R6）：revised Entry、当前 revision 和六字段搜索投影严格一致；刷新前后的已读、收藏、稍后读、归档、正文位置和时间线位置逐项相等。
- [ ] AC4（R8-R9）：contracts、repository/service 和 HTTP route 覆盖列表、分页、首版、后续差异、中文、空字段、坏 cursor、错配 Entry/Revision 与稳定 404/500；差异不执行或加载 HTML。
- [ ] AC5（R10-R11）：Desktop action/IPC 拒绝畸形或错配 success；Dialog 覆盖 loading/empty/error/retry/快速切换/当前版本/来源时间/差异/原文；刷新反馈正确区分新增、修订和无变化。
- [ ] AC6：最窄 contracts/server/desktop 测试、全仓 `bun run check`、`bun run check:residue`、desktop package、真实 packaged Electron E2E 与 `git diff --check` 全部通过。
- [ ] AC7：向父任务交付冻结的 migration `010`、revision identity、hash projection、current selection、`EntryChangeSet` 与 UI mount contract；其他 P3 子任务没有新增平行 revision schema 或 Feed 写事务 side effect。

## Out of Scope

- migration `011` 网页正文抓取、重试和网页正文版本；本任务只定义它必须绑定的 base revision identity。
- 标签、默认标签、保存搜索/规则、进阶检索索引和近重复聚合的实际写入。
- AI 变化总结、事件时间线、跨来源观点变化分析和 P4/P5 模型调用。
- 自动删除、压缩或合并历史修订，以及任意两版自由比较。
