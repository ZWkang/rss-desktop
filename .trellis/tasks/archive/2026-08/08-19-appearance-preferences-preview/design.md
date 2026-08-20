# 外观偏好与实时示例技术设计

## Design Read

Reading this as: 面向高频阅读用户的桌面设置页定向演进，保留现有温暖编辑感与实用主义信息层级，继续使用 Tailwind v4 + shadcn/Radix Mira + Geist/现有阅读衬线字体。

- Redesign mode：preserve，不改导航、路由、文案语气、圆角系统和字体。
- `DESIGN_VARIANCE: 4`：保持现有对齐，仅在宽屏引入“设置 + sticky 实时样张”双栏。
- `MOTION_INTENSITY: 2`：高频设置操作不做入场或尺寸动画，仅保留既有颜色/焦点反馈，并遵循 reduced motion。
- `VISUAL_DENSITY: 5`：控件保持当前桌面端紧凑度，预览以真实阅读节奏为主，不增加装饰性卡片。

`design-taste-frontend` 本身不面向密集产品 UI，本设计只采用其 redesign-preserve 审计、双模式、对比度和 pre-flight 规则；营销页 Hero、动效与图像规则不适用。

## 现状审计

- Brand tokens：温暖中性底色、陶土 `--primary`、`--radius: 0.5rem`、Geist 工具字体和 Iowan/Charter/宋体阅读字体。
- Information architecture：`/settings` 左侧 9 项导航，外观页按主题、排版、实验性外观分组。
- Existing patterns to preserve：`SettingsCard`、`SettingsRow`、`ColorSwatch`、`SettingsSwitch`、`SegControl`、显式错误 Alert 和真实保存反馈。
- Patterns to retire：四项只改 local state 的假设置、S/M/L/XL 不可见精确数值、固定 hex 色板与无实际效果的高对比度开关。

## Architecture

```mermaid
flowchart LR
  UI["AppearanceSection controls"] --> Action["appearance action"]
  Action --> Schema["version 1 Zod schema"]
  Action --> Storage["localStorage: agent-collab:appearance"]
  Action --> Root["html data attributes and CSS variable"]
  Root --> Tokens["semantic color and spacing tokens"]
  Tokens --> Preview["live reading specimen"]
  Tokens --> Workspace["source list, entry list, article body"]
  App["App startup"] --> Action
```

### 所有权与边界

- Renderer action 是外观偏好的唯一行为拥有者，负责校验、序列化、localStorage 和 DOM 应用/回滚。
- React 设置组件只持有“已确认”值和错误/重试状态，不直接写 localStorage 或 dataset。
- CSS 语义 token 是实际页面与实时预览的唯一视觉来源；预览不复制颜色/密度映射。
- 本偏好不跨 Electron 进程和 package，因此不新增 IPC 或 `@agent-collab/contracts` 类型。

## Data Contract

```ts
type AccentPreference = 'terracotta' | 'cool-blue' | 'teal' | 'amber' | 'rose';
type DensityPreference = 'compact' | 'default' | 'relaxed';

type AppearancePreferencesV1 = {
  version: 1;
  accent: AccentPreference;
  highContrast: boolean;
  bodyFontSizePx: number; // integer, 14..24
  density: DensityPreference;
};
```

- 持久化键：`agent-collab:appearance`。
- 默认值：`{ version: 1, accent: 'terracotta', highContrast: false, bodyFontSizePx: 17, density: 'default' }`。
- 读取时先 `JSON.parse`，再过 Zod schema；任何非法数据显式拒绝。
- 写入时校验完整对象，不接受任意 partial 作为 action 边界；组件在已确认对象上合并单项修改后提交。

## DOM And CSS Contract

| Preference | Root representation | Consumers |
| --- | --- | --- |
| accent | `html[data-accent]` | `--primary`, `--primary-foreground`, `--ring` |
| high contrast | `html[data-high-contrast='true'|'false']` | foreground, muted foreground, border, input, card hierarchy tokens |
| body font size | `html.style.--reader-font-size` | `.entry-article`, preview body specimen |
| density | `html[data-density]` | workspace row/card spacing variables, preview list rows |

- 强调色每种都有浅色与 `.dark` 变体，同时覆盖 primary foreground 以保证按钮文字对比。
- 高对比度只增强中性 token，不覆盖用户选定的强调色语义。
- 密度使用有限 CSS 变量而非根元素缩放，只在 `.entry-list-item`、`.source-list-item` 和明确的阅读内容容器消费。
- 文章标题、引用、代码与表格继续使用 em/rem 相对层级，不改导航、按钮或对话框文字。

### 强调色矩阵

