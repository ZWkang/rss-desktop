# 设计方案：Command 搜索与阅读设置中的内容管理

## Design Read

这是一个本地 RSS 阅读器的定向重构，面向高频阅读与信息整理用户。采用 redesign-preserve：保持现有三栏结构、主题、字体、圆角和阅读路径，只重排搜索与管理入口。

- Design variance：5。允许局部结构变化，不改变整体 IA。
- Motion intensity：3。只做焦点、打开和选择反馈。
- Visual density：6。阅读器需要紧凑，但不能把管理动作堆在侧栏。
- Design system：项目现有 shadcn `radix-mira` + Tailwind v4。

`design-taste-frontend` 的营销页模式不适用于该产品界面；这里只使用 redesign audit、反模板化和视觉一致性检查。

## 现状问题

当前侧栏把搜索输入、模式 Select、提交 Button、标签 Dialog、Saved Search 和规则管理并列展示：

- 高频查询和低频管理入口权重接近。
- 狭窄侧栏同时承载输入、参数和管理，纵向空间被持续占用。
- 规则、标签和保存搜索的 CRUD 都是低频管理，不属于当前阅读范围。
- 设置页已经具备“阅读”页面，这些能力可以作为页面内区块承载，无需增加 Tab 或导航项。

## 目标信息架构

```text
阅读器侧栏
└─ 全局搜索入口
   └─ CommandDialog
      ├─ 搜索输入
      └─ 全局文章结果

设置
└─ 工作区
   ├─ 通用
   ├─ 外观
   └─ 阅读
      ├─ 保存搜索管理
      ├─ 标签管理
      └─ 内容规则
         ├─ 规则 CRUD / 排序 / 启停
         ├─ 预览全部历史规则
         └─ 评估历史
```

首页搜索与设置管理完全分离：

- Command：只搜索全部本地文章并打开结果。
- 设置页：保存搜索 CRUD、标签 CRUD、规则 CRUD/排序/启停/预览/历史。

## Command 交互

### 已选方案：触发器 + CommandDialog

用户提供的参考图是本任务的视觉锚点：

- Dialog 采用约 520px 的紧凑宽度和单层圆角容器，不使用宽大的 2xl 面板。
- 输入区位于顶部，结果紧接其下，不额外嵌套显眼的表单卡片。
- 结果为单行列表：左侧小型文章标记，中间标题，右侧 Feed 名称。
- 选中项只使用浅色背景，不使用双行摘要、日期列、Badge、Card 或额外分隔面板。
- 保留 shadcn `Command` primitive，不修改生成的 `components/ui/command.tsx`；视觉收敛只在业务组合层通过公开 `className` 完成。

```text
侧栏
┌──────────────────────────┐
│ 搜索全部文章            ⌘K │
└──────────────────────────┘

CommandDialog
┌────────────────────────────────────┐
│ 搜索全部文章…                        │
├────────────────────────────────────┤
│ 搜索结果                             │
│   本地优先 RSS 阅读器设计       产品周刊 │
│   中文词法检索实现              技术笔记 │
│   向量索引资源说明              AI 资讯  │
└────────────────────────────────────┘
```

优点：

- 狭窄侧栏只保留一个清晰入口。
- `CommandInput`、单一结果分组、键盘选择和空态符合组件原生用途。
- 输入和结果在同一面板完成，视觉结构与用户提供的参考图一致。
- 后续可接 `⌘K`，但本任务不扩成全应用命令面板。

约束：

- Command 直接展示当前关键词的首屏全局文章结果，不承载正文、分页或批量操作。
- 选择结果后关闭 Command，现有中栏承载完整搜索结果，右栏打开所选文章。
- 侧栏触发器只有“搜索全部文章”和快捷键提示，不显示模式或标签摘要。
- Command 不提供模式、标签、Saved Search、规则或任何管理动作。

### 未采用方案：侧栏内联 Command

CommandInput 与 CommandList 常驻侧栏顶部。优点是少一次打开动作；缺点是结果列表会挤占来源导航，空态也会常驻制造噪声。

## shadcn 组件方案

实现阶段使用项目包管理器执行：

```bash
bunx --bun shadcn@latest add command
```

使用官方组合：

```text
CommandDialog
├─ CommandInput
└─ CommandList
   ├─ CommandEmpty
   └─ CommandGroup（全局文章结果）
```

每个 `CommandItem` 必须位于 `CommandGroup` 内。项目是 Radix base，因此 dialog trigger 继续使用 `asChild` 语义。无需安装 shadcn Tabs，因为 Settings 已有垂直分区导航。

## 查询状态与数据流

```text
侧栏触发器
  → 打开 Command
  → 本地输入 state + 短延迟合并
  → queryEntries({
      text: { value, retrieval: 'hybrid' },
      filter: null,
      sort: { kind: 'relevance' }
    })
  → IPC / Server
  → Command 全局文章结果
  → 选择结果
  → 现有搜索 workspace + 文章阅读区
```

