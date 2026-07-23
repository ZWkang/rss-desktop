# 阅读数据备份与恢复闭环

## 1. Scope / Trigger

- 触发条件：变更阅读数据文档、阅读状态/正文位置/scope 位置导入导出、`/api/reading-data/*`、Electron 原生文件协调、IPC/action 或“全部来源”数据迁移 UI。
- version 1 只迁移已读、收藏、稍后读、归档、正文相对进度和时间线 scope 锚点。Feed/Folder/Entry 本体、OPML、媒体缓存、搜索 projection、FTS/分词/向量、设置与 AI 数据不在文档内。
- 这是 `contracts -> server -> authenticated loopback -> Electron main -> IPC -> Renderer` 的跨层闭环；预览必须零写入、零网络，确认恢复必须是单个 SQLite transaction。

## 2. Signatures

- HTTP：`GET /api/reading-data/export`、`POST /api/reading-data/preview`、`POST /api/reading-data/restore`。
- Service：`export(): ReadingDataExport`、`preview(document: string): ReadingDataPreview`、`restore(document: string): ReadingDataPreview`。
- Repository：`exportDocument(exportedAtMs)`、`preview(document)`、`restore(document, restoredAtMs)`。
- Desktop IPC：`readingData.selectImportFile()`、`confirmImport({ sessionId })`、`cancelImport({ sessionId })`、`exportToFile()`。
- SQLite：复用 `entry_reading_states`、`entry_reading_positions`、`reading_scope_positions`、`feeds.url`、`entries.source_key` 和 `folders.path_key`；不得为备份恢复增加持久化业务表。

## 3. Contracts

- 顶层文档严格为 `{ format: "agent-collab-reading-data", version: 1, exportedAtMs, entries, scopePositions }`，所有 object 拒绝未知字段；时间戳为非负安全整数，`articleProgress` 为有限 `0..1 | null`。
- Entry 稳定身份是 `{ feedUrl, sourceKey }`。Feed URL 必须先复用生产 Feed URL normalization，再判断重复和匹配；不得把本地 Feed/Entry UUID 写入文件。
- Entry state 同时保存 boolean 与 nullable timestamp，二者必须一致。read、starred、saved-for-later、archived 是四组独立事实；文档必须接受归档后显式形成的 unread 或 saved-for-later 状态，不能把 archive 命令刚执行后的初始组合误当成永久约束。
- portable scope 为五个全局范围、`{ kind: "feed", feedUrl }` 或 `{ kind: "folder", folderPath }`。Folder path 使用非空、无首尾空白的名称段数组；scope anchor 使用稳定 Entry 身份或 `null`，不得保存 scope/Folder/Entry UUID。
- parser 必须在生产 normalization 后再次执行 strict schema 和重复 identity/scope 校验。serializer 按 canonical key 的 code-unit 顺序排序，固定字段顺序、两个空格缩进并保留单个尾换行；不得使用受系统 locale 影响的 `localeCompare`。
- preview item 状态为 Entry 的 `changed | unchanged | unmatched`，以及 scope 的 `changed | unchanged | unmatched-scope | unmatched-anchor`；summary 必须由 items 重新计数，不能信任调用方数字。
- matched 文档事实是权威值：`false/null` 会清除本地状态或位置；备份中没有出现的本地 Entry/scope 保持不变。无法匹配的 Entry/scope/anchor 只进入明确 unmatched 结果，不创建 Feed、Folder 或 Entry。
- Renderer 只接收 `fileName`、`sessionId`、preview/result，不接收路径和原始文档。main process 保存 pending 原文；确认时把该原文重新交给 server 解析、resolve 和 restore，不能接受 Renderer 回传的 preview 或文档。
- 阅读数据 session 与 OPML session 类型隔离。失败保留 pending session 以便重试，成功或显式取消才清理；同一 session 并发确认复用同一个进行中 Promise。
- 原子保存统一使用目标同目录的独占临时文件：`open('wx') -> write -> sync -> close -> rename`。失败只清理已确认由本次创建的 temp，永不 `unlink` 目标；close/cleanup 失败必须与原错误一起显式暴露，并对完整路径脱敏。

## 4. Validation & Error Matrix

