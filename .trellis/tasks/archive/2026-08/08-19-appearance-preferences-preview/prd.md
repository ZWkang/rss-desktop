# 实现外观偏好与实时示例

## Goal

让用户在桌面端设置页中真实调整强调色、高对比度、正文字号和界面密度，修改立即生效并在重启后恢复。设置页必须提供一个同时反映文本、边界、强调元素与留白变化的实时示例，避免用户在不知道效果的情况下盲选。

## Background

- `packages/desktop/src/components/settings/sections/appearance.tsx` 已有五种强调色、高对比度开关、S/M/L/XL 正文字号和紧凑/默认/宽松密度的局部 state，但除明暗主题外均不持久化，也不会影响实际界面。
- 明暗主题已由独立任务接通 `nativeTheme`、localStorage 与根元素 `.dark`；本任务不重做该链路。
- `packages/desktop/src/styles/global.css` 已以 `--primary` / `--ring` / `--foreground` / `--muted-foreground` / `--border` 等语义 token 驱动主色和对比度，正文使用 `.entry-article`，Feed 工作台的来源列表与文章列表已有 `.source-list-item` / `.entry-list-item` 挂点。
- 当前正文基准字号为 `1.075rem`（默认根字号下约 17.2px），文章列表和来源列表主要使用固定 Tailwind 留白。
- 这四项偏好属于 Renderer 视觉偏好，不需要新增 Electron IPC 或跨包合同；但 localStorage 内容是未信任边界，必须校验。

## Requirements

### R1 · 单一外观偏好模型

- 定义一个可校验的、带版本的 Renderer 外观偏好，包含 `accent`、`highContrast`、`bodyFontSizePx` 和 `density`。
- 默认值保持当前视觉：陶土强调色、普通对比度、17px 正文字号、默认密度。
- 首次启动无存储值时应用默认值；已保存的合法值在 Renderer 启动时恢复并应用。
- 非法存储值和读写失败必须显式可见，不得将失败伪装为“已保存”或静默退回默认值。

### R2 · 强调色真实生效

- 保留现有五个语义选项：陶土、冷蓝、青绿、琥珀、玫红。
- 每个选项必须定义适配浅色与深色主题的 `--primary`、`--primary-foreground` 和 `--ring`，影响全局主按钮、链接、选中态与焦点环。
- 色板选中后立即更新实际界面和实时示例；明暗主题切换后保持同一强调色语义。

### R3 · 高对比度真实生效

- 默认为关，避免未明确选择时改变现有产品外观。
- 打开后同时增强次级文本、边界、输入框与卡片分层对比，并在浅色/深色主题下分别使用可验证的 token 覆盖。
- 开关修改后立即影响真实界面和实时示例，不仅改变开关自身。

### R4 · 正文字号改为连续范围

- 用可键盘操作的 range/slider 取代 S/M/L/XL 分段控件。
- 可选范围为 14–24px，步长 1px，默认 17px；控件必须显示当前数值与两端范围，不能只靠滑块位置猜测。
- Slider 与当前数值放在“正文字号”设置行右侧的控件列，左侧只保留标签和说明，不让 Slider 横跨整张排版卡。
- 字号作用于文章阅读正文的基准字号，标题、引用、代码和表格继续使用相对层级，不放大导航、按钮、设置页标签等界面字体。
- 拖动或键盘调节时实时更新示例与当前已打开的文章正文。

### R5 · 界面密度

- 保留紧凑/默认/宽松三态，密度影响列表行高、主要卡片留白和相关间距，不改变三栏框架宽度或正文字号。
- 切换后实时更新实际界面与示例，各密度下交互目标不得因过小而破坏键盘焦点或可用性。
- 真实作用域只覆盖阅读工作台的来源列表、文章列表和内容卡片；设置页、Dialog、通用按钮与导航尺寸保持稳定。

### R6 · 统一实时示例

- 在外观设置中增加“实时预览”卡，集中展示正文字号、次级文本与边界对比、强调色链接/选中态、以及列表留白。宽屏下预览在控件右侧 sticky 同屏展示，窄屏下回落到控件之后的单列布局。
- 预览必须直接消费当前已确认偏好，所见效果与真实作用域使用同一组 CSS 变量/属性，不维护一套平行的“示意样式”。
- 预览内不放置无法执行的假按钮；用非交互标签、文本和列表示例呈现状态。

### R7 · 反馈与可访问性

- 强调色使用 radio group 语义，高对比度使用 switch 语义，正文字号可用方向键调整，密度使用单选语义；所有控件有可访问名称和清晰焦点态。
- 修改成功才更新已确认值并展示真实保存结果；失败保留上一个已确认值，显示带上下文的可见错误与重试入口。
- 实质性界面改动完成后必须做浅色/深色、默认/高对比、最小/最大字号与三种密度的视觉及键盘验收。

