# `@agent-collab/desktop` 规范

## 进程边界

- `src/main.ts` 拥有 Electron 生命周期、窗口、安全选项和系统菜单。
- `src/preload.ts` 是渲染进程与主进程之间的最小桥梁。
- `src/ipc/` 用 oRPC MessagePort 组织类型化调用；渲染组件不能直接导入 Electron。
- `src/actions/` 把 UI 意图转换成 IPC 调用，组件只组合动作和展示。
- `src/local-service/` 只属于主进程，拥有随包 sidecar 路径、每次启动的访问凭据、就绪/失败/中断状态和关闭生命周期。
- `src/local-service/` 同时拥有认证业务 SSE、严格 frame parser 与 main→window event forwarder；SSE ready 是本地服务 ready 的必需依赖，Renderer 不得获得 URL、端口或 token。

窗口必须保持 `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`。外部链接由主进程 `shell.openExternal` 打开，禁止在应用窗口内直接导航。

## IPC 约定

- channel 名集中在 `src/constants/index.ts`，使用 `agent-collab:` 前缀。
- preload 同时校验 `event.source`、可信 origin、channel 和 MessagePort 数量。
- 打包后的 `file:` 页面发送消息时，`MessageEvent.origin` 是不透明的 `null`；使用 `src/utils/renderer-origin.ts` 明确映射，不允许改成通配 origin。
- 主进程缺少窗口上下文或端口数量异常时直接抛错，让问题暴露。
- IPC 返回的跨边界数据在 action 层再用 `@agent-collab/contracts` 解析，例如 `getAppMetadata`。
- Feed handler 只通过 `ipcContext.localService` 请求 loopback HTTP；端口、token、数据库路径和 server 私有实现不能进入 Renderer。
- 业务事件只经 `agent-collab:business-event` 从 main 单向进入 preload；bridge 只暴露 subscribe/unsubscribe，action 必须再次 parse schema。断流进入现有 failed/interrupted 生命周期，不自动重连或退化轮询。完整约束见[本地业务事件与桌面静默同步闭环](../shared/business-event-sync.md)。
- OPML 与阅读数据各自拥有类型隔离的 main-process pending session。Renderer 只接收 `fileName`、`sessionId` 和已解析 preview/result，不接收路径或文件原文；阅读数据确认必须使用 main 保存的原文重新请求 server restore，失败保留 session，成功或取消才清理。
- Main-only 运行时设置的持久化、单 `powerSaveBlocker` 生命周期、oRPC/action 确认值与 Switch pending/error 合同见[桌面运行时设置与系统唤醒](./runtime-settings.md)。这类设置必须在窗口创建前恢复，不能放入 Renderer `localStorage` 后再回传主进程。

参考：`src/preload.ts`、`src/ipc/manager.ts`、`src/ipc/context.ts`、`src/actions/app.ts`。

## React 与界面

