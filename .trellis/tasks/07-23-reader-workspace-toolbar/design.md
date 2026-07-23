# Reader workspace 工具区落地 · Design

## Boundary

改动完全限定在 `packages/desktop/src/`:

- `components/feed-workspace.tsx` —— 三处内联 JSX 拆分为子组件调用点
- `components/sources-header.tsx` (new) —— R1
- `components/selection-action-bar.tsx` (new) —— R2
- `components/article-topbar.tsx` (new) —— R3
- `components/ui/tooltip.tsx` (new,若确认走 shadcn Tooltip 路径) —— 可选
- `tests/unit/feed-workspace.test.tsx` —— 现有 4 项 e2e / unit 断言按新 role 迁移
- 新增各组件单测 3 个

不动 `packages/server` / `packages/contracts` / `packages/cli`。

## Data flow

三块改造均**不涉及新 domain 数据流**,只是 UI 结构调整,复用现有 state:

```
feed-workspace.tsx
  ├─ state: selection (WorkspaceSelection)
  ├─ state: selectedEntryIds: Set<string>          [复用]
  ├─ state: isSelectionMode: boolean               [NEW · R2]
  ├─ state: isSelectingOpml / isExportingOpml / …  [复用]
  ├─ handlers: onSelectOpml / onExportOpml / …     [复用,迁移调用点]
  ├─ handlers: onBatchCommand                      [复用]
  ├─ handlers: onMarkRead / onToggleStar / …       [复用,article rail 新增调用点]
  └─ handler: onOpenNextEntry                      [NEW · R3, 组合已有 mark-read + selectEntry]
```

## Component contracts

### `<SourcesHeader>` (R1)

```tsx
type SourcesHeaderProps = {
  title: string;
  onAddFeed: () => void;
  onSelectOpml: () => void;
  onExportOpml: () => void;
  onSelectReadingData: () => void;
  onExportReadingData: () => void;
  isSelectingOpml: boolean;
  isExportingOpml: boolean;
  isSelectingReadingData: boolean;
  isExportingReadingData: boolean;
};
```

- 布局:`<header>` flex row,`title` 左,`[+ 添加] [⋯]` 右
- `[⋯]` 内部由 `DropdownMenu` (已存在 `components/ui/dropdown-menu.tsx`) 承载
- 任一 loading 态激活时 `[⋯]` 换为 `Spinner` 且 `disabled`
- 每个 DropdownMenuItem 在触发时先关闭菜单再调用 handler(shadcn 默认行为)

### `<SelectionActionBar>` (R2)

```tsx
type SelectionActionBarProps = {
  count: number;
  allRead: boolean;
  allStarred: boolean;
  allSaved: boolean;
  allArchived: boolean;
  isBatchCommandPending: boolean;
  onBatchCommand: (cmd: BatchCommand) => void;
  onExitSelection: () => void;
};
```

- 布局:`position: absolute; bottom: 20px; left: 50%; translateX(-50%)`,挂在 timeline 面板的 `relative` 容器内
- 结构:`<count><主动词×4><分隔><⋯溢出><✕>`,全 `nowrap`
- 4 个主动词按当前集合状态智能反转 label + icon(`标记已读 ↔ 标记未读` / `收藏 ↔ 取消收藏` / …)
- `⋯` 溢出承载"反向操作"若未在主动词中出现 + `批量删除`(如果 batchCommand 支持;未支持则空占位)
- 视觉 token:
  - `background: rgba(from var(--canvas) r g b / 0.96)` (Tailwind: `bg-background/95`)
  - `backdrop-filter: blur(12px) saturate(160%)`
  - `border: 1px solid var(--border)` (shadcn token)
  - `border-radius: 9999px` (Tailwind `rounded-full`)
  - `box-shadow: 0 20px 44px -22px rgba(15,15,13,0.28), 0 2px 6px -2px rgba(15,15,13,0.08)`
- Enter/exit motion(reduce-motion aware):
  - `opacity: 0 → 1` + `translateY(8px → 0)` 120ms `ease-out`
  - `prefers-reduced-motion` 下只 fade

### `<ArticleTopbar>` (R3)

```tsx
type ArticleTopbarProps = {
  entry: Entry;
  feed: Feed;
  isRead: boolean;
  isStarred: boolean;
  isSaved: boolean;
  isArchived: boolean;
  hasNextEntry: boolean;
  isPending: boolean;
  onToggleRead: () => void;
  onToggleStar: () => void;
  onToggleSaveForLater: () => void;
  onArchive: () => void;
  onOpenNext: () => void;    // mark-read + open-next(if any)
  onSelectFeed: (feedId: string) => void;
};
```

- 布局:flex row,横向 padding 用 `--art-pad-x: 1.5rem`(与 article body 一致)
- Crumb:`<a>src</a> <sep/> <span time/> <sep/> <a origin/>`,`overflow: hidden`,src `flex: 0 1 auto; min-width: 0; text-overflow: ellipsis`;其余 `flex-shrink: 0`
- Actions:`<IconButton×4> <sep-v/> <NextButton>`
- IconButton 状态映射:
  | Action | 静态 icon | 激活态 |
  |---|---|---|
  | 已读切换 | `Eye` (unread) / `EyeOff` (read) | 描边 vs 斜杠版 |
  | 收藏 | `Star` | 填充 + `text-primary` |
  | 稍后读 | `Clock` | 填充/加粗版 + `text-primary` |
  | 归档 | `Archive` | 填充版 + `text-primary` |
