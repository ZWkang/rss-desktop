# 正文与时间线位置恢复闭环

## 1. Scope / Trigger

- 触发条件：变更正文滚动容器、阅读范围切换、位置 IPC/action、阅读窗口查询、Entry 刷新或 SQLite reading schema。
- 正文位置和时间线位置是独立于 Feed 内容、阅读状态与搜索词的用户事实。恢复只能在用户明确打开 Entry 或明确进入阅读范围后发生，不能自动选择或打开文章。

## 2. Signatures

- SQLite：`entry_reading_positions(entry_id PRIMARY KEY/FK, progress, updated_at_ms)`；`reading_scope_positions(scope_key PRIMARY KEY, scope_kind, scope_ref_id, anchor_entry_id FK ON DELETE SET NULL, updated_at_ms)`。
- Migration：`008_reading_positions`，位于 `007_folder_editing` 之后。
- HTTP：`GET|PUT /api/reading/entries/:entryId/position`、`GET|PUT /api/reading/scope-position`、`GET /api/reading/anchor-window?scope=&feedId=&folderId=&anchorEntryId=&limit=`。
- Desktop IPC：`reading.getEntryPosition`、`reading.saveEntryPosition`、`reading.getScopePosition`、`reading.saveScopePosition`、`reading.getAnchorWindow`。
- Repository：`get/saveEntryReadingPosition`、`get/saveReadingScopePosition`、`getReadingAnchorWindow`。

## 3. Contracts

- 正文位置为 `{ entryId, progress, updatedAtMs }`，`progress` 必须是有限数且处于 `0..1`；不可滚动正文保存 `0`。只有 progress 真正变化时更新时间，相同值重复保存保持幂等。
- 时间线位置为 `{ scope, anchorEntryId, updatedAtMs }`。scope 只允许 `inbox | unread | favorite | later | archive | feed(feedId) | folder(folderId)`，通过 `canonicalizeReadingScope()` 生成稳定 key；Feed/folder ID 是 key 的一部分，不能串位。相同 anchor 重复保存保持幂等。
- anchor window 输入 `{ scope, anchorEntryId, limit }`，`limit` 为 `1..100`。`available` 必须包含 anchor、同一范围的稳定窗口、`nextCursor` 与 `hasNewerEntries`；anchor 仍存在但已离开当前过滤范围时返回 `{ status: 'unavailable', anchorEntryId }`，不是错误或静默空页。
- inbox/unread/feed/folder 窗口使用 Entry created time；favorite/later/archive 使用各自 collection timestamp。窗口过滤、排序与普通阅读分页必须复用同一 reading view 事实。
- Desktop action 在 schema parse 后继续绑定请求身份：Entry position 的 `entryId`、scope position 的 canonical scope 与保存时的 `anchorEntryId`、anchor window 的 `anchorEntryId` 必须匹配请求。同一 Entry 或 canonical scope 的写入在 action 层串行执行真实 IPC，旧进度不能后到覆盖新进度。
- 进入 scope 时无记录则加载最新页；有记录则请求一次 anchor window。available 恢复中栏锚点但保持正文为空；unavailable 显示“原位置已不在当前列表，已回到最新”。“回到最新”意图绑定具体 scope，快速切换不能跳过另一 scope 的恢复。
- IntersectionObserver 跨回调维护所有仍可见行，再选最靠近容器顶部的 Entry；离开 scope 前保存该 anchor，不保存像素。Renderer 禁止无界翻页寻找 anchor。
- 用户明确打开 Entry 后才读取并应用正文 progress。程序化 scroll 不算用户滚动；远程图片布局变化只允许在用户尚未滚动时再应用一次。用户滚动采用节流保存，切换 Entry/scope 和卸载前 flush。

## 4. Validation & Error Matrix

| 条件 | 结果 |
| --- | --- |
| progress 非有限数或不在 `0..1`、scope/ref/limit 非法 | `400 INVALID_REQUEST` |
| Entry、Feed 或 Folder 不存在 | `404 ENTRY_NOT_FOUND` / `FEED_NOT_FOUND` / `FOLDER_NOT_FOUND` |
| scope position 无记录或 anchor 已被删除并由 FK 清空 | 返回 `position: null`，加载最新页 |
| anchor 存在但已离开 unread/archive 等当前过滤范围 | `200 available=false` 语义，即 `status: 'unavailable'`，提示后加载最新页 |
| HTTP/IPC success 的 Entry、scope 或 anchor 身份与请求不符 | Desktop action 抛错，不应用响应 |
| 正文或时间线位置读写失败 | 显示非阻断 notice 与真实重试；保留阅读、状态操作、导航和最后确认事实 |
| 较旧异步恢复、观察或写入完成得更晚 | 不得覆盖当前 Entry/scope 或更新的位置 |

## 5. Good / Base / Bad Cases

- Good：用户打开长文后滚动、切换并重启应用，再次明确打开同一 Entry 时恢复相对位置；回到某 scope 时从旧 anchor 窗口继续，但右栏仍为空。
- Base：progress 为 0/1、正文不可滚动、scope 无位置、相同位置重复保存、新 Entry 插入、同毫秒排序都产生确定结果。
- Bad：锚点因已读/归档离开过滤范围、图片晚加载、快速 scope 切换、IntersectionObserver 分批回调、并发保存或畸形 success 都不能自动开文、串 scope、回退旧进度或伪造保存成功。

## 6. Tests Required

- Contracts：progress 0/1/越界、七 scope/ref、canonical key、position nullable response、available 必含 anchor、unavailable、limit 与未知字段拒绝。
- Database：真实 007 文件库升级到 008、migration 幂等、FK/check、相同值幂等、七 scope 与 Feed/folder ID 隔离、close/reopen、刷新既有 Entry 不重置位置。
- Repository/route：七 scope available window、稳定并列排序、新 Entry 后 `hasNewerEntries`、过滤移除 unavailable、缺 Entry/Feed/Folder、生产响应 schema 与服务索引。
- Desktop action/IPC：路径编码、请求/响应身份绑定、同 identity 并发写串行、结构化错误和 malformed success。
- Desktop UI：无自动选择/开文、progress 0/1/不可滚动、节流与 flush、保存失败固定可见并可重试、程序化/用户滚动区分、图片只重放一次、跨批首可见 anchor、available/unavailable、回到最新与快速 scope 切换。
- 收尾：`bun run check`、desktop `package`、真实 `app.asar` E2E、`git diff --check`，并确认无 Electron/sidecar 残留。

## 7. Wrong vs Correct

### Wrong

```ts
// 只看 response 形状；旧 scope/entry 的合法响应会污染当前状态。
return entryReadingPositionActionResultSchema.parse(await ipcCall()).data.position;

// 每批 observer 回调独立挑一个条目，会遗忘此前仍可见的更靠前行。
setAnchor(entries[0].target.dataset.entryId);
```

### Correct

```ts
const position = unwrap(entryReadingPositionActionResultSchema.parse(await ipcCall())).position;
if (position !== null && position.entryId !== requestedEntryId) throw new Error('position identity mismatch');

// 写入按 Entry/canonical scope 排队；observer 跨批维护可见集合后再挑容器顶部行。
return serializePositionWrite(positionQueues, canonicalIdentity, persist);
```
