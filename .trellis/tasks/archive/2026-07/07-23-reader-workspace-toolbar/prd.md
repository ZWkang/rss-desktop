# Reader workspace 工具区落地

## Goal

将 `demos/reader-toolbar-redesign.html` 中三块工具区改造(import/export 收纳 · 多选浮层 · article action rail)从设计 fixture 落地到 `packages/desktop` 生产代码,消除工作台顶部的视觉噪音与常驻工具压迫。

## Context

- 本任务前置:P2 reader-home 落成后,用户在实际使用中发现三处工具区都存在"低频操作/临时状态用常驻布局表达"的问题:
  1. Sources 头部 4 个 outline `Button` 平铺(导入 OPML / 导出 OPML / 恢复阅读数据 / 导出阅读数据),占据 60% 头部宽度,与标题争焦点
  2. Timeline 顶部多选栏 (`已选 X 篇 + 批量操作` dropdown)嵌入式布局,选中切换时页面 reflow,且 8 个批量动词全折进二级 dropdown,操作路径冗长
  3. Article pane 右上 4 个 pill(标记未读 / 收藏 / 稍后读 / 归档)竖排堆叠,导致 headline 被压缩换行,4 项动词等权无主次
- 设计已经过多轮 review,方向在 `demos/reader-toolbar-redesign.html` 落地为可对比的 before/after fixture
- 相关 skill review:`design-taste-frontend` Section 4.7 (Split-Header Ban / CTA Wrap Ban) 命中现状
- 与并行进行的 `07-23-reader-home-palette-tune` 独立:那个任务改 palette/typography token,本任务改工具区组件结构;两者不冲突

## Requirements

### R1 · Sources 头部导入导出收纳(SourcesPane header)

- **R1.1** 头部保留一个主 CTA `[+ 添加订阅]`(solid ink,替换现有 4 outline button 中的隐藏"添加"入口逻辑),ARIA label 显式化
- **R1.2** 头部新增一个 `[⋯]` icon-only `ghost` button,点击弹出 `DropdownMenu`
- **R1.3** DropdownMenu 内部按语义分两组,每组带 `DropdownMenuLabel`:
  - **订阅源**:导入 OPML / 导出 OPML
  - **阅读数据**:恢复备份 / 导出备份
  - 组间用 `DropdownMenuSeparator` 分隔
- **R1.4** 4 项原生 handler(`onSelectOpml` / `onExportOpml` / `onSelectReadingData` / `onExportReadingData`)完全保留,只是调用点从 Button 迁移到 DropdownMenuItem
- **R1.5** loading 态(`isSelectingOpml` / `isExportingOpml` 等)保留:任一项进行中时整个 `[⋯]` button 显示 Spinner,dropdown 禁用打开

### R2 · Timeline 多选显式模式与浮起 action bar

- **R2.1** 新增 `isSelectionMode: boolean` state,默认 false;进入方式:
  - Timeline 头部新增 `[◫ 选择]` toggle button(与刷新按钮并列),点击切换 `isSelectionMode`
  - `Esc` 快捷键退出选择模式
- **R2.2** 选择模式关闭时:
  - 每条 entry 不显示 checkbox
  - `selectedEntryIds` 清空
  - 不显示底部 action bar
- **R2.3** 选择模式开启时:
  - 每条 entry 显示 checkbox(替换现有随时可勾选的行为)
  - 底部浮起 action bar 显示,`position: absolute` 挂在 timeline 面板 relative 容器内
- **R2.4** Action bar 结构:
  - 左侧计数:`已选 <b>N</b> 篇`(N 用 `--primary` 色)
  - 4 个主动词图标按钮(icon + 中文 label,`nowrap`):标记已读 / 收藏 / 稍后读 / 归档 —— 按当前选中集合的状态智能反转(全部已读 → 标记未读;全部收藏 → 取消收藏;等)
  - `⋯` 溢出 dropdown:承载剩余低频操作(移出稍后读 / 取消归档 等)
  - `✕` 清空选择按钮:关闭选择模式并清空 `selectedEntryIds`