## Acceptance Criteria

- [ ] AC1：进入设置页时四项控件准确回显已保存的合法值；首次启动使用陶土/普通对比/17px/默认密度。
- [ ] AC2：五种强调色在浅色和深色主题下均会真实更新全局主色、焦点环与预览强调元素，前景对比达到可用性要求。
- [ ] AC3：高对比度开关会真实改变次级文本、边界、输入框和卡片层级，在两种明暗主题下都可分辨。
- [ ] AC4：正文字号使用 14–24px、步长 1px 的 slider，位于设置行右侧控件列；鼠标拖动与键盘操作都会立即更新数字、实时预览和文章正文。
- [ ] AC5：紧凑/默认/宽松三态密度在预览和经确认的真实作用域中有清晰且一致的行高/留白差异，不改变三栏宽度。
- [ ] AC6：外观页包含统一实时预览，可在不离开设置页的情况下辨认四项偏好的当前效果，且预览不使用无行为的假控件。
- [ ] AC7：重新加载 Renderer 后恢复上次保存的四项偏好；非法数据、localStorage 读失败或写失败都显示真实错误，不展示伪成功。
- [ ] AC8：无障碍语义、键盘操作和焦点态通过组件测试；存储/应用、非法值与失败恢复通过 action 测试。
- [ ] AC9：Desktop 包级 typecheck/test、真实打包产物 E2E、`bun run check` 与 `git diff --check` 通过；若环境失败，报告真实阻断原因而不伪造通过。

## Observable Behavior Slices

### B1 · 读取、校验与恢复偏好

- Public interface：`getAppearancePreferences()` 与 `syncAppearancePreferences()`。
- Input / action：localStorage 分别为缺失、合法 version 1 JSON、非法 JSON、越界字号或未知枚举。
- Expected outcome：缺失时返回默认值；合法值被返回并应用到根元素；非法值显式抛错，不改写存储或伪装恢复成功。
- Mock boundary：使用 jsdom 的真实 localStorage、`document.documentElement.dataset` 和 style API，不 mock schema 或 DOM 应用函数。

### B2 · 保存、立即应用与失败回滚

- Public interface：`setAppearancePreferences(next)`。
- Input / action：分别修改强调色、高对比度、14px/24px 边界字号与三种密度；再覆盖 localStorage 写失败。
- Expected outcome：成功时一个版本化 JSON 存储与根元素状态一致；写失败时恢复上一个 DOM 状态并抛出原始上下文，不留下半应用状态。
- Mock boundary：仅在失败用例中 spy `localStorage.setItem` 抛错；实际校验、序列化和 DOM 更新不 mock。

### B3 · 设置控件与实时预览

- Public interface：`AppearanceSection`、强调色 radiogroup、高对比度 switch、正文 slider 与密度 segmented control。
- Input / action：用户点击色板/开关/密度，或用鼠标与方向键调整 slider；分别让 action 成功、读取失败和保存失败。
- Expected outcome：成功才确认控件值，数值和预览同步；读失败显示显式恢复默认值入口；保存失败保留上一已确认值并可重试。
- Mock boundary：组件测试只 mock appearance action，使用真实 Slider、ColorSwatch、SettingsSwitch 与 SegControl。

### B4 · 真实阅读工作台作用域

- Public interface：`.entry-article`、`.entry-list-item`、`.source-list-item` 与相关内容留白变量。
- Input / action：根元素分别应用 14px/24px 和紧凑/默认/宽松密度。
- Expected outcome：文章正文计算字号匹配偏好；来源/文章列表和内容卡片留白改变，三栏宽度、设置页和通用按钮尺寸不变。
- Mock boundary：组件测试断言语义挂点与 CSS 变量消费；最终计算样式由真实打包 E2E 断言，不在 jsdom 伪造布局引擎。

## Out of Scope

- 改动明暗主题 IPC / `nativeTheme` 语义或新增主题模式。
- 改变三栏布局宽度、字体家族、语言、缩放比例或系统级无障碍设置。
- 为 Renderer-only 偏好新增 IPC、服务端同步、账户云同步或跨包占位合同。
- 重设设置页导航、信息架构或根 `design.md`。
- 将正文 slider 误解为整个应用的界面缩放。

## Notes

- 本任务横跨持久化、根元素样式状态、设置页交互、阅读工作台与真实打包验证，按 complex task 处理，需要 `design.md` 和 `implement.md`。
- 不修改根 `design.md`；它是用户拥有的设计源文件，当前请求没有授权改写。
