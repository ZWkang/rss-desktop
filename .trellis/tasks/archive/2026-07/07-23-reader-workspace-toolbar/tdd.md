# TDD Planning Gate

每个 Phase 开工前须锁定:**行为切片(可观察)** · **被测公共接口** · **mock 边界**。

---

## Phase A · Article action rail

### A · 行为切片(每片一个 red test)

- **A.slice1** · 长源名溢出时,`.origin` 与 `[下一篇]` 仍 visible;源名节点带 `title` 属性完整暴露
- **A.slice2** · `isStarred=true` 时 Star icon 有 `fill-current` 且 tooltip 文本包含"已收藏";反之 tooltip 为"收藏"
- **A.slice3** · `hasNextEntry=false && isRead=true` 时,`[下一篇]` `disabled`;`isRead=false` 时即使无下一篇也可点击(只 mark-read)
- **A.slice4** · 点击 `[收藏]` icon 触发 `onToggleStar`(exactly 1 次,零参数)
- **A.slice5** · 点击 `[下一篇]` 触发 `onOpenNext`(exactly 1 次)

### A · 被测公共接口

`<ArticleTopbar>` 组件,props 契约见 `design.md`。测试通过渲染 + `aria-label` / `role="button"` 定位 + `fireEvent.click`。

### A · Mock 边界

- 全部 handler(`onToggleStar` / `onOpenNext` / …)用 `vi.fn()` 传入,断言调用次数
- 不 mock `Tooltip` / `Button` shadcn 组件(用真实 DOM 断言)
- 不 mock `Entry` / `Feed` 数据结构,构造最小 fixture

---

## Phase B · Sources 头部收纳

### B · 行为切片

- **B.slice1** · 首次渲染:标题 + `[+ 添加]` + `[⋯]` 3 元素可见;不存在名为 `导入 OPML` 的独立 button
- **B.slice2** · 点击 `[⋯]` 后,4 项 menuitem 可见:`导入 OPML` / `导出 OPML` / `恢复备份` / `导出备份`,前两与后两之间存在 `menuitem` 之外的 group label DOM
- **B.slice3** · `isSelectingOpml=true` 时 `[⋯]` `disabled`,显示 Spinner
- **B.slice4** · 点击 `导入 OPML` menuitem 触发 `onSelectOpml` (exactly 1 次)

### B · 被测公共接口

`<SourcesHeader>` 组件。测试通过 `getByRole('menuitem', { name })` 定位。

### B · Mock 边界

- 全部 handler 用 `vi.fn()`
- 不 mock shadcn DropdownMenu(必须验证真实的展开/关闭行为)
- 已有的 `feed-workspace.test.tsx` 集成测试改为先 open menu 再 click item

---

## Phase C · 多选浮层

### C · 行为切片

- **C.slice1** · `isSelectionMode=false` 时:entry 无 checkbox 渲染;action bar 不渲染
- **C.slice2** · 点击 `[◫ 选择]` toggle 后 `aria-pressed=true`,checkbox 出现,action bar 出现;`selectedEntryIds` 通过 checkbox 交互填充后 count 反映在 action bar
- **C.slice3** · `allSelectedRead=true` 时主动词按钮 label 为 `标记未读`;反之为 `标记已读`(4 个动词同规律)
- **C.slice4** · `Esc` 键按下时(仅选择模式激活)触发 `onExitSelection`,退出后 `selectedEntryIds` 空
- **C.slice5** · 点击 `[✕]` 触发 `onExitSelection`
- **C.slice6** · Action bar 中文标签 `nowrap` (assertion:computed style `whiteSpace === 'nowrap'`)

### C · 被测公共接口

`<SelectionActionBar>` + `feed-workspace.tsx` 内 `isSelectionMode` state 集成。

### C · Mock 边界

- `onExitSelection` / `onBatchCommand` 用 `vi.fn()`
- Esc key 用 `fireEvent.keyDown(document, { key: 'Escape' })`
- 现有 batch command 集成测试:先 click toggle,再 check entry,再 click bar button

---

## 通用 gate

- 每 slice 先写 red test 提交,再写 green implementation 提交,再 refactor 一次 → 一个 Phase 约 5 次 commit(3 slice + 1 refactor + 1 集成)
- 若某 slice 需求变更 → 回到 prd/design/implement 修完再动 test
- 每 slice 单测跑通后再进入下一 slice,不批处理
