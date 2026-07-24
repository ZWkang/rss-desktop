# desktop settings page skeleton

## Goal

在 desktop 端落地一版设置页面骨架：左栏分组导航 + 右栏分块内容 + 「修改即保存」的视觉与信息模型。
把 `demos/settings-page.html` 的设计约定映射到 React + Tailwind + shadcn 栈，产出真实可访问的 `/settings` 路由。本次不接持久化与 IPC。

## Design Anchor

`demos/settings-page.html`（warm editorial redesign–preserve 版）。此稿定型与信息层级，desktop 侧沿用其结构与命名，
视觉映射到当前 desktop token（`packages/desktop/src/styles/global.css`：`--background/--card/--primary/...`），字体保持 Geist 系（不引入 Cormorant）。

## Requirements

### R1 · Route & Layout
- 新增 TanStack 文件路由 `packages/desktop/src/routes/settings.tsx`，挂到 `/settings`
- 双列 shell：左栏 `w-64` 分组导航；右栏内容区（`min-w-0` + 独立滚动容器）
- 走现有 `BaseLayout`，全屏（`h-screen overflow-hidden`）
- 路由使用文件路由自动生成的类型（重生成 `routeTree.gen.ts`）

### R2 · Sidebar Navigation
- 分组：`工作区`（通用、外观、阅读）/ `数据`（同步与账户、通知、隐私与安全）/ `系统`（快捷键、高级、关于）共 9 项
- 顶部：应用名「设置」；下方搜索框（视觉占位，含 `⌘K` kbd 提示，无实际筛选逻辑）
- 底部：极简版本字符串占位
- 活动态：左侧 primary 竖条 + 淡色背景 + 图标着色 + 500 font-weight
- 图标使用 `lucide-react`（沿用项目已有依赖，不引入 Phosphor）

### R3 · Content Header
- 面包屑 mono uppercase：`工作区 / 外观`
- 大标题 + 描述段
- 右上角 auto-save 状态：`✓ 已保存 12:04` + 下方 `Auto-save` 微 label（无实际保存逻辑，静态展示）

### R4 · Sections（仅「外观」有真实内容，其余为 coming-soon 空态）
外观分区含三张卡：
- **主题** — 外观模式 segmented（系统/浅色/深色）+ 强调色 swatch（5 色）+ 高对比度开关；开关一行下方展示 row-status「✓ 已保存 12:04」示例
- **排版** — 正文字号 S/M/L/XL segmented + 界面密度 紧凑/默认/宽松 segmented
- **实验性外观** — 空态（`Empty` + `EmptyMedia` icon + title + desc）

其余分区共用一个 placeholder：单张空态卡「即将上线」。

### R5 · Primitive Components（本任务新增）
在 `packages/desktop/src/components/settings/primitives/` 下：
- `seg-control.tsx` — 受控 segmented 单选
- `color-swatch.tsx` — 受控色板单选
（Switch 直接复用「视觉」实现，用 `<button role="switch" aria-checked>` + 样式即可，不新建 primitive；如后续被复用再抽 shadcn `switch`。）
所有 primitive 为纯展示 + 受控局部 state，不接持久化。

### R6 · Interaction & State
- 单一顶层 state：`activeSection`，切换时保留各分区的 local state（分区组件常驻，用 `hidden` 或条件渲染均可）
- 每个控件本地 `useState` 承载视觉选中态；无 store、无 IPC
- 搜索框不做筛选，仅视觉占位

### R7 · Styling Constraints
- Tailwind + 现有 shadcn primitives 优先；能用 `ScrollArea`/`Empty`/`Separator`/`Input` 就用
- 不引入新字体、新 npm 依赖
- 深浅色都要能看：所有色值走 `bg-background/foreground/card/muted/primary/border` 语义 token，杜绝硬编码 hex
- 无动画上瘾（MOTION 2）：切换分区、开关、segmented 只用 CSS transition；无 framer/motion

### R8 · Accessibility
- Sidebar 每项 `<button>` 可键盘聚焦；聚焦环走全局 `focus-visible` ring
- 开关用 `role="switch"` + `aria-checked`
- Segmented 用 `role="group"`，每个选项 `aria-pressed`
- Color swatch 用 `role="radiogroup"` + `aria-checked`

## Acceptance Criteria

- [ ] AC1 · 打开 `/settings` 能看到 shell：左栏 9 项导航、右栏「外观」为默认停靠分区
- [ ] AC2 · 点击左栏任意项，右栏内容切换；活动态视觉正确（primary 竖条 + 淡色背景 + 图标着色）
- [ ] AC3 · 「外观」分区三张卡完整渲染，segmented / swatch / switch 均可交互并保留 local 选中
- [ ] AC4 · 其余 8 项分区渲染统一「即将上线」空态卡
- [ ] AC5 · 顶部 auto-save 状态与「高对比度」行下方 row-status 静态显示（模拟已保存 12:04）
- [ ] AC6 · `⌘K` kbd 视觉存在（无实际快捷键行为，本任务外）
- [ ] AC7 · 深色模式下所有色值随 `.dark` 切换（切换 devtools `class="dark"` 验证）
- [ ] AC8 · `bun run typecheck` 通过；`bun run test:run` 未新增失败（不为本任务新增测试）

## Out of Scope

- 数据持久化 / IPC / store 接入（后续任务）
- 键盘快捷键实现（`⌘K` 打开搜索、`⌘,` 打开设置）
- 搜索筛选真实逻辑
- 「外观」以外分区的实际字段与控件（本轮只出空态）
- 单元测试 / e2e 测试（骨架期无稳定行为需锁定）
- 设置项与实际生效逻辑（如切换主题真的改主题）—— 全部为占位

## Observable Behavior Slices（TDD 记录，本轮不落测试）

即使本轮不写测试，也把「未来一旦要测什么」的边界记下来：

1. `SettingsSidebar` — given `activeId`, 渲染出该项的 active class；点击非活动项调用 `onSelect(newId)`
2. `SegControl` — given `value`, 高亮对应 option；点击其他 option 调用 `onChange`
3. `ColorSwatch` — 同 SegControl 语义
4. `SettingsShell` — 顶层 state 切换，各分区在切回时保留 local state（此契约需要子组件持久化 mount → 用 `hidden` 而非条件渲染）

Mock 边界：无外部 IO；所有 state 由父/组件内部持有。

## Notes

- 本次为 lightweight 任务：仅 `prd.md`（含设计锚 + 行为切片）。无独立 `design.md`/`implement.md`。
- 设计变更需回改 `demos/settings-page.html` 保持视觉源与实现同步。
- 后续若接持久化 / IPC，另起子任务并在其 PRD 中记录依赖此骨架的具体挂点。
