# 首页重设计技术设计

## 1. 设计边界

- 根 `design.md` 是只读设计源，任务开始时 SHA-256 为 `9dc8f1c5115a1a79d104699732136872e1e97ed1a894ae89da62cda37913e3b4`；实现结束时必须保持一致。
- `demos/reader-home.html` 提供桌面阅读器结构参考：紧凑标题栏、分栏、来源导航、发丝分隔、连续内容面和高密度信息。fixture 中的搜索、文件夹、未读、收藏、文章列表和正文不进入 P1。
- 本页是密集的本地桌面产品 UI，不是营销页。`design-taste-frontend` 只用于重设计审计、视觉纪律和预检，不套用落地页区块。
- 不改变 Feed、IPC、HTTP、SQLite 或 sidecar 契约；路由 loader 和 `FeedWorkspace` 的公开 props 保持不变。

## 2. 页面结构

默认窗口仍为 1180×760，采用三段连续工作区，不使用 Dashboard 卡片网格：

```text
┌──────────── 216px ────────────┬────────────────── 1fr ──────────────────┐
│ macOS 原生窗口按钮安全区       │ 40px 标题栏：订阅 / 当前来源      主题切换 │
│ Agent Collab               ＋ │───────────────────────────────┬─────────│
│                              │                               │         │
│ Library                      │ 来源标题与描述                  │ 抓取诊断 │
│  全部来源                 12 │                               │         │
│  需要处理                  2 │ 最近抓取结果 + 刷新             │ 状态行   │
│                              │                               │ 错误详情 │
│ Sources                      │ 条目数 / 格式 / 最近检查         │         │
│  ● 来源 A                   │                               │         │
│  ● 来源 B                   │ 连续信息面，不套卡片             │         │
│                              │                               │         │
│ 本地 SQLite · v0.1 · 就绪     │                               │         │
└──────────────────────────────┴───────────────────────────────┴─────────┘
```

### 2.1 左侧来源栏

- 宽度从 260px 收窄到 216px，保持全高和 `surface-soft`；macOS 以 46px 顶部安全区让出原生 traffic lights。
- 品牌行保留唯一主入口 `+`，打开添加订阅 Dialog。
- `Library` 只包含两个真实前端 scope：`all` 与 `needs-attention`。计数分别为 `feeds.length` 与 `feeds.filter(feed => feed.lastError !== null).length`。
- `Sources` 显示当前 scope 的来源。选中态同时使用背景、字重和 `aria-current`；健康/错误状态同时有可访问文本。
- scope 切换后若当前来源仍可见则保持选择；否则选择第一条可见来源；无可见来源时主区显示与 scope 对应的明确空状态。
- 底部继续展示本地 SQLite、应用版本、平台和 sidecar 状态，不复制 demo 的账户或设置入口。

### 2.2 标题栏

- 右侧 40px 标题栏从 216px 左栏边界后开始；标题采用 `订阅 / 当前来源` 的紧凑上下文，不横跨 macOS 安全区。
- 主题切换和 Windows/Linux 窗口控制留在 `no-drag` 区。
- 不新增搜索框、面包屑层级或不可用操作。

### 2.3 主内容与诊断

- 主内容以当前来源为唯一上下文：域名/格式作为 kicker，来源名称为主要标题，描述为次级正文，刷新为唯一页面级操作。
- 最近抓取结论使用连续状态带或 Alert；条目数、最近检查、最近成功和格式使用定义列表/信息行，依靠 `Separator` 与留白分层。
- 右侧诊断 pane 保持约 288px，以发丝线与主内容分隔。成功状态展示检查时间、域名、格式、保存条目；失败状态展示稳定错误码、消息、时间与 request id（有时）。
- 主内容和诊断都不使用 Card 容器。错误 Alert 可以保留，因为它承载语义状态而不是布局装饰。
- 空订阅状态只包含标题、短说明和“添加订阅”按钮；“需要处理”为空时说明当前没有异常来源，并提供返回“全部来源”的真实动作。

## 3. 添加订阅 Dialog

