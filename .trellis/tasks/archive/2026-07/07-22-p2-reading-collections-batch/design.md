# 收藏、稍后读、归档与批量技术设计

## 1. Schema extension

新增 `006_reading_collections` migration，向 `entry_reading_states` 增加：

- `starred_at_ms INTEGER NULL`
- `saved_for_later_at_ms INTEGER NULL`
- `archived_at_ms INTEGER NULL`

为三个状态时间分别建立 `(timestamp DESC, entry_id DESC)` 的 partial index，并为未归档已读过滤建立实际查询计划需要的索引。不得把状态布尔值和时间戳双写成两个事实源。

## 2. Public interface under test

- 扩展 `EntryReadingState` 和 reading commands：star/unstar、save-for-later/remove-from-later、archive/unarchive。
- 扩展 scope：favorite、later、archive；`ReadingCounts` 增加全部五个阅读入口的产品计数。
- 显式批量：`{ entryIds, command } -> { items: confirmed states, affectedCount, counts }`。
- 范围预检：`{ scope, command: mark-read } -> candidateCount`；范围提交返回 `affectedCount/counts`。
- HTTP/IPC/action 均使用同一 schema；批量数组不能为空，重复 id 在契约层拒绝，不设置与产品无关的任意条数上限。

## 3. Command transaction

repository 以命令映射为单一状态转换源：

- archive：`archived_at_ms=now`、`read_at_ms=COALESCE(read_at_ms, now)`、`saved_for_later_at_ms=NULL`，不触碰 starred。
- unarchive：只清空 archived。
- 其他命令只改变目标列；重复设置保持原时间，只有取消后重新设置才使用新 now。

显式批量在一个 transaction 内验证所有 ids 存在且执行同一命令；任一非法 id 整批失败，不返回伪造 partial success。范围全部已读直接使用 scope WHERE 更新，不先把全部 ids 搬进 Renderer。

## 4. Query/UI behavior

ReadingRepository 根据 scope 选择排序键；游标包含 view kind、排序时间与 entry id，跨 view 使用显式拒绝。收件箱/unread/feed/folder 添加 `archived_at_ms IS NULL`；later 同时要求 saved 非空且未归档；favorite 不限制 archive；archive 要求 archived 非空。Folder 继续复用现有 recursive CTE，不另写一套后代遍历。

Renderer 用 `Set<entryId>` 保存显式选择，追加页不重置；范围改变才清空。成功响应合并 state/counts 并按当前 filter 移除行；失败保留选择。右栏 `openedEntry` 不依赖中栏数组存活。

范围全部已读先调用 preview action，再显示确认 Dialog；确认期间 scope 固定，提交仍由 server 按该 scope 计算，结果提示实际影响数。若期间状态变化，candidate 与 affected 可不同，UI 展示实际值，不伪造相等。现有 inbox/unread/feed/folder scope-command 保持可用；favorite/later/archive 不增加跨分页命令。

## 5. Mock boundaries

- repository/command/page/count 用真实 SQLite。
- service clock 可注入固定 now，SQL/transaction 不 mock。
- route/IPC/action 只 mock相邻 I/O，所有数据经 contracts parse。
- UI 只 mock actions，测试候选数与实际数不同、失败保留 selection、右栏反向操作。

## 6. Rollback

回滚代码保留状态时间列。旧 foundation 代码忽略新增列但不清除数据；再次升级继续读取。
