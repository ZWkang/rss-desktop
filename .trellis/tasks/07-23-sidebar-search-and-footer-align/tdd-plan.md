# TDD Planning · sidebar-search-and-footer-align

## Behavior slices (red → green)

1. **搜索单元格无独立提交按钮**：不再存在 `role="button"` name `"提交搜索"`；`form[role="search"]` 仍可通过 `fireEvent.submit` 或输入框 `{Enter}` 提交。
2. **`⌘K` kbd 提示**：`searchInput` 为空且 `canAddFeed=true` 时，搜索行内可见文本节点 `⌘K`（`<kbd>`）；输入非空时该节点隐藏，出现 `aria-label="清空搜索"` 按钮。
3. **清空回落 inbox**：清空按钮点击后 `onSearchInputChange('')` 触发；若之前处于 `search` 选中态，回落 `inbox`（现有行为保持）。
4. **搜索位置**：搜索容器不再是 `ScrollArea` 的后代（可用 `queryByRole('search')` 的祖先测试来约束，或直接由样式类断言）。
5. **底部四段结构**：一行内依序渲染 —— avatar (字母 `A` 或首字母)、双行文本容器 (含 `data-testid="app-version"` / `app-platform`)、`ServiceStatusBadge`、`aria-label="设置"` 按钮。
6. **副文本内容**：副文本 mono 行包含 `rss.db`、`v{version}`、`{platformLabel}`（三段以 `·` 分隔）。

## Public interface under test

- `FeedWorkspace`（integration render via existing test helpers）
- `FeedSidebar` props 保持不变（除新增 `productName` 首字母派生 avatar，无新增外部依赖）

## Mock boundaries

- 现有 `packages/desktop/src/tests/unit/feed-workspace.test.tsx` 里的 store mock 与 fixture 全部保留。
- 不引入新 mock；`ServiceStatusBadge` 走真实组件。

## Test churn

- 9 处 `getByRole('button', { name: '提交搜索' })` → 统一改为：
  ```ts
  const form = screen.getByRole('search');
  fireEvent.submit(form);
  ```
  或对输入框 `await user.type(input, '{enter}')`。