- **R2.5** Action bar 视觉:
  - `bg: rgba(canvas, 0.96)` + `backdrop-filter: blur`
  - `border: 1px solid var(--hairline)`
  - `border-radius: 9999px`(pill)
  - `box-shadow` 与 shell 一致的暖色阴影,不是通用黑影
- **R2.6** Reduced motion:进出无 spring 动画,只 fade opacity(遵守 skill Section 6.B)

### R3 · Article pane 顶部 action rail

- **R3.1** 移除现有右上 4 pill 竖排(`标记未读` / `收藏` / `稍后读` / `归档`)
- **R3.2** Article pane 顶部新增 `<ArticleTopbar>`:
  - 左侧 `crumb`:源名(link 到 feed)/ hairline sep / 发布时间(mono)/ hairline sep / `原文↗`(link 到原文)
  - 右侧 `actions`:4 个 `IconButton`(标记未读 / 收藏 / 稍后读 / 归档) + hairline sep + 主 CTA `[下一篇 →]` + kbd hint `J`(仅视觉,快捷键实现见后续任务)
- **R3.3** Crumb 溢出策略:
  - `.crumb` 容器 `overflow: hidden` + flex row
  - 源名 `flex: 0 1 auto` + `min-width: 0` + `text-overflow: ellipsis`(唯一可让位项)
  - 其它元素 `flex-shrink: 0`
  - 源名 `title` 属性暴露完整文本
- **R3.4** IconButton 语义与状态:
  - 使用 shadcn/ui `Tooltip` + `Button variant="ghost" size="icon"`
  - 图标 family 沿用项目现有(lucide-react),不引入新库
  - 收藏态用**填充图标**(`Star` fill + `--primary` 上色)表达,不再靠 label 文本切换
  - 已读/未读用眼形描边/斜杠版切换
  - 每个 IconButton 的 tooltip 显示"动作名 + 快捷键"(kbd 只作视觉提示,实际键盘绑定见后续任务)
- **R3.5** 主 CTA `[下一篇 →]`:
  - 高度 28px,与 IconButton 同重量,`--r-sm` 圆角
  - solid ink 底,不用 `--primary` rust,避免与状态色冲突
  - kbd hint `J` 内嵌右侧(半透明,视觉提示)
  - `title` 属性 = `"标记为已读,并跳到下一篇"`
  - 单次点击触发组合动作:mark-as-read + open-next-entry;若已是最后一篇,则只 mark-read
- **R3.6** 标题不再受右侧按钮宽度约束,自然吐字

### R4 · 键盘快捷键(拆出为后续独立任务)

本任务只在 IconButton tooltip 与主 CTA kbd hint 中**视觉性地**展示快捷键提示(`J` / `S` / `U` 等),不实现实际键盘绑定。全局快捷键管理层(`useHotkey` / 焦点边界 / input 内屏蔽)拆分至独立任务 `reader-workspace-hotkeys`,依赖本任务完成后进入。

- **R4.1(视觉)** IconButton tooltip 与主 CTA 内的 kbd hint 展示预期快捷键字母(即使暂未生效)
- **R4.2(视觉)** `Esc` / `✕` 二者作为选择模式退出手段,`Esc` 通过本任务内部的 `useEffect` 侦听最小实现(仅在选择模式激活时生效),不引入通用 hotkey 层

## Non-Goals

- 不改 `packages/server`、`packages/contracts`、`packages/cli`
- 不改 palette / typography token(那是并行任务 `reader-home-palette-tune` 的边界)
- 不改 sources list / entry list / article body 的排版与数据结构
- 不改 keyboard shortcut 的全局管理器架构(如果尚不存在,本次也不引入 `useHotkeys` 或 `cmdk`)—— 用最小的 `useEffect` + `keydown` 侦听
- 不加 motion(Reduced motion baseline;action bar 进出用最小 fade)
- 不引入新 icon family;继续使用项目现有 icon 库
- 不实现"批量操作"的服务端语义扩展(现有 8 个 batchCommand 完全复用)

## Acceptance Criteria

### R1 · Sources 头部

