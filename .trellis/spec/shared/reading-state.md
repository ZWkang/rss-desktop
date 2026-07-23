# 阅读状态、集合与批量闭环

## 1. Scope / Trigger

- 触发条件：变更 Entry 持久化、阅读范围分页、阅读计数、单篇/显式批量/范围命令、Folder 层级、reading IPC/action 或三栏阅读选择状态。
- 阅读状态是独立于 Feed 内容的用户事实。刷新、重新解析或重复订阅不能从 Entry 内容反推或覆盖它。

## 2. Signatures

- SQLite：`entry_reading_states(entry_id PRIMARY KEY, read_at_ms, starred_at_ms, saved_for_later_at_ms, archived_at_ms)`，`entry_id` 外键引用 `entries(id) ON DELETE CASCADE`。
- HTTP：`GET /api/reading/entries?scope=&feedId=&folderId=&limit=&cursor=`、`GET /api/reading/counts`、`GET /api/reading/scope-unread-count?scope=&feedId=&folderId=`、`POST /api/reading/entries/:entryId/commands`、`POST /api/reading/entries/batch-commands`、`POST /api/reading/scope-commands/preview`、`POST /api/reading/scope-commands`。
- Desktop IPC：`reading.listEntries(query)`、`reading.getCounts()`、`reading.getScopeUnreadCount(scope)`、`reading.commandEntry({ entryId, command })`、`reading.commandBatch({ entryIds, command })`、`reading.previewScopeCommand({ scope, command })`、`reading.commandScope({ scope, command })`。
- Read scope：`inbox | unread | feed(feedId) | folder(folderId) | favorite | later | archive`；scope-command scope 只含前四种。
- 单篇/显式批量 command：`mark-read | mark-unread | star | unstar | save-for-later | remove-from-later | archive | unarchive`；范围 command 只允许 `mark-read`。

## 3. Contracts

- `Entry` 不包含用户阅读状态；跨边界组合统一使用 `{ entry, state }`，并验证 `entry.id === state.entryId`。
- read/starred/saved-for-later/archived 都以 nullable timestamp 为唯一持久化事实；每个 boolean 必须与对应 timestamp 是否非空完全一致。所有 reading DTO 拒绝未知字段，不为搜索或位置恢复预留占位值。
- `005_entry_reading_state` 把升级前已有 Entry 以 `created_at_ms` 回填为已读；迁移后新 Entry 在 Feed 写事务内创建 `read_at_ms = NULL`。重复刷新命中既有 Entry 时不触碰状态。
- `006_reading_collections` 在 005 后、007 前增加三个 collection timestamp 与 partial indexes。旧库测试必须从只应用到 005 的真实文件数据库升级，验证迁移顺序、旧状态保留、索引和幂等，不能先运行当前完整 initialize。
- inbox/unread/feed/folder 按 `createdAtMs DESC, id DESC` 并排除 archived。Folder scope 通过 recursive CTE 包含目标 Folder 与全部后代；page、unread count、mark-read preview 和 commit 必须使用同一个范围 predicate。favorite 包含 archived 并按 `starredAtMs DESC, id DESC`；later 排除 archived 并按 `savedForLaterAtMs DESC, id DESC`；archive 只含 archived 并按 `archivedAtMs DESC, id DESC`。游标绑定完整 scope；跨范围、缺字段、类型错误或负时间必须显式拒绝。
- 计数直接聚合同一 repository 事实，返回 `{ inbox, unread, favorite, later, archive }`。单篇命令 transaction 验证 Entry 与状态行，使用服务端时间，返回提交后的 state 与 counts；重复设置幂等，取消后重新设置使用新时间。
- archive 原子设置 `archivedAtMs`、将未读变为已读、清空 later、保留 starred。归档后四组状态仍是独立用户事实：允许显式 `mark-unread` 与 `save-for-later`，且条目继续保持 archived。unarchive 原子清空 archived、恢复为已读并清空 later，保留 starred；不能把归档期间显式设置的未读或稍后读带回收件箱。
- 显式批量请求的 `entryIds` 非空、唯一且没有任意条数上限。repository 在一个 transaction 内先验证全部 ID，再应用同一命令；任一缺失整批回滚。响应 items ID 唯一且必须与请求集合精确相同，`affectedCount <= items.length` 并只统计前后 state 实际变化。
- scope unread count 返回 `{ unreadCount }`；范围 preview 只读并返回 `{ candidateCount }`；commit 在一个 transaction 内只更新当前范围内未读项并返回 `{ affectedCount, counts }`。Folder 不存在时不能把范围当成空集合。

## 4. Validation & Error Matrix

### Desktop State Machine

