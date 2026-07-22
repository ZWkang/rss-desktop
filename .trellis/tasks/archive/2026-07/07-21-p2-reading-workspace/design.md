# P2 阅读工作台总体技术设计

## 1. 设计目标与父任务边界

本文件只固定六个子任务共享的技术边界、依赖和集成验收。父任务不直接实现产品代码；每个子任务独立完成 contracts、server、desktop 的纵向切片并通过自身质量门后归档。

P2 沿用当前本地链路：

```text
Feed/OPML 输入
  -> server parser/service
  -> SQLite 原始 Feed/Entry 与独立用户状态
  -> Hono HTTP + @agent-collab/contracts
  -> Electron main IPC + Renderer action
  -> FeedWorkspace 三栏阅读工作台
```

不得让 Renderer 直连 SQLite/sidecar，不得让 desktop/server 各自定义平行 DTO，不得修改根 `design.md`。

## 2. 数据所有权

| 数据 | 所有者 | P2 规则 |
| --- | --- | --- |
| `feeds` / `entries` | Feed 抓取域 | 保存来源内容；刷新既有 Entry 不得修改用户状态 |
| `entry_reading_states` | 阅读状态域 | 以 `entry_id` 一对一保存已读；后续迁移增加收藏、稍后读、归档时间 |
| `entry_reading_positions` | 阅读位置域 | 以 `entry_id` 保存 0–1 正文进度和更新时间 |
| `reading_scope_positions` | 阅读位置域 | 以稳定 scope key 保存时间线锚点 Entry，而非窗口像素 |
| `entry_search_documents` | 搜索派生域 | 保存 P2 确定性普通包含检索所需的规范化纯文本；不是 FTS/向量占位 |
| `folders` / `feeds.folder_id` | 文件夹域 | 持久保存空文件夹；重命名/移动在事务内同步整棵子树 `path_key` |

阅读状态只通过 JOIN 形成公开的 `ReadingEntry` 视图；不把状态列回写到原始 `entries`。迁移前已有 Entry 回填为已读；迁移后每个新 Entry 与一条默认未读状态在同一事务创建。命中 `(feed_id, source_key)` 的刷新只更新来源内容，不重建用户状态或位置。

## 3. 共享公共契约

contracts 提供并由所有层解析：

- `EntryReadingState`、`ReadingEntry`、稳定游标页和 `ReadingScope` 判别联合。
- 阅读操作命令及单篇/显式批量/当前范围全部已读结果；结果包含服务端确认状态和真实 `affectedCount`。
- 左栏 `ReadingCounts`，明确区分未归档总数、未归档未读、跨归档收藏、未归档稍后读、归档总数。
- 文件夹与来源编辑 request/result、阻塞删除详情、递归范围语义。
- 正文进度与时间线锚点 read/write result。
- 基础搜索 query/page；搜索词进入 query schema，不进入通用 scope 游标的隐式字符串拼接。
- 阅读数据备份格式、预检和恢复结果；版本从 `1` 开始，未知版本显式拒绝。

每个 HTTP 响应继续使用现有 success/error envelope 和 request id；Electron IPC 只转发已验证的对象；Renderer action 负责把 error envelope 变为可见错误。

## 4. 阅读范围与排序

统一 scope 语义：`inbox`、`unread`、`favorite`、`later`、`archive`、`feed(feedId)`、`folder(folderId)`；`search(query)` 使用专用搜索契约。folder 递归包含自身和全部后代 folder 的 Feed。

- inbox/unread/feed/folder/search：`entries.created_at_ms DESC, entries.id DESC`。
- favorite：`starred_at_ms DESC, entry_id DESC`。
- later：`saved_for_later_at_ms DESC, entry_id DESC`。
- archive：`archived_at_ms DESC, entry_id DESC`。

游标编码当前 scope 所需的排序值与 Entry id；错误或不匹配游标显式失败。收件箱、未读、来源、文件夹、稍后读排除归档；收藏和搜索包含归档。

## 5. 写入一致性与失败行为