- 路由数据通过 TanStack Router loader 获取，页面组件接收已解析数据。
- 基础布局使用组合式 `children`，不要用不断增长的布尔属性控制布局变体。
- shadcn 组件放在 `src/components/ui/`；项目组件放在 `src/components/`。
- Dialog、Button、Input、Alert、Badge、Separator、Skeleton、Spinner、Collapsible、DropdownMenu、Select、Checkbox 等通用交互优先复用已有 shadcn 组件；导航行、条目行这类整行选择器在没有匹配的 shadcn 专用组件时使用语义化原生 `button`，不要为套用 Button variant 破坏参考布局。
- `src/routeTree.gen.ts` 是生成文件，不得手工编辑。
- 根 `design.md` 是用户拥有的视觉合同，默认只读；`demos/reader-home.html` 是产品结构参考，不是可复制的假数据页面。视觉取 `design.md`，窗口骨架、三栏关系、密度与分隔取 `reader-home.html`。
- 首页不是 Dashboard 卡片网格。应用壳使用连续 pane、暖色语义 token 和发丝分隔：全局 `36px` 标题栏，下方默认 `260px / 400px / minmax(0, 1fr)` 的来源导航、条目列表、正文阅读区；窗口小于 `1100px` 时使用 `220px / 340px / minmax(360px, 1fr)`。
- `WorkspaceSelection` 是 `inbox | unread | favorite | later | archive | feed | folder | search | all-sources | needs-attention` 判别联合。前八种显示 `EntryListPane + ArticlePane`；后两种显示 `SourceListPane + SourceDetailPane`。Search 是独立本地结果视图，不属于 `ReadingScope`；Folder 名称代表包含后代的递归阅读范围，不是来源管理筛选；抓取诊断只属于来源管理详情，不能常驻挤占阅读区。
- 左栏必须真实填满本地搜索、`收件箱`、`未读`、`收藏`、`稍后读`、`归档`、`全部来源`、`需要处理`、真实 Sources、可编辑文件夹和本地 SQLite 状态。固定底栏保持 avatar、双行本地数据库/版本/平台文本、真实 `ServiceStatusBadge` 与可用设置入口四段同栏；不能把这些事实移到另一页面来假装满足侧栏合同，也不能渲染无处理器的 disabled/no-op 设置按钮。前五项数量来自服务端 reading counts，Folder 数量来自对应递归范围的服务端未读计数，不能用当前页或直接 Feed 数估算；`需要处理` 只取 `lastError !== null`。AI 等尚无数据契约的能力不得因为参考 HTML 中存在就创建入口。
- 左栏当前导航/来源使用不透明 `surface-cream-strong` 暖底、圆角和中等字重；中栏当前条目使用同一不透明暖底铺满整行、不加卡片圆角。不能用半透明背景、描边卡片或主色实底替代 `reader-home.html` 的选择层级。
- 无衬线 UI 字体链必须以 `@fontsource-variable/geist` 实际注册的 `Geist Variable` 开头，随后在 macOS 优先回退 `PingFang SC`；中文 fallback 调整不得改写正文使用的 `--font-serif`。
- 添加订阅由左栏 `+` 和空状态 CTA 共同打开同一个受控 Dialog。URL 校验、请求错误和 request id 留在 Dialog；成功后进入新 Feed 并加载真实 Entry，但不自动打开第一篇正文；重复订阅定位现有 Feed。首页不得常驻添加表单。
- 阅读列表统一消费 `ReadingEntry`。进入任一阅读范围、切换范围、刷新和加载更多都不得自动选择条目；重复选择当前范围是 no-op，不能清空已加载列表或正文。
- 搜索输入必须有可访问 label，并只在 Enter 或按钮时提交 trim 后非空 query；输入空白不发请求，清空后回收件箱并清除正文/选择。搜索结果复用 `ReadingEntry` 与正文/状态命令，包含归档文章并继续按 createdAt/id 排序；search 不读取/保存 scope position，也不显示范围命令。
- 搜索初始 loading、empty、initial error/retry 与 load-more error 分开表现；load-more 失败保留已有结果和 request id。新 query、清空或导航切换必须使旧搜索/分页响应失效；取消归档等状态命令不能把仍匹配 query 的条目误移出搜索结果。
- 文件夹 disclosure、阅读范围选择和操作菜单是三个独立控件：展开/收起不能切换范围，选择 Folder 不能改写展开状态。新建、重命名、移动、安全删除与移动 Feed 使用 action -> IPC -> loopback HTTP；失败保留 Dialog 与最后确认树，成功后重读 folders、feeds、reading counts 和递归 Folder counts，禁止按 mutation response 乐观搬树。
- Folder 非空删除必须展示服务端 `directFeedCount` 与 `directChildFolderCount`。事实重读使用独立结果标记；部分失败只能提示“部分刷新”，不能报告所有事实已同步。较旧的 Folder count 请求不得覆盖较新的树或计数。
- 点击条目先保存独立的已打开正文快照，再发送服务端已读命令。只有提交成功才能更新状态与计数；失败保留正文、状态与选择并显示 request id。归档正文仍显示标记未读、稍后读和取消归档；“下一篇”在当前篇未读时必须等待当前篇 mark-read 成功后再打开下一篇，失败时保留当前正文。状态变化让行离开当前范围时移除中栏行并清除该行显式选择，但右栏继续持有独立正文快照；若仍属于当前范围，favorite/later/archive 分别按 starred/saved/archived timestamp + Entry id 重排，不能统一退回 createdAt 排序。
- 显式批量选择用 `Set<entryId>` 保存：加载更多保留，真实范围切换清空；请求只携带当前明确选择的 IDs。失败保留选择与已确认事实，成功只应用响应 `items` 并清除这些确认项。主动作按全部选中项是否已处于状态进行反转，混合选择的 `mark-unread`、`unstar`、`remove-from-later`、`unarchive` 等低频反向命令放在 `⋯` 溢出菜单，不能因主按钮显示正向动作而失去反向操作。集合范围不得显示跨分页“全部”命令；inbox/unread/feed/folder 继续复用 mark-read preview/commit。
- `commandReadingEntry` 校验响应 Entry ID，`commandReadingBatch` 除 schema parse 外还要校验响应 ID 集合与请求精确相同。并发 mutation 使用单调版本；较旧命令响应不得覆盖较新 counts，发现过期时从服务端重读计数。
- 正文进度只在用户明确打开 Entry 后读取；列表/范围恢复不得自动选择文章。相对 progress 基于正文自身滚动容器计算，不可滚动时为 0；用户滚动节流保存，切换 Entry/scope 与卸载前 flush。程序化恢复 scroll 不能标记为用户滚动，图片布局变化只在用户尚未滚动时额外应用一次。
- 时间线用 IntersectionObserver 跨回调维护仍可见行，保存最靠近容器顶部的 Entry ID，不保存像素。scope 恢复只请求一次 server anchor window；available 定位中栏但保持正文为空，unavailable 显式提示并加载最新页。回到最新状态必须绑定具体 scope，快速切换不能串位。
- Position action 在 schema parse 后精确绑定请求 Entry、完整 scope 和 anchor；同 Entry/canonical scope 的保存串行执行真实 IPC。位置失败显示在正文滚动容器外或中栏可见区域，保留真实重试且不阻断阅读、状态命令或导航。
- 切换范围使旧列表、加载更多和命令响应失效，刷新/重试的整页重载也必须丢弃此前的分页响应；完成中的命令若已在服务端提交，必须重新加载当前范围，不能让旧响应混入新列表。列表重载失败不得关闭已打开正文，计数失败也不得阻断列表。
- Article 只渲染经过 `sanitizeEntryContent()` 的 HTML；外链统一调用 `openExternalLink`。首页默认以 `automatic` 通过本地媒体代理加载远程图片，不放图片模式、缓存用量或清空缓存控件；`automatic / on-demand / blocked` 的全局选择及缓存管理只属于后续独立设置页。任何状态都不能让 Renderer 直连源站。
- Feed `summary` 是不可信外部字符串：列表、正文摘要头和 summary-only 正文回退必须先调用 `summaryToPlainText()`，正文 rich HTML 继续调用 `sanitizeEntryContent()`；禁止直接执行 summary HTML。
- “全部来源”的数据迁移区同时提供 OPML 导入/导出与阅读数据备份/恢复。阅读数据恢复先展示 matched/changed/unchanged/unmatched 及明细；取消零副作用，确认时锁定重复操作，失败保留预览和真实重试，成功只展示文件名和实际结果。
- 原生导出共用同目录独占临时文件 helper：`open('wx') -> write -> sync -> close -> rename`。任一步失败只清理本次已创建 temp，绝不删除目标文件；close/cleanup 错误不能吞掉，完整路径必须脱敏。
- macOS `hiddenInset` 使用原生红黄绿按钮：36px 标题栏下 `trafficLightPosition` 保持 `{ x: 14, y: 12 }`。标题内容先按 flex 几何居中，再针对 PingFang/Geist 字面偏高做 `translateY(1px)` 光学校正，使真实截图中的圆点与文字视觉中心重合。标题栏必须横跨整个窗口，首个产品内容的横向起点不小于 `76px`；来源栏从标题栏下方 `y=36px` 开始。不得绘制假的 traffic lights，也不得把品牌或按钮放进原生按钮安全区。

