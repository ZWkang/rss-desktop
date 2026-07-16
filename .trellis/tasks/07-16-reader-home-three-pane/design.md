# 按 reader-home 重构首页三栏技术设计

## 1. 设计读取与边界

- 这是一个真实的本地 RSS 桌面阅读器，不是营销首页或 Dashboard。用户需要在同一个稳定工作区内浏览来源、扫描条目并阅读正文。
- `demos/reader-home.html` 是产品信息架构和空间关系的直接参考：`36px` 全局标题栏，下面是 sidebar / entries / article 三栏。实现需要达到结构上可辨认，而不是只借用颜色、衬线字体或暖色表面。
- 根 `design.md` 只提供暖米色、珊瑚动作色、深暖墨色、编辑式衬线标题、发丝分隔和克制圆角。它是用户拥有且默认只读的设计源，任务基线 SHA-256 为 `9dc8f1c5115a1a79d104699732136872e1e97ed1a894ae89da62cda37913e3b4`。
- 本任务使用现有 Tailwind v4、shadcn/Radix 与 Lucide 体系，不引入平行组件库。`design-taste-frontend` 仅用于重设计审计与预检，不套用落地页模板。
- 视觉参数：variance 4，motion 2，density 7。产品壳保持紧凑，文章区允许更舒展的编辑式排版；动画只用于 Dialog、按钮和必要的状态过渡，并遵守 `prefers-reduced-motion`。
- 不新增搜索、未读、收藏、稍后读、文件夹、分类、头像或 AI 等没有真实状态与契约的能力。

## 2. 应用壳与空间结构

### 2.1 默认窗口

```text
┌────────────────────────────── 36px 全局标题栏 ──────────────────────────────┐
│ 原生窗口按钮安全区     订阅 / 当前范围或来源                      窗口操作 │
├──────── 260px ────────┬──────────── 400px ────────────┬────── 1fr ──────┤
│ sidebar               │ entries 或 sources           │ article 或 source │
│                       │                               │ details           │
│ 全部条目              │ 条目列表 / 来源目录           │ 正文 / 来源诊断    │
│ 全部来源              │                               │                   │
│ 需要处理              │                               │                   │
│                       │                               │                   │
│ 真实来源列表           │                               │                   │
│                       │                               │                   │
│ 本地服务状态           │                               │                   │
└───────────────────────┴───────────────────────────────┴───────────────────┘
```

- 默认 `1180×760` 窗口严格使用 `36px` 标题栏与 `260px / 400px / minmax(0, 1fr)` 工作区。
- macOS 沿用 Electron `hiddenInset` 和原生 `trafficLightPosition: { x: 14, y: 12 }`。标题内容在 36px 顶栏内几何居中，并向下 `1px` 修正 PingFang/Geist 的字面偏高，使真实 Retina 截图中的原生按钮与标题视觉中心重合；标题内容从约 `76px` 后开始，安全区内不放品牌、假圆点或可点击元素。
- Windows/Linux 保留现有窗口控制，并放入标题栏右侧 `no-drag` 区域；其余标题栏保持可拖拽。
- 当前最小宽度 `920px` 不改变。`1100px` 以下仍保留三栏，但自适应为 `220px / 340px / minmax(360px, 1fr)`，工作区横向溢出时由文章 pane 内部滚动承担，不能把某一栏静默隐藏或改成 Dashboard。默认窗口仍以参考尺寸为验收基准。
- 三栏是连续内容面，通过发丝边框区分，不套三张大 Card。每一栏拥有独立纵向滚动容器，标题栏不随内容滚动。

### 2.2 左栏密度

- 顶部品牌行包含产品名和唯一的“添加订阅”按钮，按钮继续打开受控 Dialog。
- Library 区依次为 `全部条目`、`全部来源`、`需要处理`，提供真实计数和明确选中态。
- Sources 区显示真实 Feed 列表，来源标题、健康/错误状态和选中态均来自当前数据。
- 底部显示本地 SQLite、应用版本和 sidecar 状态。不能复制 demo 的账户、设置或无效快捷入口。

## 3. 工作区状态机

使用显式判别联合而不是多个相互冲突的布尔值：

```ts
type WorkspaceSelection =
  | { kind: 'all-entries' }
  | { kind: 'all-sources'; feedId: string | null }
  | { kind: 'needs-attention'; feedId: string | null }
  | { kind: 'feed'; feedId: string };

type ImageLoadingMode = 'automatic' | 'on-demand' | 'blocked';
```

工作区同时维护：

- `feeds` 与 sidecar 生命周期状态。
- 当前 `WorkspaceSelection`。
- 当前 entries page、`nextCursor`、entries loading/error。
- `selectedEntryId`；新查询成功时保留仍存在的选择，否则选择第一页第一条；空列表时归零。
- 当前刷新、Dialog、notice 与 request id 状态。