- 使用项目 `radix-mira` shadcn Dialog 源组件，必须包含 `DialogTitle` 和 `DialogDescription`。
- 左栏 `+` 与空订阅 CTA 复用同一个受控 Dialog。打开后自动聚焦 Feed URL，Escape、遮罩和关闭按钮按 Radix 语义关闭，关闭后焦点回到触发器。
- 表单继续使用 `FieldGroup`、`Field`、`FieldLabel`、`Input` 和 `FieldError`；宽度约 460px，不在窄侧栏里压缩 URL。
- 本地 URL 校验失败或上游创建失败时 Dialog 保持打开并在内部显示错误。提交中输入和按钮禁用，按钮显示 Spinner。
- 创建成功：更新 `feeds`、选中新来源、切回 `all`、清空表单并关闭 Dialog，主区显示成功结论。
- 重复订阅：定位 `existingFeedId`、切回 `all`、关闭 Dialog，并在主区显示没有重复写入的信息。
- 不通过 toast 隐藏请求错误；错误信息和 request id 必须可见。

## 4. 视觉实现

- 继续使用根 `design.md` 的暖米色、深暖墨色、珊瑚主动作与发丝边框；颜色只通过 `global.css` 语义 token 使用。
- 产品壳使用 Geist；当前来源标题可使用系统 editorial serif fallback：`Iowan Old Style, Charter, Songti SC, Georgia, serif`。不假定设备安装品牌专有字体。
- 圆角仅用于按钮、输入、Dialog、Alert 和真实交互选中面；连续 pane 与信息分区不套大圆角卡片。
- Motion 强度 2：只保留 Dialog primitive 的进入/退出和按钮反馈；遵守 `prefers-reduced-motion`，不加入装饰动画。
- 页面不引入第三方品牌标志、假 traffic lights、装饰性统计或无意义图形。

## 5. 组件与状态边界

- `FeedWorkspace` 保持控制器职责：sidecar 轮询、`feeds`、scope、selected feed、Dialog、notice 和 refresh 状态。
- 可拆分为 `FeedSidebar`、`AddFeedDialog`、`FeedDetailPane` 与 `FeedDiagnosticsPane`，通过显式 props 组合；不新增跨组件全局状态。
- 新增 `components/ui/dialog.tsx` 时先用 shadcn CLI `--dry-run` / `--diff` 审查。CLI 计划覆盖现有 `button.tsx`，不得直接 overwrite；只新增 Dialog，并保留已有 Button 实现。
- route loader、feed actions 和 preload/IPC 不变。

## 6. 可观察行为与测试边界

| 行为切片 | 被测公开界面 | Unit mock 边界 | E2E 边界 |
| --- | --- | --- | --- |
| 空首页与 Dialog | `FeedWorkspace` 的可访问 heading、button、dialog、textbox | 传入 props；不 mock Radix | 真实打包 Electron 打开/关闭 Dialog |
| URL 校验与创建 | Dialog form、`createFeed` action | mock `createFeed`，不 mock表单组件 | 真实阮一峰 Atom URL |
| 重复订阅定位 | selected source 与主区 notice | `createFeed` 抛 `FeedActionError` | 同 URL 第二次提交 |
| scope 筛选 | “全部来源 / 需要处理”按钮、计数、来源列表、空状态 | 只使用 Feed fixture，不发 action | 打包 UI 几何/基本导航 |
| 刷新与诊断 | “刷新来源”、状态文本、错误码与 request id | mock `refreshFeed` / 失败后的 `listFeeds` | 真实刷新结果 |
| 生命周期 | starting/failed/interrupted 页面 | 直接传入 `initialStatus` | sidecar 启动、关闭与重启 |
| 窗口几何 | sidebar/titlebar test id bounding boxes | 不做 jsdom 几何断言 | 原生 `.app` + CDP bounding boxes |

Mock 只停在 Renderer action 边界；不 mock Zod 契约、Radix Dialog、Electron 打包、loopback sidecar 或真实 E2E Feed。

## 7. 兼容与回滚

- 数据和契约不迁移，回滚只涉及 Renderer 组件、样式、desktop spec 和对应测试。
- 现有工作区已有未提交的首页结构改动，实施时基于当前 diff 继续收敛，不覆盖无关用户修改。
- 任务不拆子任务：Dialog、左栏、详情 pane 与 E2E 共用同一 `FeedWorkspace` 状态机，拆分会增加不必要的交接边界。