- [ ] **AC1** SourcesPane header 视觉上只有:标题 + `[+ 添加订阅]` + `[⋯]`,不再有 4 个平铺按钮
- [ ] **AC2** `[⋯]` 点击后 DropdownMenu 展开,包含 4 项:导入 OPML / 导出 OPML / 恢复备份 / 导出备份,前两项与后两项之间有分组 label + separator
- [ ] **AC3** 4 项 handler 保留:e2e 测试 `导入 OPML` / `导出 OPML` / `恢复阅读数据` / `导出阅读数据` 通过 `getByRole('menuitem')` 定位仍能触发相同 dialog / toast
- [ ] **AC4** loading 态(如 `isSelectingOpml`)激活时,`[⋯]` 显示 Spinner 并禁用

### R2 · 多选浮层

- [ ] **AC5** Timeline 头部有 `[◫ 选择]` toggle,`aria-pressed` 反映 `isSelectionMode`
- [ ] **AC6** 未激活选择模式时:entry 无 checkbox,action bar 不渲染,`selectedEntryIds.size === 0`
- [ ] **AC7** 激活选择模式后:action bar `absolute` 在 timeline 面板底部,不参与列表滚动
- [ ] **AC8** Action bar 4 个主动词按钮按 `allSelectedRead` / `allSelectedStarred` / `allSelectedSaved` / `allSelectedArchived` 反转 label 与图标(已有 `attentionFeeds` / `allSelectedArchived` 同类逻辑可直接迁移)
- [ ] **AC9** `Esc` / `✕` 均能退出选择模式并清空 `selectedEntryIds`
- [ ] **AC10** action bar 中文标签不换行(视觉验证 + 单测 `nowrap`)

### R3 · Article action rail

- [ ] **AC11** Article pane 右上不再有 pill 堆叠,顶部有 `<ArticleTopbar>`
- [ ] **AC12** Crumb 中源名溢出时省略号截断,时间 / 原文 / 图标按钮 / 主 CTA 不被挤压(视觉验证 + 单测:mock 长度 60 字源名,检查 `.origin` 与 `.art-primary-cta` 仍 visible)
- [ ] **AC13** 收藏态 tooltip 内容为"已收藏 · S",非收藏态为"收藏 · S";视觉上收藏态图标 `Star` 填充 + `--primary` 上色
- [ ] **AC14** 主 CTA `[下一篇]` 单击:当前 entry mark-read + 打开 timeline 中下一篇 entry;单测覆盖"最后一篇时仅 mark-read"分支

### R4 · 快捷键(视觉提示)

- [ ] **AC15** IconButton tooltip 内包含快捷键字母提示(`U` / `S` / `L` / `E`),视觉可见即通过;实际键盘绑定不在本任务范围
- [ ] **AC16** 主 CTA `[下一篇 →]` 右侧 kbd `J` 可见
- [ ] **AC17** `Esc` 在选择模式激活时可退出;不激活时无副作用;单测覆盖

### 通用

- [ ] **AC18** `packages/desktop` 单测全绿(`vitest run`);e2e 关键路径通过
- [ ] **AC19** 无 lint / type error(`pnpm typecheck` + `pnpm lint`)
- [ ] **AC20** git diff 仅涉及 `packages/desktop/src/**` 与 `.trellis/**`;不动 `server` / `contracts` / `cli`
- [ ] **AC21** `demos/reader-toolbar-redesign.html` 保留不动(作为设计 fixture,不参与产品打包)
- [ ] **AC22** 无 em-dash(延续 skill Section 9.G)

## Notes

- 组件命名:`SourcesHeader` / `SelectionActionBar` / `ArticleTopbar` 三个独立组件,拆分现有 `feed-workspace.tsx` 内联 JSX
- **落地顺序锁定为 R3 → R1 → R2**(风险递增)
- **多选迁移策略锁定为"直接切换成显式选择模式"**:移除"随时可勾选"的旧行为,不做双轨兼容
- **R4 快捷键层完全拆出**,新任务 `reader-workspace-hotkeys` 待本任务完成后创建
- 具体 hex / spacing 参数在 `design.md` 中定;PRD 只锁语义与结构