状态转换规则：

- `全部条目` 和具体 Feed 进入阅读模式，中栏为 entries，右栏为 article。
- `全部来源` 和 `需要处理` 进入来源管理模式，中栏为来源目录，右栏为 source details。`需要处理` 只包含 `lastError !== null` 的真实来源。
- 从来源管理模式点击某个 Feed 的“阅读条目”或左栏 Feed 项，进入 `{ kind: 'feed' }`。
- 添加订阅成功后进入新 Feed 阅读模式并加载第一页；重复订阅定位现有 Feed。
- 刷新成功或失败后都重新读取 Feed 列表；成功时同时重新加载当前 Feed entries，失败信息保持显式。

## 4. 全局条目查询链

### 4.1 公共契约

- 复用现有 `feedEntriesQuerySchema` 的 `limit/cursor` 约束和 `EntryPage` 数据形状，新增语义明确的 `entriesQuerySchema`、`entriesResponseSchema`、`entriesActionResultSchema` 与对应类型；不改变 `Entry` 或 `FeedEntriesResponse`。
- 新接口为 `GET /api/entries?limit=<n>&cursor=<cursor>`，返回 `{ entries, nextCursor }`。服务索引同步公开 `/api/entries`。
- desktop 新增 `ipc.feed.listAllEntries` 与 Renderer action `listAllEntries(query)`。Renderer 只请求一次全局查询，禁止对每个 Feed 并发调用 `listEntries` 再拼接。

### 4.2 Repository 与排序

- `FeedRepository` 新增 `listAllEntries(options)`。SQL 不带 `feed_id` 条件，继续按 `created_at_ms DESC, id DESC` 排序并复用现有游标编码。
- 不新增数据库列、索引或 migration。当前表规模与 P1 范围下先复用已有结构；如果实际查询性能需要索引，应以测试和查询计划为证据另行处理。
- 中栏通过已加载的 `feeds` 按 `entry.feedId` 映射来源名称，因此全局响应不复制 Feed 数据，也不更改 Entry 模型。

### 4.3 加载和分页

- 首次切换范围时加载第一页，切换回来可保留已加载结果；刷新来源或 Feed 集合改变时使相关缓存失效。
- `nextCursor !== null` 时在列表底部提供真实“加载更多”，追加去重后的条目。分页失败保留已加载内容并在列表尾部显示错误与重试。
- 初始加载、空结果、初始失败和追加失败使用不同的可观察状态，不能用同一个 spinner 或空白面覆盖。

## 5. Entries 与 Article

### 5.1 条目列表

- 每行只显示真实标题、来源、作者、发布时间或抓取时间、summary 摘要与真实首图。不存在的数据直接省略，不生成占位分类、头像或未读点。
- 时间优先使用 `publishedAtMs`，其次 `updatedAtMs`，最后 `createdAtMs`；仅用于展示，不改变 repository 排序语义。
- 若清洗后的正文存在合法首张远程图片，可把同一受控图片 URL 用作缩略图；不存在则采用纯文字行，不生成渐变或假图。
- 选中态、键盘焦点与 hover 不能只依赖颜色；条目按钮使用可访问名称并支持 Enter/Space。

### 5.2 正文阅读区

- 顶部展示真实来源、标题、作者、时间与“在浏览器打开原文”（仅 `entry.url` 存在时）。
- 正文优先 `contentHtml`，其次 `contentText`，最后 `summary`。三个字段都缺失时显示“此条目未提供正文”，不能编造摘要。
- 文章正文使用可读行宽、编辑式 serif 和较疏行距；产品元数据与操作仍使用 Geist。表格、代码和超长 URL 在正文 pane 内滚动，不能撑破应用壳。
- Article 的 loading、无选择、无正文和 sanitize 后为空分别具有明确文案。

## 6. HTML 清洗与链接边界

- desktop 引入成熟的 `dompurify`，将清洗封装为纯入口 `sanitizeEntryContent(input)`；组件不能各自配置 sanitizer。
- 允许基础文章结构：段落、标题、列表、引用、代码、强调、链接、图片、figure/figcaption、分隔线和基础表格。禁止 `script`、`style`、`iframe`、`object`、`embed`、`form`、SVG、MathML、内联事件、`style/class/id` 与未知属性。
- 相对 `href/src` 仅在存在合法 `entry.url` 或 Feed `siteUrl` 基准时解析；最终只接受 `http:` / `https:`。`javascript:`、`data:` 文章链接、凭证 URL 与无基准相对地址直接移除。
- DOMPurify 返回清洗后的 fragment；随后只对已允许的 `a` 与 `img` 设置经过 URL 校验的属性，再序列化进入唯一 `dangerouslySetInnerHTML` 边界。后处理不得插入新 HTML。
- Article 容器委托处理 anchor click：始终 `preventDefault()`，校验目标仍为 HTTP(S)，再调用现有 `openExternalLink` action。Renderer 自身不能导航到远程页面。
- 单元测试使用恶意 HTML fixture 覆盖脚本、事件、危险协议、iframe、SVG、CSS、相对 URL、合法文章结构和外链点击。

