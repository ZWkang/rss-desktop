# 优化阅读条目标题与摘要展示

## Goal

修复阅读工作台中来源标题、文章标题和摘要被生硬截断，以及 RSS 摘要把 HTML 标签源码直接展示给用户的问题。列表应保留现有暖色编辑式视觉语言，同时让用户能读到完整标题和有意义的摘要内容。

## Background

- 当前运行中的桌面应用与本 worktree 都位于 commit `dca41e6`；截图对应主 checkout 启动的 Electron，源码行为与本任务基线一致。
- `packages/desktop/src/components/feed-workspace.tsx:3238-3270` 的来源标题使用 `truncate`，并与三个操作按钮竞争同一行宽度。
- `packages/desktop/src/components/feed-workspace.tsx:3402-3409` 的文章标题和摘要都使用 `line-clamp-2`，因此内容达到两行后直接裁切，且没有展开入口。
- 列表将 `entry.summary` 作为 React 文本子节点渲染。React 会安全转义字符串，不会执行其中的 `<div>`、`<img>` 或 `<a>`；这是正确的安全行为，不是 React 渲染失效。
- `packages/server/src/feed/parser.ts:114-123` 把 RSS `item.description` 原样写入 `summary`。真实 Hackaday 数据中，该字段包含图片节点、属性和摘要句子，长度约 1.4k-2.2k 字符；`contentHtml` 另有完整正文 HTML。因此列表把不可信 HTML 字符串当作摘要文本展示，才会出现标签源码。
- 该解析映射和列表行为分别自 2026-07-15、2026-07-16 的首版 Feed/阅读工作台实现起存在，不是本次外观偏好改动新引入。
- P1 设计明确规定远程 HTML 作为不可信字符串保存，不允许直接执行；根 `design.md` 规定当前暖色画布、珊瑚强调色与编辑式 serif 标题属于既有视觉合同。

## Requirements

### R1 来源与文章标题完整可读

- 来源标题不得再以无交互省略号直接截断；工具栏需要为标题保留可换行或独立的布局空间。
- 文章标题按自然行高完整换行，不使用固定两行裁切。
- 标题、选择模式、条目操作菜单和键盘可访问语义保持不变。

### R2 摘要展示有意义的可读内容

- 列表不得把 `<div>`、`<img>`、`srcset`、`data-*` 等 HTML 标签或属性源码显示给用户。
- HTML 实体需要解码，连续空白需要归一化，保留用户真正可读的摘要文本。
- 摘要不再使用没有展开入口的固定两行裁切。
- 按用户“不要直接截断”的要求，HTML 清洗后的摘要始终自然换行完整展示，不增加默认折叠、展开按钮或隐藏上限。
- 纯文本摘要继续原样表达，不因 HTML 处理丢失普通标点、中文或英文内容。

### R3 不执行不可信 Feed HTML

- 不得通过 `dangerouslySetInnerHTML` 把 `entry.summary` 注入列表。
- 列表不加载摘要中的远程图片、脚本、iframe 或其他嵌入资源。
- 文章正文继续走现有 `sanitizeEntryContent` 安全链路；本任务不削弱正文清洗和图片策略。

### R4 兼容现有数据

- 修复必须立即改善当前 SQLite 中已经保存为 HTML 的 Hackaday 摘要，不能只等待未来刷新或新订阅。
- 不直接改写用户数据库，不增加一次性静默迁移；显示层兼容旧数据。
- 如果同时收紧 Feed 解析边界，既有 Entry 修订、搜索索引和正文来源语义必须保持一致。

### R5 视觉方向

- Reading this as: 保留现有三栏编辑式阅读工作台的定向演进，不做视觉重构。
- `DESIGN_VARIANCE: 5`、`MOTION_INTENSITY: 2`、`VISUAL_DENSITY: 6`。重点是层级、换行和可读性，不增加装饰动画。
- 继续使用现有字体、颜色、圆角、按钮和密度变量，不修改根 `design.md`。

## Acceptance Criteria

- [x] `Blog - Hackaday` 等来源标题在截图所示宽度下完整显示，操作按钮仍可用且不覆盖标题。
- [x] 长文章标题自然换行并完整显示，没有 `line-clamp` 或 CSS ellipsis。
- [x] Hackaday HTML description 显示为解码后的可读摘要句子，不出现标签、图片 URL、`srcset` 或 `data-*` 属性。
- [x] 摘要自然换行并完整展示，没有 `line-clamp`、CSS ellipsis、默认折叠或隐藏上限。
- [x] 摘要中的远程图片、脚本和嵌入内容不会在列表执行或加载。
- [x] 已有脏数据无需数据库迁移即可正确展示，纯文本摘要和 `null` 摘要保持正确。
- [x] Desktop 单测覆盖来源标题、长文章标题、HTML 摘要、实体解码、纯文本和空摘要。
- [x] 本任务没有修改 Feed parser，既有 RSS/Atom/JSON Feed 解析和正文保留测试继续通过。
- [x] 实质性 UI 检查、最窄包级测试、`bun run check` 与 `git diff --check` 通过。

## Out of Scope

- 在列表中渲染 Feed 图片、富文本、脚本、iframe 或完整正文。
- 重做三栏信息架构、阅读器正文样式或主题系统。
- AI 摘要、网页正文重新抓取、图片缓存策略或 Feed 协议扩展。
- 修改根 `design.md`。
