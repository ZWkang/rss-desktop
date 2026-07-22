# P2 正文与时间线位置恢复

## Goal

持久化单篇正文阅读进度和各稳定阅读范围的时间线条目锚点，使用户重启或切换回来时恢复阅读上下文，但绝不自动打开文章。

## Dependency

- position migration/repository/service/routes/actions 可与文件夹任务并行；folder scope 与 `FeedWorkspace` 接线必须等待 `07-22-p2-folder-editing-opml` 和 collections/batch 的公共契约稳定，再按最新 ReadingScope 完成。

## Requirements

- R1：正文位置按 Entry 持久化为 0–1 相对进度；只有用户再次明确打开该 Entry 时才恢复，不得借恢复自动选中或打开。
- R2：收件箱、未读、收藏、稍后读、归档、Feed、folder 各自保存时间线位置；搜索词不在本任务持久化。
- R3：时间线以 Entry id 锚点恢复，不保存列表绝对像素；新 Entry 插入后仍回到旧锚点附近。
- R4：锚点仍在 scope 时，server 提供围绕锚点的稳定窗口；锚点已不属于 scope 时显式返回 unavailable，UI 说明并回到最新。
- R5：时间线恢复不打开锚点正文。用户可显式回到最新范围；切换 scope 前保存当前可见锚点。
- R6：位置读写失败必须显示非阻断错误；不得影响正文阅读、状态操作或其他 scope 导航，也不得伪造已保存。
- R7：位置跨应用重启；重复保存幂等，Feed 刷新命中既有 Entry 不重置正文或 scope 位置。

## Acceptance Criteria

- [ ] 明确打开 Entry 后恢复上次相对正文进度；初次进入任何 scope 仍保持右栏空状态。
- [ ] 新文章插入后返回 scope 能定位旧 Entry 锚点，不依赖旧像素。
- [ ] 已读/归档导致锚点离开过滤 scope 时返回显式 unavailable 并回到最新，不产生错误选择。
- [ ] 所有定义 scope 的位置彼此隔离，Feed/folder id 不串位；搜索不写 timeline position。
- [ ] 写入失败可见且不阻断阅读；重启真实文件型 SQLite 后可恢复。
- [ ] 最窄测试、`bun run check` 与 `git diff --check` 通过。

## Out of Scope

- 自动打开最后文章、跨设备同步、搜索结果位置、任意窗口像素快照。
