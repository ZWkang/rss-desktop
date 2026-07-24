# Command 搜索与阅读设置内容管理实施计划

## 0. 启动门禁

- [x] 已确认搜索采用“侧栏轻量入口 + shadcn `CommandDialog`”。
- [x] 已确认设置页不新增 Tab 或导航项，继续使用现有“阅读”页面。
- [x] 已确认“阅读”页面统一承载保存搜索、标签和规则管理。
- [x] 已冻结边界：首页 Command 只做全局文章搜索；设置页管理保存搜索、标签和规则。
- [x] 已记录可观察行为、公共测试接口和 mock 边界。
- [x] 用户审阅 PRD、design 与本实施计划并明确同意启动。
- [x] 使用 `task.py start` 进入实现状态；本次由已派发的 Trellis implementer 在当前共享 checkout 中实施，并显式保护既有并行改动。

门禁未满足前不修改产品源码、不安装组件、不更新依赖。

## 1. 基线与保护范围

1. 启动后读取 `implement.jsonl` 中的全部规范，并核对根 `design.md`、`components.json` 和当前依赖。
2. 记录启动时 `git status`，保持既有 `article-topbar.tsx` 与生成路由顺序变化不动，不把它们纳入本任务提交。
3. 运行最窄 Desktop 基线：

```bash
bun run --filter @agent-collab/desktop typecheck
bun run --filter @agent-collab/desktop test:run
```

4. 先把现有全局搜索与三类管理 E2E 路径标记为迁移断言，不通过删除测试来获得绿色。

## 1.1 需求校准记录

实现首轮曾把 Command 做成“查询 + 模式 + 标签 + Saved Search”的动作集合。用户通过参考图明确纠正：首页只需要输入即出文章结果的全局搜索列表。旧 Slice 2/3 的测试和实现不再代表需求，必须以新的失败测试替换，不能保留隐藏分组或兼容入口。

视觉复核时用户进一步指出首轮业务组合样式过度。shadcn primitive 保持 CLI 原样，业务层必须按参考图收敛为约 520px 的单层 Command、顶部输入和单行结果，不保留 2xl 宽度、双行标题/作者、日期列或额外卡片化装饰。

## 2. Slice 1：Command primitive 与打开路径

进度：已完成 Red → Green。已安装官方 shadcn `Command` 及依赖；focused test 覆盖触发器、命名 Dialog、Command 输入、Meta/Ctrl+K、Escape、焦点归还与禁用边界。

先写失败测试，再实现：

- Public interface：侧栏“搜索全部文章”按钮、名为“搜索全部文章”的 Dialog、Command searchbox。
- 行为：服务 ready 且存在 Feed 时可点击打开；`Meta/Ctrl + K` 可打开；Escape 关闭并把焦点还给触发器。
- 边界：空库、服务启动失败或不可搜索时触发器禁用，不打开空 Command。
- Mock：无 action 调用。

实现步骤：

1. 使用项目 shadcn 配置安装官方 `command` primitive：

```bash
cd packages/desktop
bunx --bun shadcn@latest add command
```

2. 检查生成的 `components/ui/command.tsx` 与依赖变更，不手写平行 primitive。
3. 新增业务组件 `components/entry-search-command.tsx`，内部拥有输入、加载与结果状态，通过注入的 `queryEntries` action 读取真实全局结果。
4. `FeedSidebar` 把常驻搜索表单替换为“搜索全部文章”轻量触发器；快捷键只在阅读工作区注册，不扩展为命令动作面板。

最窄验证：

```bash
bun run --filter @agent-collab/desktop test:run -- entry-search-command
bun run --filter @agent-collab/desktop typecheck
```

## 3. Slice 2：全局文章结果列表

进度：已完成 Red → Green。focused test 覆盖固定全局 hybrid 合同、服务端顺序、空查询不请求、过期响应丢弃，以及标题/Feed 来源的单行结果结构。

先写失败测试，再实现：

- Public interface：CommandInput、“搜索结果”分组、文章 result items。
- 行为：输入非空文本后执行 `hybrid + filter:null + relevance` 查询，结果直接显示文章标题和 Feed 来源。
- 并发：快速输入时只允许最新请求回写；空输入不请求。
- Mock：只 mock `readingActions.queryEntries`，不 mock HTTP 或复制查询规则。

实现约束：

