# 全局搜索 Command 与阅读设置内容管理 PRD

## 目标

把阅读器侧栏顶部从常驻表单重构为以 shadcn `Command` 为核心的统一搜索入口，并把规则、标签与保存搜索的低频管理能力迁入设置页的阅读设置内容区。

用户打开阅读器时应看到一个单纯的全局文章搜索入口。打开后输入关键词，下方直接列出全局匹配文章，形态类似紧凑的 Command 结果面板；规则、标签与保存搜索只在设置页“阅读”页面管理。

## 已确认决策

1. 搜索交互采用 shadcn `Command` 组件体系，不继续保留当前 `Input + Select + Button` 的常驻表单外观。
2. 规则、标签与保存搜索的管理能力离开阅读器侧栏，统一放入现有设置页“阅读”页面。
3. 不为这些管理能力新增 Tab、左侧导航项或第二层设置导航。
4. 侧栏只保留轻量搜索入口，点击后打开 shadcn `CommandDialog`，不让 Command 列表常驻侧栏。
5. 不改变搜索、保存搜索、标签、规则的服务端契约、IPC action 或持久化语义。
6. 首页 Command 只做全局文章搜索，不显示检索模式、标签、保存搜索、规则或其他命令动作。
7. 全局搜索内部固定使用现有混合检索，filter 为 `null`，不受当前 Feed、Folder、阅读范围或标签状态影响。
8. 输入后直接在 Command 列表中显示文章结果；选择结果后关闭 Command，并在现有阅读工作区打开对应文章。

## 已确认代码事实

- 当前侧栏搜索、模式、标签、保存搜索和规则入口集中在 `FeedSidebar`。
- Desktop 使用 React 19、Vite、Electron、Tailwind v4 和 shadcn `radix-mira`。
- 项目当前尚未安装 shadcn `Command` 和 `Tabs` primitive。
- 官方 shadcn `Command` 由 `cmdk` 提供，可组合 `CommandInput`、`CommandList`、`CommandGroup`、`CommandItem`、`CommandEmpty` 和 `CommandDialog`。
- 当前设置页已经有左侧分区导航，分区由 `SectionId`、`SECTION_META` 和 `SECTION_GROUPS` 驱动。
- `RuleManager` 自带真实加载、创建、修改、删除、启停和排序能力，可以挂入设置分区；规则预览与评估历史目前由外层 dialog 额外挂载。
- `TagManager` 是可独立挂载的真实 CRUD 组件；当前 `TagWorkspaceDialog` 把标签筛选和标签管理耦合在同一个 Dialog。
- `queryEntries` 已支持 `filter: null` 的全局查询，并返回可直接展示和打开的 `AdvancedSearchHit`。
- `SavedSearchManager` 的 CRUD、`TagManager` 与 `RuleManager` 已有独立真实业务能力，可集中挂入设置页。
- 现有单元测试和打包 E2E 直接依赖“管理保存搜索”“管理规则”和搜索框的可访问名称，迁移时必须重写为新的公开交互路径。
- 当前未提交的 `article-topbar.tsx` 修改不属于本任务范围。

## 需求

### R1. Command 搜索入口

- 使用官方 shadcn `Command` primitive，不手写平行 command menu。
- Command 只有搜索输入和全局文章结果列表，不包含模式、标签、Saved Search 或规则分组。
- 输入非空关键词后调用现有 `queryEntries`，固定使用 `retrieval: hybrid`、`filter: null`、`sort: relevance`。
- 结果 item 显示文章标题和来源等次要信息；选择 item 后打开对应文章。
- Command 不重新实现或绕过现有 `queryEntries` action。
- 搜索禁用条件继续由本地服务状态和 Feed 是否存在决定。
- 空查询、搜索中、无结果、错误、索引构建中、索引失败和索引不可用保持显式状态。
- 键盘操作必须覆盖聚焦、输入、上下选择、Enter 打开结果、Escape 关闭和焦点归还。

### R2. 搜索信息层级

- 主层：全局搜索输入。
- 结果层：匹配文章列表，标题为主信息，来源或时间为次要信息。
- 首页 Command 不出现模式、标签、Saved Search、规则或管理动作。

### R3. 阅读设置页中的内容管理

