# 阅读数据备份与恢复技术设计

## 1. Version 1 document

严格 JSON 顶层包含：

- `format: "agent-collab-reading-data"`、`version: 1`、`exportedAtMs`。
- `entries[]`：`identity { feedUrl, sourceKey }`、完整 `state { isRead, readAtMs, starredAtMs, savedForLaterAtMs, archivedAtMs }`、`articleProgress` nullable。
- `scopePositions[]`：portable scope descriptor 和 nullable anchor identity。

portable scope：全局状态 scope 只含 kind；Feed scope 含 normalized feed URL；folder scope 含完整 folder path。数组按 identity/scope canonical key 稳定排序，JSON 使用固定字段顺序和末尾换行。strict schema 拒绝未知字段、重复 Entry identity、重复 scope、负时间、非法 progress，以及 archive 未读/仍在 later 等违反最终状态语义的数据。

## 2. Identity resolution

Feed URL normalization 必须复用订阅域现有 canonical normalization，不另写一套。Entry 通过 `(normalized feed url, source_key)` resolve；folder 通过既有 JSON path key resolve。preview 建立完整 resolution plan：

- entry：matched-changed、matched-unchanged、unmatched。
- scope：matched-changed、matched-unchanged、unmatched-scope 或 unmatched-anchor。

preview 返回汇总和每个 unmatched/changed identity 的可追踪信息，不返回本地 UUID。不得以 title/url 猜测替代 sourceKey。

## 3. Authoritative restore semantics

confirm 重新解析 main pending session 中的原始 document并在 server 重新 resolve，避免信任 Renderer 或过期 preview。一个 transaction 内：

- 对 document 中匹配的每篇文章写入全部 state 字段；nullable 为 null 时明确清除。
- `articleProgress=null` 删除/清除本地该 Entry 位置，非空 upsert。
- 对 document 中匹配的 scope position，anchor null 清除；anchor 成功匹配则 upsert portable scope 对应的本地 scope key。
- 不在 document 中的本地 Entry/scope 不执行任何 SQL。

任一 DB 错误整笔回滚；unmatched 项在确认结果继续报告但不阻止其他已匹配项恢复。重复执行得到 changed=0。

## 4. Public interface under test

contracts：document、preview/result、pending session、select/cancel/export file result。server 提供 reading-data export/preview/restore service/routes；desktop 新增 ReadingDataFileCoordinator 或复用抽象后的原子文件 helper，但 OPML/reading session 必须类型隔离，不能互相确认。

Renderer 在现有来源管理的数据迁移区提供“导出阅读数据/恢复阅读数据”。preview Dialog 显示四类数量和 unmatched 明细；confirm 时禁止关闭，失败保留 session 允许明确重试，成功清理。取消无成功 toast；save 成功只显示文件名。

## 5. File and security boundary

open dialog 只选择单个 JSON；扩展名不是信任边界，内容必须 strict parse。main 持有 `{sessionId,fileName,document}`，不向 Renderer 返回路径/document。export 先从 server 获取 document，再以相邻随机临时文件写入并 rename；所有读取、写入、rename、cleanup 错误显式抛出。整个流程不调用 Feed fetch 或公网。

## 6. Mock boundaries

- parser/serializer/matcher/restore：真实 production code，无 mock。
- preview/confirm：真实文件型 SQLite；用 DB snapshot/transaction failure 证明零写入与回滚。
- 网络：受控 request counter 断言全流程为零。
- Electron coordinator：注入 dialog/fs/localService；UI 只 mock coordinator actions。

## 7. Rollback

本任务不新增持久业务表。失败保留 pending session供重试；应用回滚不改变已恢复的数据，也不删除用户备份文件。