- 使用现有 `advancedEntryQuery` 等价合同，不增加新 action 或 IPC。
- 关闭 `cmdk` 二次过滤，保持服务端相关性顺序。
- Command 只展示首屏结果摘要，不渲染正文、分页或批量操作。

## 4. Slice 3：打开结果与搜索状态

进度：已完成 Red → Green。focused test 覆盖 Enter 选择、Dialog 关闭、焦点归还、workspace selection/opened entry，以及 idle/loading/empty/error/retry 状态。

先写失败测试，再实现：

- Public interface：文章 result item、loading、empty、error 和 retry。
- 行为：选择结果后关闭 Command，FeedWorkspace 切到同一全局搜索并打开对应文章。
- 状态：空查询提示、搜索中、无结果、索引构建/失败/不可用与普通错误显式显示。
- 纯度：Command 中不存在检索模式、标签、Saved Search、规则或管理动作。
- Mock：`readingActions.queryEntries`。

实现步骤：

1. Command 输入 state 与当前 workspace 查询 state 解耦，清空输入不会提前切换工作区。
2. 选择结果时向 FeedWorkspace 回传 `{ query, hit }`，由唯一 owner 更新 search selection 和 opened entry。
3. 从 `FeedSidebar` 移除模式、标签、Saved Search 和规则入口。
4. 从 `FeedWorkspace` 移除旧 information-management Dialog 状态与挂载，但保留设置页使用的真实业务组件。

## 5. Slice 4：阅读设置中的保存搜索与标签管理

进度：已完成。现有“阅读”页面挂载单一“信息管理”卡片，Saved Search 收敛为纯 CRUD，Tag 管理继续复用既有组件；未新增设置导航项。

先写失败测试，再实现：

- Public interface：Settings “阅读”导航、“信息管理”卡片、“保存搜索”“标签管理”标题和真实 CRUD 控件。
- 行为：保存搜索可创建、编辑、删除；标签可创建、重命名、删除；设置页不显示“打开结果”或当前标签筛选。
- Mock：Saved Search CRUD actions、Tag CRUD actions。

实现步骤：

1. 新增 `components/settings/sections/reading.tsx`，在一个 `SettingsCard` 中用 `Separator` 组织三个管理区块。
2. `SettingsShell` 让现有 `reading` id 渲染真实 `ReadingSettingsSection`，不新增 `SectionId`。
3. 将 `SavedSearchManager` 收敛为纯管理组件，移除默认执行行为和“打开结果”卡片 footer。
4. 直接复用 `TagManager`；不复制 tag action、加载状态或删除约束。
5. 设置页面持续挂载但 hidden 的行为保持不变。

## 6. Slice 5：阅读设置中的规则管理与审计

进度：已完成。规则 CRUD、排序、启停、预览与历史入口迁入“阅读”页面，继续使用既有 action 与 Dialog。

先写失败测试，再实现：

- Public interface：“内容规则”标题、规则 CRUD/排序/启停控件、“预览全部历史规则”“评估历史” Dialog。
- 行为：设置页覆盖加载、空态、创建、编辑、删除、启停、排序、预览和历史；请求失败保持可见并可重试。
- Mock：Rule CRUD、reorder、preview 与 history actions。

实现步骤：

1. 在 `ReadingSettingsSection` 中复用 `RuleManager`。
2. 把当前 FeedWorkspace 外层的 `RuleEvaluationPreviewDialog` 与 `RuleEvaluationHistoryDialog` 迁到规则区块顶部。
3. 不改变 Rule action、query contract、求值语义或审计数据。

## 7. 组件与状态整理

1. 删除 FeedWorkspace 已无消费者的 information-management state、props、imports 与 Dialog 分支。
2. 将 Command 的输入、数据加载和临时结果限制在业务组件内；正式 workspace selection 与 opened entry 继续由 FeedWorkspace 拥有。
3. 复用已有 `Button`、`Badge`、`Separator`、`SettingsCard`、`ScrollArea` 和 manager 组件。
4. 不为未来能力创建占位按钮、空设置或第二套管理组件。
5. 运行格式化后检查 `routeTree.gen.ts` 只由路由插件生成，本任务不手工编辑。

## 8. Unit 与集成测试迁移

按公共行为迁移测试：

- `entry-search-command`：打开/关闭、快捷键、焦点、全局查询合同、结果列表、并发过期响应、加载/无结果/失败和结果选择。
- `feed-workspace`：侧栏只剩全局搜索入口；选择结果后切到 search workspace 并打开文章；旧模式、标签与管理入口消失。
- `settings-shell` / `reading`：现有“阅读”页面显示三个管理区块，没有新 Tab 或导航项。
- managers：Saved Search 只有 CRUD；Tag 与 Rule 的 loading/empty/error/retry/mutation 行为保持。