- 初次进入和真实范围切换清空正文选择；重复点击当前范围是 no-op。刷新、加载更多只更新列表，不自动选中，也不关闭已打开正文。
- 点击行先打开已加载正文，再异步标记已读。成功后才更新状态和计数；失败保留正文、原状态和可重试错误。归档正文仍必须暴露标记未读、稍后读和取消归档操作；“下一篇”在当前篇未读时先确认当前篇 `mark-read` 成功，再打开下一篇，失败时不得跳走。
- 状态变化使条目离开当前范围时移除中栏行并清除该条目的显式选择，但右栏继续持有独立正文快照。仍属于 favorite/later/archive 的单篇回填分别按对应 collection timestamp + id 重排，不能统一使用 createdAt。
- 范围切换使旧分页响应失效，刷新或重试启动整页重载时也要丢弃此前的加载更多结果。旧范围发起的命令若已提交，重新加载当前范围以取得服务端事实；pending 状态按 Entry id 独立维护，不能被另一篇命令提前清除。
- 计数请求独立于列表；计数失败保留最后确认值且不阻断列表。后续命令返回真实计数时清除旧计数错误，较早的计数请求不得覆盖新结果。
- 显式批量选择使用 `Set<entryId>`：加载更多保留，范围切换清空；失败保留选择和列表，成功只应用服务端确认 items 并清除这些确认项。批量浮层的主按钮按“全部已处于该状态”反转，混合选择必须通过溢出菜单继续提供 `mark-unread`、`unstar`、`remove-from-later`、`unarchive` 等显式反向命令。favorite/later/archive 不显示跨分页“全部”命令。
- 单篇与批量 mutation 共用单调版本。较旧响应不得覆盖较新 counts；发现过期响应时触发版本化服务端 count 重读。Desktop action 必须在 schema parse 后校验单篇响应 ID、批量响应 ID 集合与请求精确一致。
- Folder disclosure、Folder scope 选择和操作菜单相互独立。单篇或范围命令成功后必须重读当前列表、全局 counts 与递归 Folder counts；较旧的 Folder count 请求不得覆盖更新后的 Folder facts。mutation 后事实重读部分失败时明确报告部分成功，不能伪装成全量同步。

### Error Matrix

| 条件 | 结果 |
| --- | --- |
| scope、feedId、limit、cursor 或 command 非法 | `400 INVALID_REQUEST`，包含 request id |
| 命令 Entry 不存在 | `404 ENTRY_NOT_FOUND`，包含 request id |
| 批量 entryIds 为空、重复或 command 非法 | `400 INVALID_REQUEST`，零写入 |
| 批量任一 Entry 不存在 | `404 ENTRY_NOT_FOUND`，整批回滚、选择保留 |
| Folder scope 不存在 | `404 FOLDER_NOT_FOUND`，包含 request id |
| Entry 缺状态行 | 全局 `500 INTERNAL_SERVER_ERROR`，不得返回空列表或默认未读 |
| batch success 重复 ID、affectedCount 超界或 IDs 与请求不一致 | contract/action 解析失败，不更新组件事实 |
| IPC 返回其他畸形 success/error DTO | action schema 解析失败，不进入组件 |
| 单篇/批量命令失败 | 正文、选择和状态保留，错误与重试可见 |

## 5. Good / Base / Bad Cases

- Good：批量归档明确选择的多篇文章后，server 原子返回确认 states/真实 affectedCount/counts；行离开 inbox，选择清除，右栏文章仍可取消归档。收藏范围中的已归档文章保持可见。
- Base：空 Folder、零候选范围、重复设置、同毫秒 collection timestamp、批量 affectedCount=0、加载更多和快速切换范围都有确定结果，不自动选中正文。
- Bad：Folder/Entry 不存在、批量 ID 重复或响应错配、坏/跨范围游标、Entry 缺状态、过期分页/计数响应和 mutation 后部分 facts 失败都必须显式暴露，不能返回 partial success 或覆盖较新事实。

## 6. Tests Required

- Contracts：四组 boolean/timestamp 一致性、Entry/state id、七种 read scope、四种 scope-command scope、五入口 counts、八种命令、批量请求/响应一致性、未知字段拒绝。
- Database：真实文件型 004→005 和仅 005→006→007 升级、迁移顺序/索引/幂等、外键级联、新 Entry 未读、duplicate 保留状态、状态写入失败整笔回滚。
- Repository/route：七范围过滤、三集合排序、完整 scope 游标、递归 Folder page/count/preview/commit、单篇状态矩阵（含 archived 后 mark-unread/save-for-later 与 unarchive 复合语义）、批量原子性/实际变化数、坏输入、缺状态行、404/400/500 与 request id。
- Desktop：IPC 路径编码、response ID 绑定和 schema 解析；无自动选中、行/右栏正反向操作、归档正文操作可达、“下一篇”先确认当前篇已读、批量主/溢出命令、选择保留/清除/失败重试、same-scope no-op、Folder disclosure/选择独立、collection timestamp 重排、列表 reload 保留正文、快速切换 pending 与过期分页/count 响应。

## 7. Wrong vs Correct

### Wrong

```ts
// 信任形状合法但 IDs 不属于请求的 batch success。
const result = readingBatchCommandResponseSchema.parse(raw).data;
applyStates(result.items);

// 所有范围都按 Entry.createdAt 回填，破坏集合时间排序。
return entries.toSorted(byCreatedAt);

// 把 archived 当成锁死的终态，隐藏标记未读/稍后读并在备份 schema 拒绝组合状态。
if (state.isArchived) hideReadingStateActions();
```

### Correct

```ts
// schema parse 后仍绑定请求/响应身份；集合范围按自己的事实时间排序。
const result = await commandReadingBatch({ entryIds, command });
assertExactEntryIdSet(result.items, entryIds);
return upsertReadingEntry(entries, confirmedEntry, currentScope);

// archived 只是一组独立 timestamp；归档期间仍允许显式改变 read/later。
await commandReadingEntry(entryId, { command: 'mark-unread' });
await commandReadingEntry(entryId, { command: 'save-for-later' });
```
