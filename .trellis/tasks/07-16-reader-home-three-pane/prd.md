# 按 reader-home 重构首页三栏

## Goal

纠正当前首页只借用表层视觉、却偏离 `demos/reader-home.html` 核心信息架构的问题。首页应成为使用真实本地 Feed 与 Entry 数据的桌面阅读器：来源导航、条目列表和选中条目阅读区构成稳定三栏，并继续保留 Electron、SQLite、sidecar、显式错误与弹窗添加订阅的完整本地应用能力。

## Confirmed Facts

- 根 `design.md` 是用户拥有且默认只读的视觉来源，只用于暖米色、珊瑚主动作、深暖墨色、衬线标题、发丝分隔与克制圆角；实现规约只能写入 `.trellis/spec/`。
- `demos/reader-home.html` 是本任务的产品结构参考。fixture 明确采用 `36px` 全局标题栏和 `260px / 400px / 1fr` 三栏工作区：sidebar、entries、article。
- 当前实现采用 `216px / 1fr / 288px`，以来源详情和抓取诊断替代了 entries/article，因此不是参考结构的实现。
- Entry 不是路线图占位。`@agent-collab/contracts` 已定义 `Entry`，包括 `title`、`author`、`summary`、`contentHtml`、`contentText` 和时间；server、IPC 与 Renderer action 已完整接通 `listEntries(feedId, query)`。
- 当前只有“单个 Feed 的条目分页”契约，没有跨 Feed 聚合接口；仓库分页游标已经使用 `(created_at_ms, id)` 稳定排序，可以扩展为全局 entries 查询而不迁移数据库。
- 当前代码没有文章 HTML 清洗边界，也没有 DOMPurify/sanitize-html 依赖；直接把 `contentHtml` 注入 Renderer 不可接受。
- 添加订阅已经通过受控 Radix Dialog 实现，真实 URL 校验、重复订阅定位和错误展示应保留。
- macOS 必须使用 Electron 原生 traffic lights，不能照搬 fixture 的假圆点；标题栏需要为原生按钮保留不可占用区。
- 真实验收 Feed 继续使用 `https://www.ruanyifeng.com/blog/atom.xml`。

## Requirements

- R1：页面结构以 `reader-home.html` 为准，默认窗口采用全局标题栏与约 `260px / 400px / 1fr` 的 sidebar / entries / article 三栏，不再以诊断面板替代阅读区。
- R2：左栏同时提供两个不同且真实的入口：`全部条目` 进入跨订阅聚合阅读流，`全部来源` 进入独立来源管理模式；另保留 `需要处理`、真实来源列表、本地 SQLite 与服务状态。搜索、未读、收藏、稍后读、文件夹和设置在没有真实状态前不得复制。
- R3：中栏在 `全部条目` 下通过新增的全局 entries 分页能力按稳定时间顺序聚合所有订阅；选择具体来源时继续通过 `listEntries(feedId, query)` 显示该来源条目。两种模式都展示真实标题、摘要、作者/时间、来源和选中态；左栏选中项使用圆角不透明暖底和中等字重，中栏选中条目使用铺满整行的不透明暖底。分页、加载、空结果与失败必须显式。
- R4：阅读模式的右栏展示当前选中 Entry 的真实标题、作者、时间和可用正文；没有选中条目时展示明确空状态。`全部来源` / `需要处理` 进入来源管理模式，中栏展示真实来源目录，右栏才显示选中来源的地址、格式、条目数、最近抓取、明确错误和刷新操作；诊断不再长期霸占阅读模式第三栏。
- R5：添加订阅继续使用弹窗；成功后选中新来源、加载其 entries 并定位第一条真实 Entry，重复订阅仍定位现有来源。
- R6：刷新来源后重新读取真实 entries，并保留 unchanged、抓取失败、request id 和 sidecar 生命周期错误的可诊断反馈。
- R7：`design.md` 只提供视觉 token 与编辑式排版，不作为营销页面组件清单套入产品；不得修改根 `design.md`。
- R8：使用原生 macOS traffic lights 和真实 Electron 窗口几何；原生按钮与标题内容在 36px 顶栏内等高居中；Windows/Linux 窗口控制继续可用。
- R9：不修改 Feed/Entry 数据模型、SQLite schema 或 sidecar 生命周期；为真实 `全部条目` 新增最窄的全局 entries repository/service/HTTP/contract/IPC/action 查询，复用现有分页约束与错误传播，不在 Renderer 扇出请求后伪聚合。
- R10：不伪造缩略图、未读状态、收藏状态、分类、作者头像或正文；缺失字段必须以克制的真实空状态呈现。
- R11：右栏优先呈现经过严格 sanitizer 清洗的真实 `contentHtml`，缺失时依次回退到 `contentText` 和 `summary`；清洗后保留的文章链接必须通过现有 Electron 外链 action 打开，不能让 Renderer 直接导航。
- R12：正文图片在首页默认自动通过本地受控媒体代理加载。代理必须隔离 Renderer Cookie/Referer，复用公网地址和重定向校验，限制协议、响应类型、体积和超时，显式呈现失败，并将成功图片缓存到应用 `userData`。图片缓存上限固定为 `1 GiB`，超过上限时按最近最少使用顺序淘汰。三种全局图片模式、缓存用量和清空操作属于后续独立设置页，本任务只保留真实 sanitizer/media 能力和 actions，不在首页放置这些控件。不得把本地代理描述为隐藏公网 IP。