测试禁止：

- 用测试专用按钮绕过 Command。
- mock IPC 后再把结果伪装成真实打包验证。
- 因选择器迁移而删除并发、错误或契约断言。

最窄验证：

```bash
bun run --filter @agent-collab/desktop test:run
bun run --filter @agent-collab/desktop typecheck
```

## 9. 真实打包 E2E

进度：已完成。真实 package 的 3 条 Playwright E2E 全部通过；搜索截图确认约 520px 单层 Command、输入直连列表、单行标题/Feed 来源、信号色文章标记，以及仅当前选中项使用浅色背景。

1. 更新现有 E2E 为两条公开路径：
   - 阅读器：打开 Command，输入关键词看到全局文章结果，并用键盘或鼠标打开结果。
   - 设置页：进入“阅读”，完成 Saved Search、Tag、Rule 管理以及规则预览和历史。
2. 从真实 package 和 `app.asar` 启动，不使用 Vite dev server 代替。
3. 按项目规范先运行 `agent-browser --help`；若 Electron 连接能力不可用，显式记录错误，再使用真实打包产物的 Playwright 流程。

```bash
bun run --filter @agent-collab/desktop package
bun run --filter @agent-collab/desktop test:e2e
```

## 10. UI 与可访问性检查

进度：已完成。按最新版 Web Interface Guidelines 检查命名、键盘路径、焦点、禁用态、长文本截断和显式异步状态，未发现新增问题。

实现完成后运行 `web-design-guidelines`：

- Dialog 名称、searchbox、CommandGroup heading 和 CommandItem 键盘路径清晰。
- 触发器有焦点环、禁用态和快捷键提示，不显示模式或标签摘要。
- Settings 只有现有“阅读”导航，没有新增 Tab。
- 三个管理区块的 heading 层级、错误状态、确认 Dialog 和滚动容器可达。
- 动效只使用 Dialog 默认过渡并遵守 reduced motion。

## 11. 完整质量门禁

进度：Desktop focused/full unit、typecheck、真实 package/E2E、全仓 lint/typecheck/test、任务文件格式检查、residue 与 `git diff --check` 均通过。根级 `bun run check` 的 `format:check` 仍被启动前已有的 `article-topbar.tsx` 改动和未由本任务修改的 `demos/settings-page.html` 拦截；本任务未格式化或覆盖这两个文件。

```bash
bun run --filter @agent-collab/desktop test:run
bun run --filter @agent-collab/desktop typecheck
bun run --filter @agent-collab/desktop package
bun run --filter @agent-collab/desktop test:e2e
bun run check
git diff --check
```

同时检查：

- 没有修改 Contracts、Server、migration 或 IPC 语义。
- 没有提交个人邮箱、真实用户目录或工作区绝对路径。
- 没有纳入启动前既有的无关改动。
- 失败、空态和不可用状态没有模拟成功或静默降级。

## 12. 回滚点

- Command primitive 或键盘语义不符合项目：保留失败测试，回滚 Slice 1，不恢复手写 command menu。
- 搜索数据流偏移：回到现有 FeedWorkspace handler，不复制 action 或查询契约。
- Settings manager 迁移失败：保留 standalone managers，回滚 ReadingSettingsSection 挂载，不把管理入口偷偷放回侧栏。
- 真实 package/E2E 失败：暴露真实打包或 Electron 错误，不以 dev server 截图代替。

## 13. 最终验证

- [x] 全局搜索 Command 只显示文章结果，选择或 Enter 后关闭并直接打开精确目标文章。
- [x] 设置“阅读”页面承载 Saved Search、Tag、Rule 管理，没有新增 Tab 或导航项。
- [x] shadcn `command.tsx` 与 CLI 输出一致，视觉收敛只发生在业务组合层。
- [x] Focused：101 tests。
- [x] Desktop：36 files / 252 tests。
- [x] Desktop typecheck、package、真实 `app.asar` E2E 3/3。
- [x] 全仓 lint、typecheck、tests、`check:residue`、任务文件 Prettier、`git diff --check`。
- [ ] 根 `format:check` 被任务前既有且受保护的 `demos/settings-page.html` 与 `article-topbar.tsx` 阻断；本任务未修改或纳入这两个文件。
