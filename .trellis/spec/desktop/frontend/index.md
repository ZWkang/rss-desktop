# Desktop 开发入口

完整规则见 [桌面端规范](../index.md)，视觉合同见根 `design.md`。

## 开发前检查

- [ ] 确认逻辑属于 main、preload、IPC action、route 还是 component。
- [ ] renderer 没有直接导入 Electron 或 Node 原生模块。
- [ ] 新数据在 action 或 loader 边界完成 schema 解析。
- [ ] 页面没有不可用按钮或模拟结果。
- [ ] `routeTree.gen.ts` 由插件生成，不手工修改。
- [ ] 成功和信息类操作反馈使用右上角短暂 toast，支持手动关闭且不能长期占据内容区；错误反馈保持可见并保留请求上下文。

## 参考模式

`packages/desktop/src/routes/index.tsx` 的 loader 获取真实元数据、本地服务状态和 Feed 列表，`FeedWorkspace` 只消费已解析数据；`src/preload.ts` 对 source、origin、channel 和端口数量逐项校验。

## 质量检查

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
