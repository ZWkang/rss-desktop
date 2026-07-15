# 首页重设计实施计划

## 1. 保护设计源与确认基线

- [x] 记录并在结束时复核根 `design.md` SHA-256：`9dc8f1c5115a1a79d104699732136872e1e97ed1a894ae89da62cda37913e3b4`。
- [x] 只更新 `.trellis/spec/desktop/index.md` 中的首页实现规约，不向根 `design.md` 写入平台或组件规则。
- [x] 保留当前 Feed/IPC/HTTP/SQLite 契约和 route loader。

## 2. 先写行为测试

- [x] 改写 `feed-workspace.test.tsx` 的空状态：初始页面不存在 URL textbox；点击左栏 `+` 或空状态 CTA 后出现命名 Dialog 和自动聚焦的 Feed URL。
- [x] 覆盖 Dialog 本地校验、提交中禁用、成功关闭/选中、上游失败保持打开、Escape 关闭和重复订阅定位。
- [x] 增加 all / needs-attention scope 的真实计数、筛选、选择保持/回退和空结果行为。
- [x] 保留刷新 unchanged/error、sidecar starting/failed/interrupted 的现有断言，并改为新连续布局的语义定位。
- [x] 先运行 desktop unit tests，确认新测试在实现前按预期失败。

## 3. 增加 Dialog 基础组件

- [x] 在 `packages/desktop` 运行 `bunx --bun shadcn@latest add dialog --dry-run` 和针对现有 Button 的 `--diff`。
- [x] 新增 `src/components/ui/dialog.tsx`；不覆盖本地 `button.tsx`，检查 Lucide 图标、Radix `asChild`、Title/Description、语义 token 和 reduced-motion 行为。
- [x] 用现有 Field/Input/Button/Spinner 组合 `AddFeedDialog`，不创建平行表单原语。

## 4. 重构首页工作区

- [x] 将左栏收窄到 216px，保留 46px macOS 原生窗口按钮安全区和底部本地状态。
- [x] 加入 `all | needs-attention` scope 和实时计数；来源列表只展示 scope 结果，选中项按可见集合稳定回退。
- [x] 左栏 `+` 与空状态 CTA 接入同一受控 Dialog。
- [x] 移除主区常驻 SubscriptionForm、Card 网格和“来源概览”结构。
- [x] 建立连续的来源标题、刷新状态、元数据行与约 288px 诊断 pane；使用 Separator/Alert/Empty 等现有语义组件。
- [x] 保留 notice、抓取错误、request id 和生命周期失败的显式展示，不引入 toast 或静默降级。
- [x] 标题栏横向起点与 216px 左栏同步，Windows/Linux WindowControls 保持可用。

## 5. 样式与项目规约

- [x] 在 `global.css` 补齐需要的 semantic/font token，保持暖色单主题语言和 dark token 对应；不散落原始颜色。
- [x] 使用 editorial serif 只强调来源标题，其他产品壳维持 Geist；检查中文 fallback。
- [x] 把 216px 来源栏、Dialog 添加、真实 scope 导航、无 Dashboard 卡片和几何验收写入 `.trellis/spec/desktop/index.md`。
- [x] 执行设计预检：无假能力、无第三方品牌、无装饰统计、无多余卡片、无 traffic lights 重叠、Dialog 焦点和键盘路径完整。

## 6. 打包与真实验证

- [x] `bun run --cwd packages/desktop typecheck`
- [x] `bun run --cwd packages/desktop test:run`
- [x] `bun run --cwd packages/desktop package`
- [x] 更新 E2E：断言 sidebar x/width、品牌 y≥46、titlebar x≥216；通过 Dialog 提交真实 `https://www.ruanyifeng.com/blog/atom.xml`。
- [x] `bun run --cwd packages/desktop test:e2e`，覆盖订阅、重复、刷新、截图和完整重启恢复。
- [x] 使用真实打包产物截图与 `demos/reader-home.html` 对照标题栏、左栏密度、分隔线、表面层级和空白分配。
- [x] `bun run check`
- [x] `git diff --check`
- [x] 复核根 `design.md` SHA-256 未变化，并确认开发环境只保留一个目标 Electron 进程。
