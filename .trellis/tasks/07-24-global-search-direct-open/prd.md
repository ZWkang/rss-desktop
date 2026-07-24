# 全局搜索直接打开文章

## 目标

全局搜索只负责快速定位文章。用户选择结果后关闭 Command，保留当前中栏列表、阅读范围、标签筛选和滚动上下文，只在右侧阅读面板打开目标文章。

## 已确认行为

- 搜索输入、全局混合检索、结果列表与视觉样式保持不变。
- 选择结果后不进入 `search` workspace，不显示“搜索：关键词”中栏。
- 不把搜索命中插入或替换当前中栏列表，不修改当前 Feed、Folder、Inbox 等 selection。
- 继续复用现有 `handleOpenEntry`，打开精确目标并执行真实 mark-read。
- 点击与 Enter 选择必须产生相同行为，Command 关闭后焦点归还触发器。

## 范围

允许修改：

- `FeedWorkspace` 的全局搜索结果选择 handler。
- 对应 unit 与真实 `app.asar` E2E 断言。

不修改：

- `EntrySearchCommand` 的查询、样式和状态模型。
- Contracts、Server、IPC、SQLite 或搜索索引语义。
- 设置页内容管理。
- 当前未提交的 `article-topbar.tsx` 与 `routeTree.gen.ts`。

## 可观察行为切片

1. 给定当前处于 Inbox、Feed 或 Folder，中栏已有列表；从 Command 选择另一篇全局文章后，原中栏标题和列表保持不变。
2. 右侧 ArticlePane 立即显示所选文章的精确标题和正文。
3. Command 关闭、隐藏语义节点卸载、焦点归还搜索触发器。
4. 未读目标继续通过现有 reading action 标记已读；失败沿用现有显式错误状态。

## 公开测试接口与 mock 边界

- Public interface：`搜索全部文章`触发器、Command result option、中栏 heading/list、`article-pane`。
- Unit 只 mock `readingActions.queryEntries` 与既有 reading command action，不 mock HTTP 或私有 state。
- 打包 E2E 从真实 `app.asar` 用 Enter 选择结果，断言 Command 消失、原中栏上下文不变、ArticlePane 标题精确等于目标。

## 验收标准

- [x] 选择全局搜索结果不会切换到 search workspace。
- [x] 当前中栏列表、selection、标签筛选和滚动上下文不被搜索选择改写。
- [x] 右侧立即打开精确目标文章并复用真实 mark-read。
- [x] 点击和 Enter 路径均有回归覆盖。
- [x] Desktop focused/full tests、typecheck、package、真实 `app.asar` E2E、`check:residue` 与 `git diff --check` 通过。
