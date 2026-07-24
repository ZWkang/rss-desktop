# 侧栏搜索入口与中文字体校准

## Goal

将侧栏全局搜索入口还原为改造前的紧凑搜索框视觉，并为中文界面补齐稳定的系统字体链。保留现有 Command 搜索、快捷键和结果直开行为。

## Requirements

- 侧栏搜索入口恢复为 `32px` 高、`13px` 文本、紧凑左右内边距的输入框式触发器，与设置页搜索框保持同一密度。
- 入口继续是语义化按钮，保留搜索图标、`⌘K` 提示、disabled、焦点样式与点击打开 Command。
- 不把入口改成真实输入框；查询仍只发生在 Command 内，避免出现两个输入状态。
- 为无衬线 UI 字体补齐明确的中文系统 fallback，macOS 优先 `PingFang SC`，避免 Electron 的泛型 `sans-serif` 选择漂移。
- 不修改阅读正文的衬线字体、不重排设置页结构，也不改变 Command 弹窗、检索请求或结果选择行为。

## Acceptance Criteria

- [x] 侧栏搜索入口与历史紧凑样式一致，不再呈现为大号粗体 outline 按钮。
- [x] 搜索入口的可访问名称仍为“搜索全部文章”，点击及 `⌘K` / `Ctrl+K` 均打开原 Command。
- [x] 设置页和其他无衬线中文 UI 使用显式中文系统字体链，英文仍由 Geist 呈现。
- [x] Command 关闭卸载、焦点归还、disabled 与结果直开回归保持通过。
- [x] Desktop focused/full tests、typecheck、package、真实 `app.asar` E2E、`check:residue` 与 `git diff --check` 通过。

## Notes

- 可观察切片：入口几何与排版；点击/快捷键打开；关闭后焦点归还；设置页中文字体计算结果。
- Public interface：`button[name="搜索全部文章"]`、Command dialog、Settings 页面根节点的 computed `font-family`。
- Mock 边界：组件测试只 mock 既有 `searchEntries` action；不 mock 字体加载、Dialog primitive 或私有 React state。
- 当前未提交的 `article-topbar.tsx` 与 `routeTree.gen.ts` 不属于本任务，禁止修改或暂存。
