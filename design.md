---
version: 2
name: agent-collab-reader
description: 面向本地优先 RSS 阅读器的暖色编辑式界面。产品壳保持高密度、克制和可诊断，正文阅读区用更舒展的排版区分“管理信息”和“阅读内容”。

colors:
  canvas: '#faf9f5'
  surface-soft: '#f5f0e8'
  surface-card: '#efe9de'
  surface-strong: '#e8e0d2'
  surface-dark: '#181715'
  surface-dark-elevated: '#252320'
  ink: '#141413'
  body-strong: '#252523'
  body: '#3d3d3a'
  muted: '#6c6a64'
  muted-soft: '#8e8b82'
  hairline: '#e6dfd8'
  primary: '#cc785c'
  primary-active: '#a9583e'
  on-primary: '#ffffff'
  success: '#4f8f62'
  warning: '#b88718'
  error: '#b94a48'

typography:
  chrome:
    fontFamily: 'Geist, Inter, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif'
    fontSize: 14px
    fontWeight: 450
    lineHeight: 1.45
  display:
    fontFamily: 'Cormorant Garamond, EB Garamond, Iowan Old Style, Georgia, serif'
    fontSize: 36px
    fontWeight: 500
    lineHeight: 1.12
    letterSpacing: -0.6px
  article:
    fontFamily: 'Iowan Old Style, Charter, Georgia, serif'
    fontSize: 18px
    fontWeight: 400
    lineHeight: 1.72
  utility:
    fontFamily: 'Geist Mono, JetBrains Mono, ui-monospace, SFMono-Regular, monospace'
    fontSize: 11px
    fontWeight: 500
    lineHeight: 1.4

rounded:
  xs: 4px
  sm: 6px
  md: 8px
  lg: 12px
  xl: 16px
  pill: 9999px

spacing:
  xxs: 4px
  xs: 8px
  sm: 12px
  md: 16px
  lg: 24px
  xl: 32px
  xxl: 48px

windowChrome:
  titlebarHeight: 40px
  macTrafficLightInsetX: 14px
  macTrafficLightInsetY: 14px
  macTrafficLightReservedInlineStart: 78px

signature:
  name: source-list-reader
  description: 来源栏、文章列表和正文区形成稳定三栏；选中态、未读状态和错误状态都能在不依赖颜色的情况下被识别。
---

# RSS 阅读器视觉契约

## 1. 产品语气

界面是长期使用的信息工具，不是营销网站。暖米色画布和低饱和珊瑚色负责建立亲和感，结构、文字层级和真实状态负责建立可信度。不得引入第三方品牌标识、品牌专有字体或与 RSS 产品无关的营销组件。

## 2. 当前实现与设计目标

- 当前 Electron 运行时已经安装 Geist / Geist Mono，产品壳、按钮、标签、列表和诊断信息优先使用它们。
- 静态设计 fixture 可以用开放字体或系统 serif fallback 表达正文阅读方向；真正落地前必须显式加入字体资产或保留系统 fallback，不能假定用户设备已安装。
- P1 订阅管理以产品壳字体为主；P2 正文标题和正文才进入编辑式 serif 排版。
- `demos/` 是评审用静态设计数据，不进入产品运行时，也不能被描述成已实现能力。
- `demos/reader-home.html` 不只提供颜色 token；实现需要保留其可辨识的桌面阅读器骨架：独立紧凑标题栏、左侧来源栏、浅色发丝分隔、暖色编辑式表面和高密度工具区。允许按真实 P1/P2 能力调整栏位内容，但不能只取配色后改成通用 Dashboard。

## 3. 布局

### Electron 标题栏