- 单篇与显式批量阅读状态操作在 server transaction 中执行，返回提交后的状态；客户端只用成功响应更新列表和计数。
- 归档命令原子完成：设置归档时间、设置已读、清除稍后读、保留收藏。取消归档只清除归档时间。
- 当前范围全部已读由 server 根据 scope 直接更新跨分页集合，确认前先查询真实候选数量，提交后返回实际 changes。
- 点击未读条目先打开已经加载的正文，再发起标记已读；失败时保留未读事实并在阅读区提供同操作重试，不关闭正文。
- 状态成功导致条目离开当前过滤列表时只移除中栏行；右栏持有当前已加载 `ReadingEntry` 快照并合并服务端确认的新状态，直到用户切换范围或文章。
- 所有失败保持显式；不得通过 optimistic fake state、吞错或自动阻断其他阅读操作制造成功假象。

## 6. 文件夹、搜索与可移植性

文件夹写入由 repository 先加载并验证整棵树，再在事务内执行。移动拒绝自身/后代目标和同父同名冲突；删除只允许直接来源数和直接子文件夹数都为零。OPML parser/preview 保留所有 folder outline，确认导入才创建；export 从持久化 folders 构造完整树，所以空层级可往返。

基础搜索使用 server 已有直接依赖 `parse5@8.0.1` 将 `contentHtml` 转成不执行脚本的纯文本，结合标题、作者、Feed 标题、摘要和 `contentText` 生成 NFKC + 小写的搜索文档。SQLite 用确定性 `instr` 普通包含匹配；不启用 FTS、分词扩展、向量或相关度排序。

阅读数据导出由 server 生成版本化 JSON document，Electron 文件协调器沿用 OPML 的原生选择/原子保存边界。文章身份为规范化 Feed URL + `sourceKey`；预检无写入，确认恢复在单事务中只覆盖备份包含且成功匹配的文章与 scope position，重复恢复幂等。

## 7. 迁移与回滚

迁移只向前追加，顺序与子任务一致：

1. 阅读状态表、已有 Entry 已读回填和新 Entry 未读原子创建。
2. 收藏/稍后读/归档时间列及相应索引。
3. 文件夹编辑所需唯一性/树更新能力（优先复用既有表，不重写旧 migration）。
4. 正文和 scope 位置表。
5. P2 搜索派生表及已有 Entry 可验证回填。
6. 备份无新业务表；复用最终状态/位置 schema。

应用代码回滚不得删除已进入用户数据库的列或表。新版本读取旧库必须经 initialize 完整升级；迁移失败阻止 sidecar ready 并暴露原错误。

## 8. 并行所有权与集成检查点

- 阅读状态基础由主会话完成全量质量门复验；其公开 state/page/count/command 形状是第一波共同基线。
- 收藏批量流拥有阅读状态后续 migration、`ReadingRepository` / reading service/routes、desktop reading actions 与状态/批量 UI。
- 文件夹流拥有 folder repository/service/routes、OPML parser/import/export 与文件夹 UI；接入递归 `ReadingScope`、reading counts/commands 或 `FeedWorkspace` 前先与收藏批量流对齐公共契约。
- 位置流拥有 position migration/repository/service/routes/actions；可以先完成持久化和跨层契约，folder scope 与 `FeedWorkspace` 接线在文件夹/收藏公共形状稳定后完成。
- 搜索流拥有 search projection、query/repository/routes/actions；ReadingEntry 的归档状态和 `FeedWorkspace` 搜索入口在收藏批量集成检查点后接线。
- 数据迁移流可以先完成版本化 document/parser/serializer，但数据库恢复与 Electron 文件流程必须等待最终 state/position/folder 格式稳定。

所有并行流不得回退或重写其他流已经进入工作树的改动。共享 `packages/contracts/src/index.ts`、`packages/server/src/db/schema.ts`、路由/IPC 聚合文件和 `FeedWorkspace` 只允许追加式协调修改；每次跨所有权接线后运行相关流联合测试。

## 9. 集成验收

父任务最终只验证已归档子任务组合后的真实闭环：旧库迁移、创建新订阅、阅读/反向状态操作、批量、递归文件夹、重启位置恢复、跨归档搜索、导出/预检/恢复以及 OPML 空文件夹往返。最窄包测试之外必须通过 `bun run check` 与 `git diff --check`，并确认 P1 订阅/刷新/正文清洗/外链/媒体/OPML/诊断回归。
