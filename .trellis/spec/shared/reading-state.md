# 阅读状态与未读闭环

## 1. Scope / Trigger

- 触发条件：变更 Entry 持久化、阅读范围分页、阅读计数、单篇/范围命令、Folder 层级、reading IPC/action 或三栏阅读选择状态。
- 阅读状态是独立于 Feed 内容的用户事实。刷新、重新解析或重复订阅不能从 Entry 内容反推或覆盖它。

## 2. Signatures

- SQLite：`entry_reading_states(entry_id PRIMARY KEY, read_at_ms)`，`entry_id` 外键引用 `entries(id) ON DELETE CASCADE`。
- HTTP：`GET /api/reading/entries?scope=&feedId=&folderId=&limit=&cursor=`、`GET /api/reading/counts`、`GET /api/reading/scope-unread-count?scope=&feedId=&folderId=`、`POST /api/reading/entries/:entryId/commands`、`POST /api/reading/scope-commands/preview`、`POST /api/reading/scope-commands`。
- Desktop IPC：`reading.listEntries(query)`、`reading.getCounts()`、`reading.getScopeUnreadCount(scope)`、`reading.commandEntry({ entryId, command })`、`reading.previewScopeCommand({ scope, command })`、`reading.commandScope({ scope, command })`。
- Scope：`inbox | unread | feed(feedId) | folder(folderId)`；单篇 command：`mark-read | mark-unread`；范围 command 当前只允许 `mark-read`。

## 3. Contracts

- `Entry` 不包含用户阅读状态；跨边界组合统一使用 `{ entry, state }`，并验证 `entry.id === state.entryId`。
- `isRead` 必须与 `readAtMs !== null` 完全一致。所有 reading DTO 拒绝未知字段，不为归档、收藏或搜索预留占位值。
- `005_entry_reading_state` 把升级前已有 Entry 以 `created_at_ms` 回填为已读；迁移后新 Entry 在 Feed 写事务内创建 `read_at_ms = NULL`。重复刷新命中既有 Entry 时不触碰状态。
- 四个范围统一按 `createdAtMs DESC, id DESC` 游标分页。Folder scope 通过 recursive CTE 包含目标 Folder 与全部后代；page、unread count、mark-read preview 和 commit 必须使用同一个范围 predicate。游标缺字段、类型错误或负时间必须显式拒绝；缺状态行是完整性错误，不能静默当未读。
- 计数直接聚合同一 repository 事实。命令事务验证 Entry 与状态行，使用服务端时间，返回提交后的 state 与 counts；重复命令幂等。
- scope unread count 返回 `{ unreadCount }`；范围 preview 只读并返回 `{ candidateCount }`；commit 在一个 transaction 内只更新当前范围内未读项并返回 `{ affectedCount, counts }`。Folder 不存在时不能把范围当成空集合。

## 4. Validation & Error Matrix

### Desktop State Machine

- 初次进入和真实范围切换清空正文选择；重复点击当前范围是 no-op。刷新、加载更多只更新列表，不自动选中，也不关闭已打开正文。
- 点击行先打开已加载正文，再异步标记已读。成功后才更新状态和计数；失败保留正文、原状态和可重试错误。
- 未读范围内标记已读会移除中栏行，但右栏继续持有独立正文快照；标记未读按稳定顺序放回。
- 范围切换使旧分页响应失效，刷新或重试启动整页重载时也要丢弃此前的加载更多结果。旧范围发起的命令若已提交，重新加载当前范围以取得服务端事实；pending 状态按 Entry id 独立维护，不能被另一篇命令提前清除。
- 计数请求独立于列表；计数失败保留最后确认值且不阻断列表。后续命令返回真实计数时清除旧计数错误，较早的计数请求不得覆盖新结果。
- Folder disclosure、Folder scope 选择和操作菜单相互独立。单篇或范围命令成功后必须重读当前列表、全局 counts 与递归 Folder counts；较旧的 Folder count 请求不得覆盖更新后的 Folder facts。mutation 后事实重读部分失败时明确报告部分成功，不能伪装成全量同步。

### Error Matrix

| 条件 | 结果 |
| --- | --- |
| scope、feedId、limit、cursor 或 command 非法 | `400 INVALID_REQUEST`，包含 request id |
| 命令 Entry 不存在 | `404 ENTRY_NOT_FOUND`，包含 request id |
| Folder scope 不存在 | `404 FOLDER_NOT_FOUND`，包含 request id |
| Entry 缺状态行 | 全局 `500 INTERNAL_SERVER_ERROR`，不得返回空列表或默认未读 |
| IPC 返回畸形 success/error DTO | action schema 解析失败，不进入组件 |
| 标记已读/未读失败 | 正文保留、状态不伪造、错误与重试可见 |

## 5. Good / Base / Bad Cases

- Good：选择多层 Folder 后，page、未读数、preview 和 commit 覆盖完全相同的自身与后代 Entry；确认全部已读后列表和各级 Folder 数量都从服务端事实重读。
- Base：空 Folder、零候选范围、重复 mark-read、同毫秒 Entry、快速切换范围和部分计数刷新失败都有确定结果，不自动选中正文。
- Bad：Folder 不存在、坏游标、Entry 缺状态、过期分页/计数响应和 mutation 后部分 facts 失败都必须显式暴露，不能返回空范围或覆盖较新事实。

## 6. Tests Required

- Contracts：状态一致性、Entry/state id 一致性、四种 scope/query/page/count/command 合法与非法输入、范围命令只允许 mark-read、未知字段拒绝。
- Database：真实文件型 004 升级与重复 initialize、外键级联、新订阅/OPML/刷新未读、duplicate 保留状态、状态插入失败整笔回滚。
- Repository/route：范围过滤、递归 Folder 多层 fixture、同一范围的 page/count/preview/commit、并列时间稳定分页、坏游标、缺状态行、幂等命令、真实计数、404/400/500 与 request id。
- Desktop：IPC 路径编码和 schema 解析；无自动选中、点击先开正文、失败重试、未读移除/恢复、same-scope no-op、Folder disclosure/选择独立、列表 reload 保留正文、计数独立失败、快速切换 pending 与过期分页/Folder count 响应。

## 7. Wrong vs Correct

### Wrong

```ts
// 用当前页或 Folder 的直接 Feed 数估算递归未读数。
const unread = entries.filter((item) => !item.state.isRead).length;

// preview 与 commit 各写一套 Folder 后代遍历。
```

### Correct

```ts
// page、count、preview、commit 共用 repository 的 recursive Folder scope predicate。
const preview = readingRepository.previewScopeCommand({ scope, command: 'mark-read' });
const result = readingRepository.commandScope({ scope, command: 'mark-read' }, nowMs);
```
