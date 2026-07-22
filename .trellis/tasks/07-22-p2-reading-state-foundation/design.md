# 阅读状态基础技术设计

## 1. SQLite 所有权与迁移

新增向前迁移 `005_entry_reading_state`：

```sql
CREATE TABLE entry_reading_states (
  entry_id TEXT PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE,
  read_at_ms INTEGER CHECK (read_at_ms IS NULL OR read_at_ms >= 0)
);

INSERT INTO entry_reading_states (entry_id, read_at_ms)
SELECT id, created_at_ms FROM entries;
```

`read_at_ms IS NULL` 表示未读，非空表示已读。旧条目使用自身入库时间回填，避免依赖迁移进程的非确定时间；产品只承诺“旧条目已读”，不展示该回填时间。

FeedRepository 的两个 Entry 插入路径在插入成功后、同一 transaction 内创建默认 `read_at_ms = NULL` 的状态行。`INSERT OR IGNORE` 命中既有 Entry 时不得 upsert 状态。任何状态行创建失败回滚该次 Feed/Entry 写入。

## 2. Public interface under test

contracts 新增：

- `entryReadingStateSchema = { entryId, isRead, readAtMs }`，要求 `isRead` 与 `readAtMs` 一致。
- `readingEntrySchema = { entry: Entry, state: EntryReadingState }`。
- `readingScopeSchema` 首期支持 `inbox | unread | feed(feedId)`。
- `readingEntriesQuery/Response`、`readingCounts`。
- `readingEntryCommandSchema` 首期支持 `mark-read | mark-unread`；响应返回提交后的 state 与真实 counts。

server 新增清晰的 ReadingRepository/ReadingService，公开 scope page/count/command；HTTP 使用 `/api/reading/entries`、`/api/reading/counts` 和 `/api/reading/entries/:entryId/commands`。desktop 新增 reading IPC router/actions；`FeedWorkspace` 不直接复用原始 Entry action 假装拥有状态。

## 3. 查询与游标

repository JOIN `entries`、`entry_reading_states`；若状态行缺失视为数据库完整性错误，不用 `COALESCE` 静默当未读。首期所有 scope 按 `(entries.created_at_ms, entries.id)` 倒序，游标继续使用 base64url JSON，但解析后必须验证完整字段。

- inbox：全部 Entry；为下一子任务预留 query 组合点，但本任务不创建归档列或占位状态。
- unread：`read_at_ms IS NULL`。
- feed：指定 `feed_id` 的全部 Entry。

计数在 server 直接聚合，不由 Renderer 对当前页估算。

## 4. 命令与 UI 状态机

命令 transaction 先验证 Entry/状态存在，再按 server 当前时间设置或清除 `read_at_ms`，最后读取提交后的 state/counts。重复 mark-read 或 mark-unread 为幂等成功，实际状态不变。

`FeedWorkspace` 将选择与阅读范围分开：任何范围加载成功都设置 `selectedEntryId = null`；加载更多只追加。点击行先把已加载 `ReadingEntry` 设为右栏当前文章，再异步发送 mark-read。失败 notice 绑定该 Entry，并提供同命令重试；切换范围清空选择和该范围错误。成功响应才修改 state/counts；在 unread 中移除行但保留独立的 `openedEntry` 快照供右栏展示与反向操作。

## 5. Mock boundaries

- Contracts：无 mock，直接解析合法/非法 DTO。
- Repository/migration：真实内存与文件型 Bun SQLite，不 mock SQL/transaction。
- Service/route：service unit 可注入 repository；route integration 使用真实 database/service，并断言 error envelope/request id。
- IPC/action：mock `LocalServiceManager.request` 或 IPC client，但响应必须经共享 schema。
- UI：只 mock reading/feed/opml actions；不 mock React 状态或伪造 server 成功。

## 6. 回滚

应用回滚时保留 `entry_reading_states`。旧代码不会读取该表；重新升级后继续复用。不得添加 down migration 删除用户状态。
