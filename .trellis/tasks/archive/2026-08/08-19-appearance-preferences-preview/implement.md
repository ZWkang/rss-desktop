# 外观偏好与实时示例执行计划

## Scope And Ownership

- 实现包：`packages/desktop`。
- 不修改 Electron main/preload/IPC、`@agent-collab/contracts`、server 或根 `design.md`。
- 当前 worktree 存在其他任务未提交改动；实现必须保留它们，不重置、不格式化无关文件、不夹带非本任务差异。

## Ordered TDD Slices

### 1. 锁定偏好边界

- [x] 在 Desktop action 单测中先写失败用例：无 key 默认值、合法 version 1、坏 JSON、非法枚举、字号 13/25/非整数。
- [x] 新增 `LOCAL_STORAGE_KEYS.APPEARANCE`，实现 Zod schema、默认对象与 `getAppearancePreferences()`。
- [x] 写应用/保存失败用例，实现 `setAppearancePreferences()` 的 DOM 快照、根属性/CSS 变量更新和 localStorage 失败回滚。
- [x] 实现 `syncAppearancePreferences()`，将启动恢复接入 App；启动失败通过可见 toast 和 `console.error` 暴露真实错误。

### 2. 建立视觉 token

- [x] 在 `global.css` 定义默认阅读字号、workspace 密度变量、五种强调色的 light/dark token 和高对比 light/dark 覆盖。
- [x] 将 `.entry-article` 基准字号改为 `--reader-font-size`，保持内部相对排版层级。
- [x] 只将 `.entry-list-item`、`.source-list-item` 和明确的阅读内容留白改为密度变量，不修改三栏宽度、设置页、Dialog 或通用 Button。

### 3. 实现精确字号控件

- [x] 实现前读取 `shadcn` skill，确认现有 `components.json` 与 `radix-ui` 版本。
- [x] 在 `components/ui/slider.tsx` 新增与现有 Mira token 一致的 Radix Slider，不增加依赖。
- [x] 为 14-24px 受控单值、当前数值、端点文案、键盘调节和焦点态写组件测试后实现。

### 4. 接通设置页和实时预览

- [x] 重构 `AppearanceSection` 为一个已确认偏好对象；所有控件走同一 save/retry 状态机，不保留平行 local state 假实现。
- [x] 保留强调色 radio、高对比 switch 和密度 segmented 语义，替换字号 segmented 为 Slider。
- [x] 新增可见 Alert：读失败可明确恢复默认，保存失败可重试上一动作；无固定时间或伪成功。
- [x] 新增“实时预览”真实样本，使用相同 token 展示正文、强调色、对比度和密度，不渲染无行为假按钮。
- [x] 扩展 `SettingsContent` 的可控内容宽度：Appearance 宽屏使用设置 + sticky 预览双栏，窄屏使用单列；其他设置页保持原宽度。

### 5. 验证真实应用与视觉

- [x] 运行 action、App、SettingsShell 和 FeedWorkspace 窄范围单测，然后运行 Desktop `test:run` 与 typecheck。
- [x] 按 `web-design-guidelines` 审查新 UI，核对控件名称、键盘操作、焦点、对比、错误恢复和窄屏收敛。
- [x] 先运行 `agent-browser --help`，再按仓库规则对当前精确 Electron 实例做可见性验证；本机 CLI 不提供 Electron 连接入口，已显式记录错误并改用真实 `app.asar` 的 Playwright 自动化与截图验证。
- [x] 扩展打包 E2E：以冷蓝为非默认强调色验证 light/dark 计算值，并验证高对比、14px/24px、三种密度、真实工作台作用域和重启恢复；聚焦打包用例通过并保存四张主题/密度截图与一张 `920px` 字号控件布局截图。

### 6. 用户确认的字号控件布局

- [x] 先更新组件测试，锁定正文字号 Slider 位于 `SettingsRow` 右侧控件列，而不是整行/整卡宽布局。
- [x] 保留 14-24px、当前数值、鼠标/键盘交互和实时预览行为，仅收窄布局。
- [x] 重跑聚焦测试、Desktop typecheck、界面检查与 `git diff --check`。

## Validation Commands

```bash
bun run --filter @agent-collab/desktop test:run -- src/tests/unit/appearance.test.ts src/tests/unit/app.test.tsx src/tests/unit/settings-shell.test.tsx src/tests/unit/feed-workspace.test.tsx
bun run --filter @agent-collab/desktop typecheck
bun run --filter @agent-collab/desktop test:run
bun run --filter @agent-collab/desktop package
bun run --filter @agent-collab/desktop test:e2e
bun run check
git diff --check
```

## Risk And Rollback Points

- CSS selector ordering：accent、dark 和 high-contrast 叠加时不得相互覆盖错误。先通过计算颜色 E2E 固定再继续视觉调整。
- Storage rollback：若 action 失败测试无法证明 DOM 回滚，不进入 UI 接线。
- Density blast radius：任何通用 Button/Dialog/设置页尺寸差异都视为越界，回滚该 selector 并收窄消费挂点。
- Existing dirty worktree：只在明确属于本任务的文件中修改；若目标文件同时出现其他任务新改动，停止并向主会话报告冲突，不覆盖。

## Review Gate Before Start

- [x] PRD 无未决开放问题，密度作用域已确认。
- [x] `prd.md`、`design.md`、`implement.md` 经用户审阅。
- [x] `implement.jsonl` 与 `check.jsonl` 都包含真实 spec/research 条目和公开仓库卫生规范。
- [x] 审阅通过后才运行 `task.py start`，进入实现阶段。