| 条件 | 结果 |
| --- | --- |
| HTTP body 非 JSON、不是严格 `{ document }` 或 document 为空 | `400 INVALID_REQUEST`，包含 request id |
| JSON 损坏、format/version/字段/数值或 boolean/timestamp 一致性非法 | `422 READING_DATA_INVALID_DOCUMENT` |
| Feed URL normalization 后出现重复 Entry identity 或 Feed scope | `422 READING_DATA_INVALID_DOCUMENT`，不得按先后项静默覆盖 |
| Entry、scope 或 anchor 在本地不存在 | preview/restore 返回明确 `unmatched*`，不联网、不创建业务对象 |
| 本地 Entry 缺 reading state、scope key 非 canonical、引用损坏或本地稳定身份重复 | 完整性错误继续抛出并返回 500，不能降级为空结果 |
| restore 任一步写入、删除或约束失败 | 整个 transaction 回滚，不得留下部分状态/位置 |
| session 不存在、已替换或类型不匹配 | `READING_DATA_IMPORT_SESSION_NOT_FOUND`，不得误用 OPML session |
| 原生 open/save dialog 取消 | 返回 `status: "canceled"`，不读写、不调用 restore |
| 文件读取、create/write/sync/close/rename/cleanup 失败 | 显式文件错误；保留重试所需 session，消息不泄露完整路径 |

## 5. Good / Base / Bad Cases

- Good：在 UUID 完全不同的新数据库中，用同一规范化 Feed URL + sourceKey 匹配 Entry，预览准确显示 changed/unchanged/unmatched；确认一次事务恢复，第二次恢复 `changedCount=0`。
- Base：空 entries/scopePositions、全局 scope、Feed/Folder scope、`anchorIdentity=null`、`articleProgress=null`、archived + unread、archived + saved-for-later、boolean/timestamp 清除和部分 unmatched 都有确定结果；本地额外事实保持不变。
- Bad：未知 version、未知字段、非有限或超安全整数、boolean/timestamp 矛盾、规范化后重复身份、损坏 folder path、缺失 reading state、保存中途失败都必须显式失败，不能报告部分成功。

## 6. Tests Required

- Contracts：合法全量/空文档、strict fields、version、四组 boolean/timestamp 一致性、archived + unread/saved-for-later 合法组合、有限进度/安全整数、规范化后重复 identity/scope、确定排序、字段顺序、尾换行与 parse/serialize round-trip。
- Server：真实文件 SQLite 覆盖 UUID 重匹配、archive 后 mark-unread/save-for-later 的真实 export、preview 前后 DB snapshot、零网络 counter、false/null 权威清除、absent local unchanged、scope/anchor unmatched、单事务回滚、幂等与 close/reopen。至少一条 public HTTP test 使用真实 repository/service/SQLite 完成 export -> preview -> restore -> second restore。
- Desktop：注入 dialog/filesystem/local-service 边界，覆盖 cancel、session 替换/类型隔离/并发、失败重试/成功清理、路径与原文隔离，以及 atomic create/write/sync/close/rename/cleanup 各失败点和 OPML 回归。
- UI：覆盖四类 summary、unmatched 明细、取消零副作用、confirm 锁定、错误/request id、重试和成功文件名；入口必须存在于真实“全部来源”数据迁移区。
- Package E2E：从真实 `app.asar` 启动并断言 OPML 与阅读数据四个迁移入口进入产物；系统 open/save dialog 的具体文件交互由 coordinator 边界测试负责。
- 收尾：`bun run check`、desktop package、packaged Electron E2E、`git diff --check`，并确认没有残留 Electron/sidecar 进程。

## 7. Wrong vs Correct

### Wrong

```ts
// 使用本地 UUID 匹配、信任 Renderer 的 preview，并做多笔独立写入。
await restoreEntries(rendererDocument.entries.map((entry) => entry.entryId));

// 排序结果依赖当前机器 locale；写失败时可能删除真实目标。
entries.sort((a, b) => key(a).localeCompare(key(b)));
await fs.unlink(targetPath);

// 把 archive 的初始复合动作误写成文档永久不变量，拒绝真实可达状态。
if (state.isArchived && (!state.isRead || state.isSavedForLater)) throw invalidDocument();
```

### Correct

```ts
// main 保存原文；server 重新 strict parse + normalize，并在 transaction 内重新 resolve 和写入。
const document = parseAndNormalize(pending.document);
return connection.transaction(() => {
  const plan = buildRestorePlan(connection, document);
  return applyRestorePlan(plan);
})();

// canonical key 使用稳定 code-unit 比较；只替换已完整同步并关闭的独占 temp。
const order = leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
await handle.sync();
await handle.close();
await fs.rename(temporaryPath, targetPath);

// 四组 timestamp 分别校验；archived 与 read/later 可以独立组合。
assertBooleanTimestampPairs(state);
```