## Acceptance Criteria

- [ ] 在默认 1180×760 Electron 窗口中，可明确辨认出 `reader-home.html` 的全局标题栏与 sidebar / entries / article 三栏骨架。
- [ ] 左栏、中栏、右栏分别由真实 Feed、真实 Entry 列表和真实选中 Entry 驱动，不再出现抓取诊断作为固定第三栏。
- [ ] 选择来源会读取并显示该来源的真实 entries；选择条目会更新右侧阅读区。
- [ ] `全部条目` 会通过单一真实查询跨 Feed 分页并在中栏标明来源；`全部来源` 与具体来源选择具有独立、明确的界面语义。
- [ ] `全部来源` / `需要处理` 使用来源管理模式；点击具体来源恢复“来源条目 + 文章正文”的阅读模式，两个模式共享同一个稳定应用壳。
- [ ] 阮一峰 Atom Feed 可通过 Dialog 订阅，随后看到真实条目并在右栏阅读真实内容；重复订阅、刷新和重启恢复继续通过。
- [ ] 空订阅、无条目、entries 加载失败、抓取失败、sidecar starting/failed/interrupted 都有稳定且明确的三栏或全局状态。
- [ ] 页面不出现搜索、未读、收藏、文件夹等未接通入口，也不出现虚构缩略图、头像或分类。
- [ ] 恶意或不受信任的 Feed HTML 不能执行脚本、内联事件、危险 URL 或改变应用壳；合法的基础文章排版可读，外链通过系统浏览器打开。
- [ ] 远程图片默认经应用自有协议和本地代理显示，Renderer 不直接请求源站；首页不出现图片偏好或缓存管理控件，缓存命中不重复访问上游，失败原因可诊断。
- [ ] 图片磁盘缓存不会超过 `1 GiB`，超限时按 LRU 淘汰；缓存状态与清空 actions 保持可测试，等待后续设置页统一挂载。
- [ ] macOS 原生窗口按钮不与标题栏内容重叠，并与标题内容在 36px 顶栏内垂直居中；打包 E2E 断言标题栏和三栏几何。
- [ ] `bun run check`、desktop package、真实 `app.asar` E2E 与 `git diff --check` 通过。
- [ ] 根 `design.md` SHA-256 在任务实施前后保持一致。

## Out of Scope

- 未读/已读持久化、收藏、稍后读、文件夹、全文搜索和 AI 功能。
- 伪造 demo 中的文章封面、缩略图、作者头像、主题分类或账户信息。
- 改造 Feed/Entry 后端模型或数据库 schema；放宽、替换既有 Feed 网络安全策略。

## Technical Notes

- 已确认引入成熟 HTML sanitizer：`contentHtml` 在进入 React HTML 渲染边界前严格清洗；`contentText / summary` 作为真实回退，原文 URL 使用现有 `openExternalLink`。
- 已确认同时实现 `全部条目` 和 `全部来源`，不能把两者合并成同一个筛选按钮。全局 entries 聚合属于本任务端到端范围。
- 已确认来源管理模式：`全部来源` / `需要处理` 的中栏展示来源目录、右栏展示选中来源详情与刷新；具体来源和 `全部条目` 使用 entries / article 阅读布局。
- 成熟阅读器通常组合 HTML sanitize、图片 URL 重写、媒体代理/缓存与 no-referrer：Miniflux 内置 `http-only | all | none` 媒体代理模式并默认代理图片；Feedbin 长期使用图片代理避免浏览器直接请求源站；FreshRSS 提供官方 ImageProxy 扩展。
- 本地 sidecar 媒体代理可以隔离 Renderer Cookie/Referer、执行 SSRF/重定向/类型/体积策略并落盘缓存，但源站仍能看到用户当前公网 IP。只有托管中继、系统代理或 VPN 才能隐藏公网出口，不能把本地代理宣传成匿名代理。
- 已确认远程图片在首页默认“自动通过本地代理加载”；`automatic / on-demand / blocked` 的全局选择和缓存管理后续统一进入设置页，本任务不在首页挂载，也不为尚未实现的设置页新增路由或占位按钮。
- 已确认媒体缓存容量为 `1 GiB`（`1,073,741,824` 字节，产品界面显示 `1 GB`），采用 LRU 淘汰。容量应由单一具名常量控制，缓存状态暴露当前字节数与条目数，并提供显式清空操作；不允许无界增长或静默清理失败。
- 计划使用 Electron `protocol.handle` 注册不绕过 CSP 的应用自有媒体协议；主进程通过已有带每次启动 token 的 `LocalServiceManager.request()` 请求 sidecar，Renderer 不接触 loopback token 或源 URL 请求能力。