- 标题栏高度为 `40px`；视觉结构参考 `demos/reader-home.html` 的独立 `36px` 标题栏，并为真实 Electron 窗口拖拽和平台控制保留空间。
- macOS 使用原生红黄绿窗口按钮时，按钮定位基线为 `x: 14px, y: 14px`，标题栏左侧前 `78px` 是不可占用区。品牌标识、面包屑、标题、输入框和可点击控件都不得进入该区域。
- 预留区必须由布局 padding 或专用 grid column 建立，不能用透明假按钮或仅在截图里画三个圆点代替原生控件。
- Windows/Linux 不复用左侧预留值；其自定义窗口控制保留在右侧，并继续使用可点击的 `no-drag` 区域。

### P1 订阅管理

推荐两栏或窄三栏：来源列表负责选择，主区负责添加订阅、抓取状态和错误诊断。页面必须优先回答“是否订阅成功、最近是否抓取成功、失败发生在哪一步”。

### P2 阅读工作台

使用稳定三栏：

1. 来源栏：文件夹、订阅源、未读计数和健康状态。
2. 文章栏：来源、标题、摘要、时间、未读和收藏状态。
3. 正文栏：标题、作者、发布时间、正文、媒体和回到原文的出口。

正文行宽建议 620–680px；文章区可以舒展，但列表和工具栏保持紧凑。窄窗口应逐级折叠为列表 → 正文导航，不把三栏压成不可读的细柱。

## 4. 组件规则

- `titlebar`：保留 Electron 窗口控制与拖拽区域，不加入营销导航；macOS 内容起点不得早于 `78px`，且标题栏内交互控件必须标记为 `no-drag`。
- `source-item`：选中态同时使用背景、文字权重和可见标记；健康状态同时提供文本或可访问标签。
- `entry-item`：未读不能只靠颜色；时间和来源是辅助信息，标题始终是视觉主项。
- `reader-pane`：正文内容与应用控制明显分层；外部 HTML 只有在清洗后才能进入运行时渲染。
- `status-panel`：加载、无更新、抓取失败和解析失败是不同状态，不用一个通用 toast 代替。
- `button-primary`：珊瑚色只用于当前页面唯一主要动作；大量列表操作使用次级或文字按钮。
- `error-block`：可使用深色面承载错误码和请求摘要，但不得显示正文、凭据或完整敏感 URL 参数。

## 5. 交互与可访问性

- 所有关键状态必须有文字，不能只依赖颜色、图标或动画。
- 键盘必须能够完成来源选择、文章选择、打开正文、返回列表和提交订阅。
- `:focus-visible` 统一可见；弹层关闭后焦点返回触发元素。
- 加载状态不展示虚构百分比；后端没有取消能力时不提供取消按钮。
- 动效只用于解释状态变化，遵守 `prefers-reduced-motion`，不做装饰性漂浮或渐变动画。

## 6. 视觉纪律

- 不使用玻璃拟态、营销渐变、假统计卡或不可操作的未来导航项。
- 珊瑚色保持稀缺，只服务主要动作、焦点和少量强调。
- display serif 不使用粗黑字重；产品壳信息密度高时回到 Geist，而不是把所有标题都改成 serif。
- 卡片默认靠边框和底色分层，阴影只用于窗口或真正浮层。
- 新增 token 先进入单一 token 文件；组件内不得散落与契约重复的颜色值。

## 7. 验证门槛

- 静态 fixture 必须明确标注“设计示例，不进入产品运行时”。
- 浏览器验证至少覆盖任务声明的目标桌面尺寸；只有任务包含窄窗口适配时才把窄尺寸列入验收。
- Electron 实现必须继续使用真实契约和真实状态，不把 fixture 数据复制到运行时代码。
- macOS Electron 验证必须检查原生红黄绿按钮占位：标题栏首个产品内容的左边界不小于 `78px`，窗口缩放、主题切换和长标题都不能侵入该区域。
- UI 评审需要同时打开实现与 `demos/reader-home.html`，逐项比较标题栏、来源栏宽度、分隔线、表面层级和信息密度；只复用颜色但丢失这些结构，视为未完成参考对齐。
- 提交前运行 `bun run check` 与 `git diff --check`；涉及桌面实现时再运行 package 与真实 `app.asar` E2E。