- Command 不直接调用 HTTP 或读取 SQLite。
- 文本搜索继续走 `queryEntries`，固定全局混合检索。
- Command 使用请求版本保护，后发查询覆盖先发查询，过期结果不得回写。
- 每个结果只占一行，显示文章标题；右侧显示 Feed 标题，不增加作者摘要或日期列。
- 服务状态、空 Feed 和索引能力仍由现有 props/state 决定。

## 阅读设置页中的内容管理

- 不新增 `SectionId`，继续使用现有 `reading` 页面。
- 把当前占位的阅读设置内容替换为真实 `ReadingSettingsSection`。
- `ReadingSettingsSection` 在现有 `max-w-3xl` 内容列中使用一个“信息管理” `SettingsCard`，内部用 Separator 纵向排列：
  1. “保存搜索”：复用 `SavedSearchManager` 的 CRUD 视图，不渲染“打开结果”。
  2. “标签”：复用独立 `TagManager`。
  3. “内容规则”：顶部保留“预览全部历史规则”“评估历史”，主体复用 `RuleManager`。
- `SavedSearchManager` 调整为纯管理组件，不进入全局搜索 Command。
- `TagWorkspaceDialog` 从侧栏移除；`TagManager` 继续专注设置页 CRUD。
- 如果阅读偏好暂时没有其他真实设置，只呈现这三个管理区块，不为路线图能力补占位控件。

“阅读”页面维持 Settings 现有的常驻 mount + `hidden` 约束，切换设置页面不销毁编辑中的本地状态。

## 可访问性

- CommandDialog 必须有可访问标题或由 `CommandDialog` 自带语义提供等价名称。
- 搜索输入继续暴露稳定的 `searchbox` 名称。
- 搜索结果使用清晰的 `CommandGroup` heading，每个结果具备可访问名称。
- CommandItem 支持上下键、Enter 和 Escape。
- 侧栏触发器保留可见焦点环和禁用态。
- Settings “阅读”按钮继续使用 `aria-current="page"` 表示当前页面。
- 规则 editor、预览、历史仍使用现有 Dialog title。

## 动效

- Command 打开/关闭使用 shadcn Dialog 默认过渡。
- CommandItem hover/selected 使用现有 semantic token。
- 不增加自定义 scale、spring、blur 或布局动画。
- reduced motion 下依赖 Radix/shadcn 的现有降级，不另造 JS 动画。

## TDD 计划

### Slice 1：Command 外壳

- Public interface：侧栏搜索触发器、Command dialog、Command input。
- 断言：ready + 有 Feed 时可打开；空库或服务失败时禁用；Escape 关闭。
- Mock：无 action 调用。

### Slice 2：全局结果列表

- Public interface：Command input、“搜索结果”分组、文章 result items。
- 断言：输入后以 hybrid + null filter 调用 `queryEntries`；列表直接显示标题与来源；过期响应不回写。
- Mock：`readingActions.queryEntries`。

### Slice 3：打开结果与状态

- Public interface：文章 result item、loading、empty、error。
- 断言：选择结果后关闭 Command 并打开文章；空查询不请求；加载、无结果、失败显式可见；不存在模式、标签或 Saved Search 分组。
- Mock：`readingActions.queryEntries`。

### Slice 4：阅读设置中的保存搜索和标签管理

- Public interface：Settings 导航“阅读”、“保存搜索”“标签管理”标题、真实 CRUD 控件。
- 断言：侧栏无管理入口；设置页可创建、编辑、删除保存搜索，可创建、重命名、删除标签；保存搜索卡片没有“打开结果”。
- Mock：Saved Search 与 Tag CRUD actions。

### Slice 5：阅读设置中的规则管理、预览与历史

- Public interface：“内容规则”标题、CRUD 控件、预览、历史 Dialog。
- 断言：设置页可加载、创建、编辑、启停、排序、删除规则，并打开真实预览和历史，失败可见。
- Mock：Rule CRUD、preview/history actions。

### Slice 6：打包边界

- Public interface：真实 `app.asar`。
- 断言：Command 完成全局文章搜索并打开结果；设置“阅读”页面完成 Saved Search、Tag、Rule 管理以及规则预览和历史。
- Mock：仅 E2E 控制的本地 Feed fixture，不 mock IPC/HTTP。

## 风险

1. 结果已经由服务端排序，Command 必须关闭 `cmdk` 的二次过滤，避免改变全局检索结果。
2. 当前 E2E 直接点击侧栏管理入口，迁移后必须分别覆盖 Command 的使用路径和设置“阅读”页面的管理路径。
3. 快速输入会产生并发查询，必须丢弃过期响应，不能让旧关键词覆盖新结果。
4. 当前 Settings 其他内容多为占位；本任务只让“阅读”页面承载三类真实管理区块，不顺手实现其他设置。
5. 当前未提交的 `article-topbar.tsx` 改动必须保持不动。

## 回滚

- Command 接线集中在侧栏搜索子组件和新增 shadcn primitive。
- Settings 内容管理集中在 `settings-shell.tsx` 和新的阅读设置 section 组件。
- 搜索数据流和规则 action 不变，可分别回滚两个 UI slice。
