# 实现计划

## 1. Red: 纯文本摘要行为

- [x] 在 `entry-content.test.ts` 添加 Hackaday 形态 HTML、实体、块级文本、非内容节点、纯文本和空文本用例。
- [x] 先证明当前缺少统一的纯文本投影行为。

## 2. Green: 摘要投影

- [x] 在 `entry-content.ts` 实现具名纯文本投影函数，使用惰性 DOMParser、非内容节点排除、块级边界和空白归一化。
- [x] 不新增依赖，不读取远程资源，不使用 `dangerouslySetInnerHTML`。
- [x] 运行最窄 helper 单测。

## 3. Red/Green: 列表与正文头部展示

- [x] 为来源标题、长文章标题、HTML 摘要和正文头部摘要增加组件测试。
- [x] 调整 EntryListPane 来源头部为可换行布局并移除来源标题 ellipsis。
- [x] 移除文章标题与摘要的固定 line clamp，使用纯文本摘要投影并完整换行。
- [x] ArticlePane 的 summary 引用块复用同一投影。
- [x] 保持来源辅助标签、搜索命中 excerpt、密度 token、选择/菜单/键盘语义和正文安全链路不变。

## 4. Refactor 与局部验证

- [x] 摘要派生使用稳定 memoization，避免无关状态变化重复解析整页 HTML。
- [x] 运行 `entry-content.test.ts`、相关 `feed-workspace.test.tsx`、Desktop typecheck 与 Desktop test。
- [x] 运行 `git diff --check`，确认没有真实用户目录、邮箱或并行改动进入任务。

## 5. UI 检查与真实应用验证

- [x] 使用 `web-design-guidelines` 检查换行、层级、按钮可用性、键盘语义与窄宽布局。
- [x] 运行 Desktop package，并从真实 app.asar 启动受控 E2E。
- [x] `agent-browser` 当前版本不支持技能文档要求的 Electron 子命令并显式返回错误；按项目规范改用真实 app.asar + Playwright/CDP，在隔离 userData 中检查 400px 中栏 DOM、几何与截图，未控制其他 checkout 的 Electron。

## 6. 完整质量门与收尾

- [x] 运行 `bun run check:residue`、`bun run check` 和 `git diff --check`。
- [x] 对照 PRD 验收标准完成 Trellis check；三轮 findings 已回到对应 Red/Green 切片修复并通过最终全仓验证。
- [x] 更新任务状态与开发日志，只提交本任务文件，不 push。

## 7. Trellis check findings 修复

- [x] Red/Green：纯文本比较符不再被当作未知标签丢弃；仅标准 HTML/SVG 标记走 fragment 投影。
- [x] Red/Green：ignored tag 按 `localName.toLowerCase()` 排除，并覆盖 SVG/foreign-content script/style。
- [x] EntryListPane 使用组件内、当前页有界的 `entry.id + raw summary` 缓存；100 条列表在选择态和 Reading state 更新时不重复解析未变摘要。
- [x] 组件测试移除 Tailwind class 断言，仅验证可访问文本、按钮和危险节点不存在。
- [x] Desktop spec 明确 Feed summary 与正文 rich HTML 的独立安全边界。