## 7. 远程图片代理与缓存

### 7.1 数据流

```text
sanitized <img src>
  -> agent-collab-media://image/<base64url source>
  -> Electron protocol.handle
  -> LocalServiceManager.request('/api/media?url=...')
  -> sidecar media fetch policy
  -> disk cache hit or validated upstream fetch
  -> binary Response to <img>
```

- 在 `app.ready` 前用 `protocol.registerSchemesAsPrivileged` 注册标准、secure、支持 fetch 的 `agent-collab-media` 协议；ready 后安装 `protocol.handle`。不启用 `bypassCSP`。
- CSP 只把 `agent-collab-media:` 加入 `img-src`，不放宽 `connect-src`、`script-src` 或 `default-src`。
- main process 解码并验证协议 URL，再通过已经携带临时 token 的 `LocalServiceManager.request()` 访问 sidecar。Renderer 不接触 token，也不直接对源站发请求。
- sidecar 新增认证后的 `GET /api/media?url=` 二进制接口，以及 `GET /api/media/cache`、`DELETE /api/media/cache` JSON 接口。desktop 新增独立 `ipc.media.getCacheStatus/clearCache` 和 Renderer actions，避免把媒体状态塞入 feed namespace。

### 7.2 上游安全策略

- 从 feed fetcher 提取共享的 HTTP(S) URL、公网 DNS 与逐跳 redirect 校验，不复制一份可能漂移的 SSRF 判断；Feed 现有错误码与行为保持兼容。
- 媒体 URL 禁止内嵌凭证，只允许 HTTP(S)，每次 redirect 都重新解析和校验。请求不携带浏览器 Cookie、Authorization 或 Referer，只发送受控 `Accept` 与应用 User-Agent。
- 默认单图超时 `15s`、最多 `5` 次重定向、最大 `20 MiB`。声明长度和流式读取都执行上限检查。
- 只接受 `image/jpeg`、`image/png`、`image/gif`、`image/webp` 和 `image/avif`；拒绝 SVG、HTML、未知类型和类型不匹配响应。错误以稳定媒体错误码、request id 与 HTTP 状态显式返回。
- 本地代理隔离 Renderer Cookie/Referer，并不能隐藏用户公网 IP；产品文案不得宣称匿名。

### 7.3 三种加载模式

- `automatic`：清洗阶段把合法远程图片改写为应用协议 URL，进入视口时由浏览器加载。
- `on-demand`：初始不设置可请求的 `src`，保留 alt/caption 和“加载图片”按钮；点击只加载该张图片。
- `blocked`：不生成代理 URL，显示 alt/caption 或克制占位，不触发网络请求。
- 模式是全局阅读偏好；首页固定使用默认 `automatic`，不展示三态选择。三态持久化与交互入口只在后续独立设置页统一实现，本任务不创建设置页占位入口。

### 7.4 `1 GiB` LRU 缓存

- 缓存根目录由 Electron `app.getPath('userData')` 派生为 `media-cache`，通过新增必填 `MEDIA_CACHE_PATH` 传给生产 sidecar；开发环境提供明确默认路径。
- 使用规范化最终 URL 的 SHA-256 作为文件键，元数据记录 content type、byte length、createdAtMs 与 lastAccessedAtMs。写入采用临时文件后原子 rename，失败文件不能进入索引。
- 硬上限为具名常量 `MEDIA_CACHE_MAX_BYTES = 1_073_741_824`，即 `1 GiB`，界面显示为 `1 GB`。每次成功写入前按 `lastAccessedAtMs` 从旧到新淘汰，直到新对象写入后不超过上限。
- 同一 URL 的并发未命中请求在进程内合并，避免重复下载和相互覆盖。命中时更新访问时间但不重新访问上游。
- `GET /api/media/cache` 返回 `{ byteCount, entryCount, maxByteCount }`；`DELETE` 原子清空可管理条目并返回新状态。desktop actions 保留缓存查询与清空能力，后续由独立设置页展示格式化用量、上限和操作反馈；首页不得挂载这些控件。
- 缓存索引与磁盘不一致、淘汰失败、清空失败都抛出显式错误，不伪造成功。启动时只清理可识别的临时残留，不触碰缓存目录外文件。

## 8. 来源管理模式