| Accent | Light primary / foreground | Dark primary / foreground | 文本对比 |
| --- | --- | --- | --- |
| terracotta | `#a84f37` / `#ffffff` | `#e69a7c` / `#241a16` | 5.47 / 7.52 |
| cool-blue | `#365e91` / `#ffffff` | `#84a9d8` / `#101820` | 6.63 / 7.37 |
| teal | `#256d61` / `#ffffff` | `#74c7b8` / `#10201d` | 6.11 / 8.51 |
| amber | `#7a4e00` / `#ffffff` | `#e7b45a` / `#241a0a` | 7.20 / 9.02 |
| rose | `#a63d58` / `#ffffff` | `#e78ca3` / `#23141a` | 6.12 / 7.31 |

- `--ring` 与当前 primary 使用同色系；焦点可见性同时依赖现有 ring opacity 和 offset。
- 上表对比为按钮/强调面前景与 primary 背景的 WCAG 比值，均高于 4.5:1。

### 高对比中性矩阵

| Mode | foreground | muted foreground | border / input | card |
| --- | --- | --- | --- | --- |
| light high | `#0a0a09` | `#4f4d48` | `#8a857d` | `#e8e1d6` |
| dark high | `#fffaf0` | `#cfc8bc` | `#777066` | `#2c2925` |

- 高对比 token 必须在真实背景上通过文本/非文本对比检查；实现阶段若为达标需微调，仅可在同一中性色系内调整并更新 E2E 计算值，不改变强调色语义。

## State And Failure Flow

1. App 启动调用 `syncAppearancePreferences()`，读取、校验并应用偏好。
2. 设置页读取已保存偏好作为已确认 state。
3. 用户更改控件时，组件合并出完整 next 对象并调用 action。
4. action 先保留前一 DOM 快照，应用 next，再写 localStorage；写失败必须恢复 DOM 快照并抛错。
5. 组件只在 action 返回后更新已确认 state。失败保留旧值，展示带失败项的可见 Alert 和重试。
6. 初始读取非法时不静默采用默认值；界面显示“恢复默认外观”明确动作，用户执行后才覆盖坏值。

## UI Composition

### 宽屏

```text
┌─ 左侧设置列 ──────────┐  ┌─ sticky 实时预览 ────┐
│ 主题：模式 / 强调色 / 对比度 │  │ 来源标签 + 标题       │
├─────────────────────────┤  │ 正文样段 + 强调链接  │
│ 排版：14 - 24px slider      │  ├─────────────────────────┤
│       紧凑 / 默认 / 宽松     │  │ 两行列表留白样例     │
└─────────────────────────┘  └─────────────────────────┘
```

- Appearance 内容区单独扩展至约 `max-w-5xl`，其他设置分区继续 `max-w-3xl`。
- 预览是真实组件样本，直接消费语义 token，不是假截图或无行为控件。
- 唯一视觉记忆点是 sticky 阅读样张；其余保持现有 SettingsCard 秩序。

### 窄屏

- 双栏收敛为单列，预览位于主题/排版控件之后。
- 预览取消 sticky，不产生横向滚动；slider 保留完整可操作宽度。

## Slider Decision

- 使用项目已安装的 `radix-ui` Slider 新增 shadcn 风格 `components/ui/slider.tsx`，不引入新依赖。
- 单值受控 API，`min=14`、`max=24`、`step=1`；可访问名称为“正文字号”，当前 `px` 数值用 tabular number 显示。
- 整个 Slider 组位于标准 `SettingsRow` 右侧控件列，使用约 `220-240px` 的稳定宽度；当前数值与 14/24px 端点在该控件内排布，左侧不会因 Slider 变成整行布局。
- 不新增加减按钮或刻度点，避免一个 11 步调整器变成重型工具。

## Compatibility And Rollback

- 新 localStorage key 与既有 `agent-collab:theme` 独立，不迁移或改写主题值。
- 无存储值时语义与当前外观一致，发布不要求一次性数据迁移。
- 回滚源码后旧版本会忽略新 key；不影响主题、语言或阅读业务数据。
- 发布时不为未知新版本数据做静默降级；version 不匹配时显式失败，等待用户确认恢复默认。

## Validation Strategy

- Action unit：真实 jsdom localStorage/DOM，覆盖默认、合法、非法、边界、应用与写失败回滚。
- Component unit：只 mock action，覆盖回显、五种控件交互、slider 键盘、预览摘要、错误与重试。
- App unit：断言启动同步和失败显式通知。
- Workspace unit：断言指定列表/内容挂点消费密度变量，不扩散到通用组件。
- Packaged E2E：在真实 `app.asar` 中切换值，断言计算颜色、字号、列表 padding 与重启恢复，并保存浅色/深色、高对比、最小/最大字号和三种密度截图证据。