- 在现有 Settings 左侧导航的“阅读”页面中按顺序放置“保存搜索”“标签管理”“内容规则”三个区块，不新增导航项。
- 保存搜索区块复用 `SavedSearchManager` 的 CRUD，不进入首页全局搜索 Command。
- 标签区块复用 `TagManager` 的 CRUD，不进入首页全局搜索 Command。
- 内容规则区块复用 `RuleManager`，并提供“预览全部历史规则”和“评估历史”的现有真实入口。
- 三个区块都必须覆盖已有加载、空态、修改、删除和错误重试；规则额外覆盖启停、排序、预览和历史。
- 侧栏不保留重复的标签、保存搜索或规则管理入口。

### R4. 视觉与交互

- 保持当前主题 token、Geist 字体、Lucide 图标和现有圆角体系。
- Command 是唯一视觉焦点；结果行保持单列紧凑结构，不加入筛选工具条或多组动作菜单。
- 动效仅用于打开、关闭、焦点和选择反馈，时长不超过 180ms，并遵守 reduced motion。
- 不引入新颜色 token、渐变、玻璃效果、装饰性状态点或无意义动画。

### R5. 范围

允许修改：

- `feed-workspace.tsx` 中侧栏搜索与信息管理 dialog 接线。
- shadcn CLI 生成的 `components/ui/command.tsx` 及其依赖。
- `components/settings/*` 中现有“阅读”页面和真实规则内容。
- 对应 Desktop unit 与 packaged E2E。

不修改：

- Contracts、Server、SQLite migration、IPC action 的语义。
- `RuleManager`、`SavedSearchManager`、`TagManager` 的业务语义；允许为“使用/管理”拆分调整展示型 props 或组合边界。
- Library 列表、文章阅读区和 `article-topbar.tsx`。

## 可观察行为切片

1. **打开 Command**：给定服务 ready 且存在 Feed，用户触发搜索入口后看到唯一 Command 搜索面。
2. **输入即搜索**：输入非空关键词后，通过现有 `queryEntries` 执行不带 filter 的全局混合检索，并把结果直接列在 Command 内。
3. **打开文章**：选择任一结果后关闭 Command，现有工作区切到该全局搜索并打开对应文章。
4. **纯搜索面板**：Command 内没有模式、标签、Saved Search、规则或管理动作。
5. **状态边界**：空库、服务失败、搜索中、无结果、索引构建中、失败和不可用时，不产生模拟结果或错误成功态。
6. **管理入口迁移**：阅读器侧栏不再出现标签、保存搜索或规则管理按钮。
7. **保存搜索管理**：设置页可创建、编辑和删除保存搜索。
8. **标签管理**：设置页可创建、重命名和删除标签。
9. **规则管理与审计**：设置页可操作真实规则，并打开规则预览与评估历史；失败保留真实请求上下文。
10. **键盘路径**：键盘可完成 Command 打开、输入、结果选择和关闭，不形成焦点陷阱。

## 公开测试接口

- 可访问角色与名称：`searchbox`、`dialog`、`listbox`/Command list、`option`/Command item、设置导航按钮、规则管理标题。
- 保留现有业务 action 作为测试边界，不在组件测试里 mock HTTP：
  - `readingActions.queryEntries`
  - Saved Search CRUD actions
  - Tag CRUD actions
  - `ruleActions.listRules` 及规则 mutation actions
- 打包 E2E 从真实 `app.asar` 验证全局搜索结果选择与设置页三类管理。

## 验收标准

1. 搜索入口使用安装到项目内的 shadcn `Command` 源码组件。
2. Command 输入后直接显示全局匹配文章，查询不受当前工作区或标签筛选影响。
3. 结果可用鼠标或键盘选择，选择后在现有文章面板打开，不在 Command 中复制正文阅读界面。
4. 标签、保存搜索和规则的管理入口只存在于设置页“阅读”页面，已有真实管理能力均可用。
5. Command 不显示检索模式、标签、Saved Search、规则或管理动作。
6. 不改变现有跨进程契约和本地数据语义。
7. Desktop unit、typecheck、全仓 `bun run check`、真实 package 与 `app.asar` E2E 全部通过。
8. `web-design-guidelines` 审查无阻断可访问性问题。

## 非目标

- 不把 Command 扩展成全应用命令面板。
- 不增加云搜索、AI 问答或搜索建议服务。
- 不重做设置页全部占位分区。
- 不处理当前工作区中的 `article-topbar.tsx` 修改。

## 待决策问题

无。