- `全部来源` 中栏显示全部真实 Feed；`需要处理` 仅显示 `lastError !== null` 的 Feed。每行展示标题、URL 域名、格式、entry count、最近检查和错误摘要。
- 右栏显示当前来源的 URL、site URL、格式、entry count、创建时间、最近检查、最近成功、last error、刷新和“阅读条目”。
- 诊断信息只出现在来源管理模式，不固定占用阅读模式第三栏。
- 列表为空、筛选为空、无选择、刷新中、刷新失败与 sidecar 不可用均有独立状态。

## 9. 组件与模块边界

- `FeedWorkspace` 继续作为页面控制器，但拆分纯视图：`AppTitlebar`、`FeedSidebar`、`EntryListPane`、`ArticlePane`、`SourceListPane`、`SourceDetailPane`、`AddFeedDialog`、`ImagePolicyControl` 与 `MediaCacheControl`。
- 查询状态使用局部 hooks，例如 `useEntryPage(selection)`；不引入新的全局状态库。跨组件共享只通过控制器 state 与显式 props。
- HTML 清洗、远程 URL 归一化、媒体协议编解码、缓存实现和共享 outbound policy 各自是独立模块，不能埋在 React 组件或 route handler 内。
- 添加 shadcn 组件前必须执行 CLI `--dry-run` / `--diff`。优先复用现有 Button、Dialog、Alert、Badge、Empty、Separator、Skeleton、Spinner 与 Field；只有真实交互缺口才新增组件。
- 本任务不拆子任务。全局 entries、媒体链路和三栏 UI 共享同一 contracts/sidecar/desktop E2E，按依赖顺序做行为切片更容易保持端到端一致。

## 10. 可观察行为、公开接口与 Mock 边界

| 行为切片 | 被测公开界面 | 允许的 Unit mock | 禁止 mock / 集成边界 |
| --- | --- | --- | --- |
| 全局 entries 分页 | `GET /api/entries`、`listAllEntries()` | route 测试注入 `FeedService` | Zod contract、SQLite repository 排序与游标 |
| 单 Feed entries | 现有 `listEntries(feedId, query)` | Renderer 测试 mock action | 现有 server/repository 回归测试 |
| 工作区模式切换 | Library/Feed 可访问按钮与 pane heading | Feed/Entry fixture 和 action 边界 | 不 mock React 子组件来伪造三栏 |
| 选择、分页、刷新 | 条目选中态、正文、加载更多、错误/重试 | `listAllEntries/listEntries/refreshFeed` action | E2E 使用真实 sidecar 与 SQLite |
| HTML sanitize | `sanitizeEntryContent()` 输出与 Article link click | 不需要网络；mock `openExternalLink` | DOMPurify 本身不 mock |
| 图片三态 | Article 中 img / 加载按钮 / 阻止状态 | 媒体协议 URL 编码器 | 不以 data URL 伪造产品成功路径 |
| 媒体 fetch 安全 | `fetchMediaResource()` | 注入 fetch、address policy、时钟 | 重定向、限流、类型、流式体积必须真实执行 |
| `1 GiB` LRU | `MediaCache` 公共方法与 cache HTTP route | 临时目录、注入小容量常量与时钟 | 文件系统读写、淘汰顺序和原子写 |
| Electron 协议 | protocol handler 工厂 | 注入 `LocalServiceManager.request` | 打包 E2E 使用真实自有协议和 CSP |
| 缓存状态与清空 | `ipc.media`、Renderer control | mock media action | server route 与文件缓存集成测试 |
| 原生窗口几何 | titlebar/sidebar/entries/article bounding boxes | 不做 jsdom 几何伪断言 | 真实打包 `.app` + CDP/agent-browser |
| 订阅完整路径 | Dialog、Feed、Entry、Article | unit 只停在 Renderer action | E2E 使用阮一峰真实 Atom URL |

测试替身只放在明确的进程、网络、时钟或 Renderer action 边界。生产代码不增加 mock、静默降级或假成功分支。

## 11. 兼容、上线与回滚

- Feed/Entry schema 与 SQLite 数据不迁移，现有 per-feed API 保持兼容。新增全局 entries 和 media API 是向后兼容扩展。
- 共享 outbound policy 重构必须以现有 feed fetcher 测试全绿为前提，任何媒体需求都不能放宽 Feed 的 SSRF、重定向、超时或体积约束。
- 媒体缓存位于数据库外，可在不影响订阅与条目的情况下清空。回滚媒体功能时只需移除协议、media routes/actions 与缓存目录，不改业务数据。
- 三栏 UI 可以独立回滚到上一个 Renderer，但该回滚不删除新增 API 或缓存；跨进程版本不一致必须显式失败，不能静默退回 Renderer 直连源站。
- 实施前后复核根 `design.md` hash；任何变化都视为越界并停止收尾。
