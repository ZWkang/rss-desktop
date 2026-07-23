# Reader workspace 工具区落地 · Implement

## 顺序锁定

**R3 → R1 → R2**,每一阶段独立 commit,不合并大 diff。

## Phase A · Article action rail (R3)

### A0. Tooltip 组件选路(前置决策)

在开始 A1 前决定 tooltip 走向,二选一后不再摇摆:

- **A0.1 · 优先**:新增 `components/ui/tooltip.tsx`,shadcn 官方模板 + 复用 `radix-ui@1.6.1`(已在 deps)。产出:一个文件,`<Tooltip> <TooltipTrigger> <TooltipContent>` 三件套
- **A0.2 · fallback**:如 A0.1 遇到 radix-ui 打包问题,退回 HTML `title` 属性,tooltip 样式由浏览器控制。视觉牺牲但零风险

### A1. Icon 与状态映射清单(纯思考,不写代码)

在 `article-topbar.tsx` 内部锁定 lucide-react icon 名:
- 已读切换: `Eye` ↔ `EyeOff`
- 收藏: `Star` (fill 靠 `fill-current` + `text-primary`)
- 稍后读: `Clock` ↔ `BookmarkCheck` (或 `Clock` 加 `fill-current`)
- 归档: `Archive` ↔ `ArchiveRestore`
- 主 CTA: `ArrowRight`

### A2. 新建 `packages/desktop/src/components/article-topbar.tsx`

- 定义 `ArticleTopbarProps`(见 design.md)
- 实现 crumb + actions layout
- 用 Tailwind + shadcn Button (`variant="ghost" size="icon"` / 自定义 solid CTA)
- 全部 handler 从 props 拿,不做副作用

**Red test 先**:`article-topbar.test.tsx` 覆盖三个断言(长源名截断 / 收藏态 tooltip / hasNextEntry+isRead 时 disabled)

### A3. 在 `feed-workspace.tsx` 中接入 `<ArticleTopbar>`

- 找到 article pane 内当前 4 pill 竖排 JSX(约在 `feed-workspace.tsx` article render 段)
- 替换为 `<ArticleTopbar ... />`
- 计算 `hasNextEntry` = `entries.findIndex(e => e.entry.id === openedEntry.entry.id) < entries.length - 1`
- 新增 `handleOpenNext`:先 mark-read(若 `!isRead`),再 `selectEntry(nextEntry.id)`;handler wrap 已有 action 组合

### A4. 迁移现有 article pane 单测

- `feed-workspace.test.tsx` 内所有 `getByRole('button', { name: '标记未读' })` 等断言检查:
  - 若通过 `aria-label` 定位,新 IconButton 也用 `aria-label` = "标记未读" / "收藏" / "稍后读" / "归档"
  - 若通过 text 匹配,改为 `aria-label` 匹配(hidden text)

### A5. Commit A

- Commit message: `feat(desktop): article pane 顶部 action rail`
- Files: `article-topbar.tsx` (new), `article-topbar.test.tsx` (new), `feed-workspace.tsx` (edit), `feed-workspace.test.tsx` (edit), 可能 `tooltip.tsx` (new)

## Phase B · Sources 头部 (R1)

### B1. 新建 `packages/desktop/src/components/sources-header.tsx`

- 定义 `SourcesHeaderProps`(见 design.md)
- 布局:`<header class="flex ...">` 标题在左,`<Button>+ 添加</Button> <DropdownMenu>...</DropdownMenu>` 在右
- DropdownMenu 结构:`DropdownMenuLabel("订阅源") → 导入 OPML / 导出 OPML → DropdownMenuSeparator → DropdownMenuLabel("阅读数据") → 恢复备份 / 导出备份`
- Loading 态:`isAnyLoading = isSelectingOpml || isExportingOpml || ...`,`[⋯]` disabled + Spinner
- `[+ 添加]` handler:先复用 feed-workspace 现有 add-feed 触发点(如果没有明确入口,本任务先留 `onAddFeed` prop,由父组件路由,若父组件未提供则占位 disabled)

**Red test 先**:`sources-header.test.tsx` 覆盖:menu opens with 4 items in 2 groups; loading 时 trigger disabled

### B2. 在 `feed-workspace.tsx` 中接入 `<SourcesHeader>`

- 找到 `SourcesPane` 段(feed-workspace.tsx L3057 附近)的 `<header>` 结构
- 替换 4 个 `<Button>` 为 `<SourcesHeader ... />`
- 保留下方 `NoticeAlert` / `feeds` 列表渲染不动

### B3. 迁移现有 e2e/unit 测试

