# Desktop 开发入口

完整规则见 [桌面端规范](../index.md)，视觉合同见根 `design.md`。

## 开发前检查

- [ ] 确认逻辑属于 main、preload、IPC action、route 还是 component。
- [ ] 根据任务类型读取 [Desktop 前端 Skill 路由](./skill-routing.md)，只加载匹配的 Skill，并确认项目事实与冲突优先级。
- [ ] renderer 没有直接导入 Electron 或 Node 原生模块。
- [ ] 新数据在 action 或 loader 边界完成 schema 解析。
- [ ] 页面没有不可用按钮或模拟结果。
- [ ] `routeTree.gen.ts` 由插件生成，不手工修改。
- [ ] 成功和信息类操作反馈使用右上角短暂 toast，支持手动关闭且不能长期占据内容区；同一设置域的连续成功反馈复用稳定 toast ID 来替换上一条，不能堆叠到互相遮挡；错误反馈保持可见并保留请求上下文。

## 参考模式

`packages/desktop/src/routes/index.tsx` 的 loader 获取真实元数据、本地服务状态和 Feed 列表，`FeedWorkspace` 只消费已解析数据；`src/preload.ts` 对 source、origin、channel 和端口数量逐项校验。

## 主题偏好

修改 Electron `nativeTheme`、Renderer 主题 action、设置页外观模式或 `.dark` token 前，读取[主题偏好一致性合同](./theme-preferences.md)。主题选择同时跨越 nativeTheme、localStorage 和根元素 DOM 状态，任一写入失败都必须显式暴露并保持三方尽可能一致。

## Renderer 外观偏好

修改强调色、高对比度、阅读正文字号、工作台密度或实时预览前，读取[Renderer 外观偏好一致性合同](./appearance-preferences.md)。四项偏好只属于 Renderer，但 storage、根 DOM、React 已确认状态、真实工作台与预览必须保持一致；写失败必须完整回滚 DOM。

## Dialog 生命周期与可访问性

业务组件使用带有 `sr-only` 标题或说明的组合 Dialog 时，关闭后不得把这些语义节点残留在页面可访问性树中。若 primitive 的标题位于 Portal 内容之外，业务层必须只在 `open` 时挂载整个 Dialog，而不是仅传入 `open={false}`。

```tsx
// 错误：关闭后组合组件自己的 sr-only 标题仍可能留在语义树中
<CommandDialog open={open}>...</CommandDialog>

// 正确：关闭后整个组合 Dialog 卸载
{open ? <CommandDialog open onOpenChange={setOpen}>...</CommandDialog> : null}
```

拥有异步请求的 Dialog 在关闭或运行期变为 disabled 时，必须同时失效在途请求并清空临时输入/结果；迟到响应不得重新写回已关闭界面。单测至少断言：

- Escape 或选择完成后 `dialog` 与其隐藏 heading 均不存在，焦点归还触发器。
- disabled 从 `false` 变为 `true` 时 Dialog 关闭，后续快捷键不能重开。
- 关闭前发出的 Promise 完成后不会恢复旧结果。

## 质量检查

- [ ] 按 [Desktop 前端 Skill 路由](./skill-routing.md) 记录适用 Skill；实质性 UI 变更已运行 `web-design-guidelines`，无表现变化的改动明确为不适用。
- [ ] Electron 安全选项保持开启。
- [ ] 组件和纯函数单测通过。
- [ ] package 后从真实 `app.asar` 完成 E2E。
- [ ] `bun run --filter @agent-collab/desktop typecheck`
- [ ] `bun run --filter @agent-collab/desktop test`
- [ ] `bun run --filter @agent-collab/desktop package`
- [ ] `bun run --filter @agent-collab/desktop test:e2e`

## Electron 开发窗口管理

- 禁止使用 `open -b com.github.Electron`、通用 Electron bundle ID 或进程名来启动、置前或关闭窗口。不同仓库和 worktree 的开发运行时共享该 bundle ID，macOS 可能选中错误的 Electron.app，并在缺少应用入口时打开默认欢迎页。
- 启动和进程检查必须匹配当前仓库的绝对路径，例如 `agent-collab/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron .`；关闭时也只能操作经过该路径核验的精确 PID。
- 置前已有窗口时不得调用会创建新实例的通用 `open` 命令。若按精确 PID 激活被 macOS 自动化权限拒绝，应显式报告权限错误并保持现有实例运行，不得退回通用 bundle ID。
- 验证点：操作前后分别检查当前仓库 Electron 主进程仍为单实例，并确认没有其他仓库的裸 Electron 进程被新建。

错误：

```bash
open -b com.github.Electron
pkill Electron
```

正确：先从完整命令行核验当前仓库绝对路径和唯一 PID；无法安全置前时停止操作并暴露真实错误。

## 滚动容器规范

- 新增或改动 renderer 层滚动容器必须使用 `@/components/ui/scroll-area`，不再直接写 `overflow-y-auto` / `overflow-auto`。
- 例外场景需要在代码内标注理由：`<textarea>`、`<pre>` 内建滚动、`<fieldset>`/`<legend>` 语义容器、sticky 观察容器、原生 anchor scroll 依赖、以及 dialog 内 `max-h-*` 小型预览列表这种无需滚动位置持久化的场景。
- 父容器必须有明确高度约束（`flex-1 min-h-0` / 显式 `h-*` / `min-h-[100dvh]`），否则 ScrollArea 会向外挤压布局。
- 需要挂 ref 做 IntersectionObserver / scrollTop 持久化时，通过 `<ScrollArea viewportRef={…}>` 而不是 `querySelector`，不要依赖 `data-radix-scroll-area-viewport` DOM 属性。
- ScrollBar 方向默认 `vertical`；如需 `horizontal` 或双向，显式写出，不为“预防未来”提前引入。
- 视觉 token 沿 shadcn 默认，不改 base 文件；仅在必要时通过 className 微调透明度或 gutter。
