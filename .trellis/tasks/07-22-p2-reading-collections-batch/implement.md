# 收藏、稍后读、归档与批量 TDD 实施计划

## 1. Preflight

- [x] 确认 foundation 与 folder/OPML 已完成归档、公开契约与 spec 已进入工作树、全量质量门通过且用户授权启动本任务。
- [x] 运行现有 reading contracts/server/desktop 基线。

## 2. Slice A：迁移与单篇命令

### Red
- [x] migration 测试新增列、索引、旧 state 保留、重复 initialize。
- [x] command matrix 测试独立状态、归档复合语义、幂等与重新添加新时间。
### Green / Refactor
- [x] 新增 migration、扩展共享 schema 和 repository command 单一映射。

## 3. Slice B：视图、计数与稳定分页

### Red
- [x] 覆盖 inbox/unread/feed/folder/favorite/later/archive 的过滤、归档交叉、排序、并列时间和坏游标。
### Green / Refactor
- [x] 扩展 ReadingRepository/Service，不在 Renderer 过滤全量数据。

## 4. Slice C：显式批量

### Red
- [x] 覆盖多 id 命令、重复 id、缺失 id 原子失败、真实 affectedCount 与 counts。
- [x] UI 覆盖勾选、取消、加载更多保留、成功移除和失败保留。
### Green / Refactor
- [x] 接通 batch HTTP/IPC/action 和中栏批量工具栏。

## 5. Slice D：当前范围全部已读

### Red
- [x] server 覆盖 inbox/unread/feed/folder 跨页 preview/commit、候选与实际变化、非法 scope。
- [x] UI 覆盖确认 Dialog、取消零写入、实际影响提示；断言无其他跨页命令。
### Green / Refactor
- [x] 扩展 collection 状态时复用并保留已实现的 folder scope command；不为 favorite/later/archive 添加跨分页命令。

## 6. Slice E：右栏与左栏一致性

### Red
- [x] 覆盖五入口/计数、行离开列表右栏保留、收藏归档交叉和反向操作失败。
### Green / Refactor
- [x] 只以成功响应更新 state/counts；失败 notice 不阻断阅读。

## 7. Verification

- [x] contracts/server/desktop 各自 typecheck + test:run。
- [x] `bun run check`
- [x] `git diff --check`
- [x] `trellis-check` 与 spec 更新完成。