- `packages/desktop/src/tests/e2e/app.test.ts` L68-71:
  - 保留 `import OPML` / `export OPML` 等 name 断言,但先 `page.getByRole('button', { name: /更多|数据菜单/ }).click()`,再 `page.getByRole('menuitem', { name: '导入 OPML' })`
- `feed-workspace.test.tsx` L1747, 1764, 1813, 1877 等:同样加 `[⋯]` 打开步骤 + `menuitem` 定位
- 若某测试原本先 assert `getByRole('button', { name: '导入 OPML' }).toBeVisible()`,改为 `getByRole('menuitem', { name: '导入 OPML' })` 或先 open menu

### B4. Commit B

- Commit message: `feat(desktop): sources 头部导入导出收纳至 [⋯] 菜单`
- Files: `sources-header.tsx` (new), `sources-header.test.tsx` (new), `feed-workspace.tsx` (edit), `feed-workspace.test.tsx` (edit), `app.test.ts` (edit)

## Phase C · 多选浮层 (R2)

### C1. 引入 `isSelectionMode` state

- 在 `feed-workspace.tsx` 现有 state 附近新增 `const [isSelectionMode, setIsSelectionMode] = useState(false)`
- Effect: `useEffect` 侦听 `document` 的 `keydown`;仅在 `isSelectionMode` 为 true 时监听 `Escape`,触发退出

### C2. Timeline entry list checkbox 显隐条件

- 找到现有 checkbox 渲染点(feed-workspace.tsx L2589 附近)
- 加 `if (!isSelectionMode) return null` 或用 CSS `hidden`
- Checkbox 点击处理保持不变

### C3. Timeline header 新增 `[◫ 选择]` toggle

- 在 timeline header 内现有 `刷新来源` 按钮旁添加 toggle
- `aria-pressed={isSelectionMode}`
- 点击处理:`setIsSelectionMode(prev => { if (prev) setSelectedEntryIds(new Set()); return !prev; })`

### C4. 新建 `packages/desktop/src/components/selection-action-bar.tsx`

- 定义 `SelectionActionBarProps`(见 design.md)
- 布局 + 4 主动词 + 溢出 + 关闭
- Motion 用 Tailwind `data-[state=open]:animate-in` + `fade-in` + `slide-in-from-bottom-2`(shadcn 已配 tailwindcss-animate)
- Reduced motion:`motion-safe:` 前缀限定

**Red test 先**:`selection-action-bar.test.tsx` 覆盖三断言

### C5. 移除现有内嵌选择栏

- 移除 feed-workspace.tsx L2505-2526 的 `已选择 X 篇 + 批量操作` 内嵌栏
- 在 timeline pane 的 relative 容器底部渲染 `<SelectionActionBar>`,条件 `isSelectionMode && selectedEntryIds.size > 0`

### C6. 状态智能反转 props 计算

- 复用现有 `allSelectedArchived` 附近的 `useMemo`,扩展 `allSelectedRead` / `allSelectedStarred` / `allSelectedSaved`
- 传入 `<SelectionActionBar>`

### C7. 迁移现有批量操作测试

- `feed-workspace.test.tsx` 中所有涉及 "批量操作" 的测试:
  - 前置:先 click `[◫ 选择]` toggle,再 check entry
  - Action:改为 `getByRole('button', { name: '标记已读' })` 等直接 icon button 命中,替代原 dropdown menuitem

### C8. Commit C

- Commit message: `feat(desktop): 多选显式模式与浮起 action bar`
- Files: `selection-action-bar.tsx` (new), `selection-action-bar.test.tsx` (new), `feed-workspace.tsx` (edit), `feed-workspace.test.tsx` (edit)

## Validation

每个 Phase 完成后必跑:

```bash
pnpm --filter desktop typecheck
pnpm --filter desktop lint
pnpm --filter desktop test -- --run
```

三块全部完成后额外:

```bash
pnpm --filter desktop test:e2e
```

任一门槛未过:回到当前 Phase 的 Red test → Green → Refactor 循环,不进入下一 Phase。

## Review gates

- **Gate 1**:Phase A commit 后,用户手动 review article action rail 视觉与快捷键 tooltip 文案
- **Gate 2**:Phase B commit 后,用户手动跑 `pnpm dev` 试点导入 OPML,验证 dialog 依然弹出
- **Gate 3**:Phase C commit 后,用户手动多选 3 条 entry,试点 `[✕]` / `[Esc]` 退出

Gate 未通过 → 回退到当前 Phase commit + adjust,不进入下一 Phase。

## Rollback points

每个 Phase 一次 commit,任一 commit 可 `git revert` 单独回退,不影响其他 Phase。