- Tooltip 实现两条路径(选一,在 implement 阶段确认):
  1. **推荐**:新增 `components/ui/tooltip.tsx`(shadcn 官方模板 + 项目已有 `radix-ui`),包一层 `<Tooltip content="收藏 · S">` -- 视觉最贴 demo
  2. **fallback**:直接用 HTML `title` 属性,零依赖但样式受浏览器控制
- 主 CTA `<NextButton>`:
  - Tailwind: `h-7 rounded-md bg-foreground text-background px-2.5 text-xs font-medium`
  - 右侧 kbd `J`(`<kbd className="ml-1 pl-2 border-l border-white/15 font-mono text-[10px] opacity-50">J</kbd>`)
  - `title="标记为已读,并跳到下一篇"`
  - `disabled={!hasNextEntry && isRead}`;点击 handler = `onOpenNext`

## Behavioural spec

### R1 交互

- 点击 `[+ 添加]` → 触发现有 add feed dialog(handler 保留)
- 点击 `[⋯]` → 打开 dropdown(shadcn 内建 focus 管理)
- Loading 中:dropdown trigger disabled,现有 loading UX 一致

### R2 交互

- Timeline 头部点击 `[◫ 选择]` → `setIsSelectionMode(true)`
- 进入选择模式:每条 entry 显示 checkbox;选中操作与现有 `selectedEntryIds` 逻辑不变
- 退出方式:再次点击 `[◫ 选择]`,或 `Esc` 键(仅在选择模式激活时全局侦听),或点击 action bar `[✕]`
- 退出时:`setSelectedEntryIds(new Set())` + `setIsSelectionMode(false)` 一体完成

### R3 交互

- 4 个 IconButton = 现有 4 个 pill 的 1:1 迁移,handler 不变
- `[下一篇 →]` = `onOpenNext`:
  - 若当前非已读,先调 `markRead`
  - 再调 `openNextEntry`(现有 `entries` 数组中 `openedEntry` 的下一个 index)
  - 若已是最后一篇,只 mark-read 不做导航

### 状态智能反转(R2 action bar)

已存在的 pattern (feed-workspace.tsx 附近):
```ts
const allSelectedArchived = props.entries
  .filter((e) => props.selectedEntryIds.has(e.entry.id) && e.state.isArchived);
```
直接扩展为 `allRead` / `allStarred` / `allSaved`,由父组件计算后传入 SelectionActionBar。

## Test strategy

### Unit (vitest)

新增独立组件测试(每组件 3 个左右):
- `sources-header.test.tsx`
  - renders 主 CTA + `[⋯]`
  - dropdown 展开显示 4 menuitem,分两组
  - loading 时 trigger disabled
- `selection-action-bar.test.tsx`
  - `count = 0` 不渲染(由父组件控制,或本组件 return null)
  - 4 主动词按 `allRead=true` 反转 label 为"标记未读"
  - `Esc` 触发 `onExitSelection`(通过 `fireEvent.keyDown(document, ...)`)
- `article-topbar.test.tsx`
  - 长源名(60 字)时省略号截断,`[下一篇]` 仍 visible(用 `getByRole('button', { name: /下一篇/ })`)
  - 收藏态 tooltip 内含"已收藏"字样
  - `hasNextEntry=false && isRead=true` 时 `[下一篇]` disabled

### Integration (feed-workspace.test.tsx)

现有测试断言按新 role 迁移:
- `getByRole('button', { name: '导入 OPML' })` → 先 `getByRole('button', { name: /数据菜单|更多/ })`,再 `getByRole('menuitem', { name: '导入 OPML' })`
- 现有 batch command 测试:先点 `[◫ 选择]` 进入选择模式,再点 checkbox,再触发 action bar 按钮
- Article 4 pill 测试:改为 `getByRole('button', { name: '收藏' })`(IconButton `aria-label`)

### e2e (app.test.ts)

- `导入 OPML` / `导出 OPML` / `恢复阅读数据` / `导出阅读数据` 四项断言迁移到 `getByRole('menuitem')` + 前置 `.click([⋯])`
- 新增:点击 `[+ 添加订阅]` 主 CTA 触发原 add flow

## Rollback

若整块回滚:三个组件文件删除,`feed-workspace.tsx` `git checkout` 到本任务分支 base。中间失败点:
- R3 完成后遭遇设计 review 意见 → article-topbar.tsx 单文件替换,`feed-workspace.tsx` 内 `<ArticleTopbar>` 引用回退为原 JSX
- R1 完成后 e2e 出错 → dropdown menu item accessor 未生效,回退 `<SourcesHeader>` 引用,原 4 Button JSX 恢复

每阶段 commit 一次,不合并到一个大 diff。
