# 对齐 reader-home demo 的搜索框与侧边栏底部

## Goal

让 `FeedSidebar` 的搜索框与账号/状态底栏在视觉与结构上对齐 `demos/reader-home.html`，同时保留现有功能（搜索提交/清空、服务状态、版本平台信息）。

## Requirements

### 搜索框（对齐 demo `.r-sidebar-search` / `.r-search-cell`，见 demos/reader-home.html:1383-1389 与 1165-204）

- 位置：移出 `ScrollArea`，作为品牌行下方的独立分块（`padding: 4px 14px 12px`），随侧边栏顶部固定。
- 外观：整行为单一 pill 单元格 —— 放大镜 icon（左）+ 透明背景 input（中）+ `⌘K` kbd 提示（右），单元格自带 hairline 边框与 `--r-md` 圆角。
- 交互：
  - Enter 提交搜索；空串清空时回落到 inbox（现有行为保留）。
  - 有内容时右侧 `⌘K` 隐藏，出现清空按钮；无内容时恢复 `⌘K` 提示。
  - 无独立提交 Button（去掉右侧的独立 `SearchIcon` 提交按钮）。
- 键盘：`⌘K` 仅作为视觉提示，本次不实现全局快捷键绑定（若已存在则保持）。
- 无 feeds / 服务未 ready 时保持 `disabled` 语义。

### 侧边栏底部（对齐 demo `.r-sidebar-actions` / `.r-account`，见 demos/reader-home.html:1561-1572 与 597-678）

四段布局：`avatar` + 双行文本 + `ServiceStatusBadge` + 齿轮 icon 按钮。

- Avatar：26×26 圆形，深色背景 + 浅色单字母（取 `productName` 首字母大写，回退 `A`）。
- 主文本：`本地`（或产品短名），13px 左右，`text-foreground`。
- 副文本：`rss.db · v{version} · {platform}`，10.5px `font-mono`，冷色系 muted。
- `ServiceStatusBadge` 保持现有实例，紧随文本区右侧。
- 齿轮按钮：`icon-sm` ghost，`aria-label="设置"`；本次点击是 no-op（不新增设置弹窗），或复用已存在的设置入口（若无则暂留 `disabled`+提示）。
- 顶部保留 `border-t`，背景沿用 `bg-secondary`（不额外引入新 token）。

## Acceptance Criteria

- [ ] 搜索表单不再位于 `ScrollArea` 内；侧边栏结构自上而下为：品牌行 → 搜索单元格 → 可滚动导航区 → 底部账号栏。
- [ ] 搜索单元格无独立提交按钮；空输入显示 `⌘K` kbd，输入非空显示清空按钮。
- [ ] Enter 提交与清空回落 inbox 行为不变。
- [ ] 底部同一行内出现四段：Avatar、双行文本、`ServiceStatusBadge`、齿轮按钮。
- [ ] `data-testid="app-version"` 与 `data-testid="app-platform"` 仍存在（现有单测依赖）。
- [ ] `bun run --filter @agent-collab/desktop test` 中 `feed-workspace` 相关既有用例（含 sidebar 契约）全部通过。
- [ ] `bun run lint`、`bun run typecheck` 通过。

## Notes

- 参考 fixture：`demos/reader-home.html`，尤其 165-204（search cell）与 597-678（sidebar-actions/account/icon-btn）。
- 不引入新组件文件，改动集中在 `packages/desktop/src/components/feed-workspace.tsx` 的 `FeedSidebar`。
- 现有单测：`packages/desktop/src/tests/unit/feed-workspace.test.tsx` 有 9 处使用 `getByRole('button', { name: '提交搜索' })`；本次将统一改为对 `form[role="search"]` 使用 `fireEvent.submit` 或对输入框触发 `{Enter}` 键盘事件，保留搜索提交流程的功能覆盖。