参考实现：

```ts
trafficLightPosition: process.platform === 'darwin' ? { x: 14, y: 12 } : undefined;
```

```tsx
<div className="grid grid-rows-[36px_minmax(0,1fr)]">
  <AppTitlebar className="pl-[76px]" />
  <div className="grid grid-cols-[260px_400px_minmax(0,1fr)]">...</div>
</div>
```

Feed 摘要错误与正确做法：

```tsx
// Wrong：执行不可信的 Feed summary HTML。
<p dangerouslySetInnerHTML={{ __html: entry.summary ?? '' }} />

// Correct：摘要只渲染纯文本投影，正文 rich HTML 走独立 sanitizer。
<p>{summaryToPlainText(entry.summary)}</p>
<article dangerouslySetInnerHTML={{ __html: sanitizeEntryContent(options).html }} />
```

## 测试和打包

- 组件与纯函数测试放在 `src/tests/unit/`。
- IPC、窗口加载、本地 sidecar、真实 Feed 和重启持久化由 `src/tests/e2e/app.test.ts` 覆盖。
- E2E 前必须先执行 `electron-forge package`，并从产物的 `app.asar` 启动；不能直接以 Electron 自身版本冒充应用版本。
- 打包 E2E 使用收窄到 `/usr/bin:/bin` 的 `PATH`，并验证 resources 中 `agent-collab-bun` 可执行、`agent-collab-server.js` 可读；测试退出后不能留下 Electron 或 sidecar 孤儿进程。
- macOS UI 验证需要断言标题栏为 `x=0, y=0, height=36px`，默认来源栏为 `x=0, y=36px, width=260px`，条目栏为 `x=260px, width=400px`，正文从 `x=660px` 开始，标题栏内容 `x>=76px`。CDP 截图只能证明 Web 内容安全区，原生红黄绿按钮仍需真实 Electron 窗口检查。

标准验证顺序：

```bash
bun run --filter @agent-collab/desktop test
bun run --filter @agent-collab/desktop typecheck
bun run --filter @agent-collab/desktop package
bun run --filter @agent-collab/desktop test:e2e
```
