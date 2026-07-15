# `@agent-collab/desktop` 规范

## 进程边界

- `src/main.ts` 拥有 Electron 生命周期、窗口、安全选项和系统菜单。
- `src/preload.ts` 是渲染进程与主进程之间的最小桥梁。
- `src/ipc/` 用 oRPC MessagePort 组织类型化调用；渲染组件不能直接导入 Electron。
- `src/actions/` 把 UI 意图转换成 IPC 调用，组件只组合动作和展示。
- `src/local-service/` 只属于主进程，拥有随包 sidecar 路径、每次启动的访问凭据、就绪/失败/中断状态和关闭生命周期。

窗口必须保持 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`。外部链接由主进程 `shell.openExternal` 打开，禁止在应用窗口内直接导航。

## IPC 约定

- channel 名集中在 `src/constants/index.ts`，使用 `agent-collab:` 前缀。
- preload 同时校验 `event.source`、可信 origin、channel 和 MessagePort 数量。
- 打包后的 `file:` 页面发送消息时，`MessageEvent.origin` 是不透明的 `null`；使用 `src/utils/renderer-origin.ts` 明确映射，不允许改成通配 origin。
- 主进程缺少窗口上下文或端口数量异常时直接抛错，让问题暴露。
- IPC 返回的跨边界数据在 action 层再用 `@agent-collab/contracts` 解析，例如 `getAppMetadata`。
- Feed handler 只通过 `ipcContext.localService` 请求 loopback HTTP；端口、token、数据库路径和 server 私有实现不能进入 Renderer。

参考：`src/preload.ts`、`src/ipc/manager.ts`、`src/ipc/context.ts`、`src/actions/app.ts`。

## React 与界面

- 路由数据通过 TanStack Router loader 获取，页面组件接收已解析数据。
- 基础布局使用组合式 `children`，不要用不断增长的布尔属性控制布局变体。
- shadcn 组件放在 `src/components/ui/`；项目组件放在 `src/components/`。
- `src/routeTree.gen.ts` 是生成文件，不得手工编辑。
- 根 `design.md` 是当前视觉合同；`demos/reader-home.html` 是必须实际使用但不能照搬的 UI 参考。当前 P1 页面只呈现添加订阅、来源选择、手动刷新、SQLite 统计和抓取诊断；文章列表、阅读状态、搜索和 AI 不创建占位入口。
- “参考 `reader-home.html`”至少包含其独立标题栏、来源栏尺度、发丝分隔、暖色表面层级和紧凑信息密度，不能只复制色板后改成通用 Dashboard。
- 当前 P1 首页使用 `216px` 全高来源栏；左栏只放真实的 `全部来源`、`需要处理` 两个 scope、真实来源列表和本地 SQLite 状态。`需要处理` 只筛选 `lastError !== null` 的来源，计数、选择保持与空结果必须来自当前 Feed 数据，不能用静态导航冒充能力。
- 添加订阅由左栏 `+` 和空状态 CTA 共同打开同一个受控 Dialog。URL 输入、校验、请求错误和 request id 都留在 Dialog 内；成功或重复订阅后关闭 Dialog 并定位真实来源。首页不得常驻添加表单。
- 主内容采用连续详情面与约 `288px` 抓取诊断栏，不用 Dashboard 卡片或装饰性统计。来源标题、最近抓取、条目数、格式和错误都必须来自真实 `Feed` 数据。
- macOS `hiddenInset` 标题栏使用原生红黄绿按钮：`BrowserWindow` 的 `trafficLightPosition` 保持 `{ x: 14, y: 14 }`。当前布局复用经验证的本地应用模式，来源栏贯穿窗口全高并以 `46px` 顶部内边距形成不可占用区，内容标题栏从来源栏右侧开始。该区域内不得放品牌、输入或按钮，也不得绘制假的 traffic lights。

参考实现：

```ts
trafficLightPosition: process.platform === 'darwin' ? { x: 14, y: 14 } : undefined;
```

```css
.platform-mac .app-sidebar {
  padding-top: 46px;
}
```

## 测试和打包

- 组件与纯函数测试放在 `src/tests/unit/`。
- IPC、窗口加载、本地 sidecar、真实 Feed 和重启持久化由 `src/tests/e2e/app.test.ts` 覆盖。
- E2E 前必须先执行 `electron-forge package`，并从产物的 `app.asar` 启动；不能直接以 Electron 自身版本冒充应用版本。
- 打包 E2E 使用收窄到 `/usr/bin:/bin` 的 `PATH`，并验证 resources 中 `agent-collab-bun` 可执行、`agent-collab-server.js` 可读；测试退出后不能留下 Electron 或 sidecar 孤儿进程。
- macOS UI 验证需要断言来源栏宽度为 `216px`、首个产品内容的纵向起点不小于 `46px`、标题栏横向起点不小于 `216px`，并用真实 Electron 窗口检查原生红黄绿按钮没有与内容重叠；CDP 页面截图不能单独证明原生窗口控件正确。

标准验证顺序：

```bash
bun run --filter @agent-collab/desktop test
bun run --filter @agent-collab/desktop typecheck
bun run --filter @agent-collab/desktop package
bun run --filter @agent-collab/desktop test:e2e
```
