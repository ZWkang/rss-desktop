# `@agent-collab/desktop` 规范

## 进程边界

- `src/main.ts` 拥有 Electron 生命周期、窗口、安全选项和系统菜单。
- `src/preload.ts` 是渲染进程与主进程之间的最小桥梁。
- `src/ipc/` 用 oRPC MessagePort 组织类型化调用；渲染组件不能直接导入 Electron。
- `src/actions/` 把 UI 意图转换成 IPC 调用，组件只组合动作和展示。

窗口必须保持 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`。外部链接由主进程 `shell.openExternal` 打开，禁止在应用窗口内直接导航。

## IPC 约定

- channel 名集中在 `src/constants/index.ts`，使用 `agent-collab:` 前缀。
- preload 同时校验 `event.source`、可信 origin、channel 和 MessagePort 数量。
- 打包后的 `file:` 页面发送消息时，`MessageEvent.origin` 是不透明的 `null`；使用 `src/utils/renderer-origin.ts` 明确映射，不允许改成通配 origin。
- 主进程缺少窗口上下文或端口数量异常时直接抛错，让问题暴露。
- IPC 返回的跨边界数据在 action 层再用 `@agent-collab/contracts` 解析，例如 `getAppMetadata`。

参考：`src/preload.ts`、`src/ipc/manager.ts`、`src/ipc/context.ts`、`src/actions/app.ts`。

## React 与界面

- 路由数据通过 TanStack Router loader 获取，页面组件接收已解析数据。
- 基础布局使用组合式 `children`，不要用不断增长的布尔属性控制布局变体。
- shadcn 组件放在 `src/components/ui/`；项目组件放在 `src/components/`。
- `src/routeTree.gen.ts` 是生成文件，不得手工编辑。
- 根 `design.md` 是当前视觉合同。页面只能呈现真实能力状态；未接入的 RSS 能力用边界说明表达，不创建无法工作的按钮。

## 测试和打包

- 组件与纯函数测试放在 `src/tests/unit/`。
- IPC、窗口加载和真实应用元数据由 `src/tests/e2e/app.test.ts` 覆盖。
- E2E 前必须先执行 `electron-forge package`，并从产物的 `app.asar` 启动；不能直接以 Electron 自身版本冒充应用版本。

标准验证顺序：

```bash
bun run --filter @agent-collab/desktop test
bun run --filter @agent-collab/desktop typecheck
bun run --filter @agent-collab/desktop package
bun run --filter @agent-collab/desktop test:e2e
```
