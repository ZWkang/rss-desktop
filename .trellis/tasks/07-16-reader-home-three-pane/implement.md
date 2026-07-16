# 按 reader-home 重构首页三栏实施计划

## 1. 进入实施前保护边界

- [x] 读取 `.trellis/spec/shared/index.md`、contracts/server/desktop 目标规范和相关 guides，确认当前 task pointer 与 git 工作区。
- [x] 记录根 `design.md` SHA-256，必须等于 `9dc8f1c5115a1a79d104699732136872e1e97ed1a894ae89da62cda37913e3b4`；后续不编辑该文件。
- [x] 运行现有 contracts、server、desktop 最窄基线测试，确认不是在未知失败上开发。
- [x] 对计划新增的 shadcn 组件先运行 CLI `--dry-run` / `--diff`；如果现有组件足够，不新增组件。

## 2. 行为切片 A：全局 entries 查询

### Red

- [x] 在 contracts 测试中先写全局 entries query/response/action-result 的解析、默认 limit、最大 limit、cursor 和错误响应测试。
- [x] 在 repository 测试中先写跨 Feed 稳定排序、相同 `created_at_ms` 的 id 排序、分页无重复/遗漏和空库测试。
- [x] 在 service/route 测试中先写 `GET /api/entries` 成功、无效 query 和错误传播测试。
- [x] 在 desktop IPC/action 测试中先写 `listAllEntries(query)` 的请求路径、解析和 request id 错误测试。
- [x] 分别运行最窄测试并确认新测试按预期失败。

### Green / Refactor

- [x] 新增全局 entries contracts 与类型，不修改 `Entry`、现有 per-feed contract 或 SQLite schema。
- [x] 实现 `FeedRepository.listAllEntries`，复用现有游标编码、页大小约束和 `(created_at_ms, id)` 排序。
- [x] 实现 service、`GET /api/entries` 和服务索引公开路径。
- [x] 实现 `ipc.feed.listAllEntries` 与 Renderer action；保持错误显式传播。
- [x] 运行 contracts/server/desktop action 最窄测试并重构重复的分页 query 组装。

## 3. 行为切片 B：共享 outbound 安全策略

### Red

- [x] 为提取后的共享 HTTP(S) 地址策略写回归测试：localhost、私网 IPv4/IPv6、凭证 URL、DNS 多地址、逐跳 redirect 和允许公网地址。
- [x] 保留并运行现有 feed fetcher 的 URL、重定向、超时、响应体积和错误码测试，确认重构前基线。

### Green / Refactor

- [x] 从 feed fetcher 提取共享 URL/address/redirect 基础能力，同时保留 Feed 专用错误映射与默认值。
- [x] 让现有 feed fetcher 使用共享策略，不放宽任何现有边界。
- [x] 运行全部 server feed 测试，确认行为与错误码兼容。

## 4. 行为切片 C：媒体抓取与 `1 GiB` LRU 缓存

### Red

- [x] 为 `fetchMediaResource` 写测试：允许的 raster content type、拒绝 SVG/HTML/未知类型、无 Cookie/Referer、逐跳校验、`15s` timeout、5 次 redirect、content-length 和流式 `20 MiB` 上限。
- [x] 为 `MediaCache` 写临时目录测试：miss 写入、hit 不访问上游、并发请求合并、原子临时文件、访问时间更新、超限 LRU 淘汰、失败不污染索引和重启恢复。
- [x] 测试使用可注入的小容量验证淘汰顺序，同时单独断言生产常量为 `1_073_741_824` 字节。
- [x] 为 `GET /api/media`、`GET /api/media/cache`、`DELETE /api/media/cache` 写认证、二进制响应、缓存状态、清空成功和清空失败测试。
- [x] 运行最窄 server 测试并确认新测试按预期失败。

### Green / Refactor

- [x] 实现媒体错误类型、受控 fetcher、请求合并和磁盘缓存；所有失败显式返回稳定错误码和 request id。
- [x] 从 Electron `userData` 派生 `media-cache`，通过 `MEDIA_CACHE_PATH` 注入 sidecar；补齐 config schema、生产必填和开发默认值测试。
- [x] 实现 media routes，并把 `1 GiB` 上限放在单一具名常量中。
- [x] 清理仅限缓存目录内可识别的临时文件，不吞掉索引、淘汰或删除错误。
- [x] 运行 server 媒体、Feed 回归与 config 测试。

## 5. 行为切片 D：Electron 自有媒体协议

### Red

- [x] 为协议 URL 编解码写合法 URL、畸形编码、非 HTTP(S)、凭证 URL 和超长输入测试。
- [x] 为 protocol handler 工厂写测试：转发到认证后的 `LocalServiceManager.request`、保留 status/content-type/cache headers、显式传播 sidecar 不可用与上游错误。
- [x] 为 `ipc.media.getCacheStatus/clearCache` 和 Renderer actions 写 schema、请求路径、成功与错误测试。

### Green / Refactor

- [x] 在 ready 前注册 `agent-collab-media` privileged scheme，在 ready 后安装 `protocol.handle`；不设置 `bypassCSP`。
- [x] 更新 CSP，仅在 `img-src` 中加入 `agent-collab-media:`。
- [x] 实现独立 media IPC namespace、actions 和缓存状态 contracts。
- [x] 确认 Renderer 无法获得 local API token，且不存在远程图片直连回退。
- [x] 运行 desktop main/IPC/action 最窄测试。

## 6. 行为切片 E：文章 HTML 清洗与图片三态

### Red

- [x] 为 `sanitizeEntryContent()` 写恶意 fixture：script、内联事件、`javascript:`、data link、iframe/object/embed/form、SVG/MathML、style/class/id、畸形 HTML 和危险相对 URL。
- [x] 写合法 fixture：段落、标题、列表、引用、代码、表格、figure、相对链接/图片解析、HTTP(S) 外链和真实 alt/caption。
- [x] 分别为 `automatic/on-demand/blocked` 写输出测试，断言只有 automatic 生成应用协议 URL，另外两种不会提前请求。
- [x] 为 Article 写正文回退顺序、外链委托到 `openExternalLink`、图片失败显式状态和首页不挂载图片设置/缓存控制的测试。
- [x] 运行 desktop unit tests 并确认新测试按预期失败。

### Green / Refactor

- [x] 引入 `dompurify`，建立唯一 sanitizer 配置和远程 URL 归一化函数；React 组件不直接处理未清洗 HTML。
- [x] 实现安全的 anchor/image 后处理、应用协议 URL 改写与 on-demand 单图加载。
- [x] 保留 sanitizer 的三种输出模式，首页固定使用 automatic；三态持久化留给后续独立设置页，不在首页放置控件。
- [x] 实现媒体缓存查询/清空 actions 与明确错误；首页不显示缓存用量或清空入口，等待后续设置页统一挂载。
- [x] 运行 sanitizer、Article 和媒体 actions 最窄测试。

## 7. 行为切片 F：真正的三栏工作区

### Red

- [x] 重写 `FeedWorkspace` 行为测试，覆盖 `all-entries/all-sources/needs-attention/feed` 四类 selection 与 pane heading。
- [x] 写全部条目首次加载、全局分页、初始失败/重试、选择保持/回退和来源名称映射测试。
- [x] 写具体 Feed entries、选择文章、正文回退、空列表、刷新后重载和刷新失败测试。
- [x] 写来源管理目录、需要处理筛选、来源详情、刷新、进入阅读模式和无选择状态测试。
- [x] 保留并调整 Dialog 创建、重复订阅、sidecar starting/failed/interrupted 测试。
- [x] 先运行 desktop component tests，确认它们因当前错误结构而失败。

### Green / Refactor

- [x] 建立 `WorkspaceSelection` 判别联合和 entries/page 状态，移除固定诊断第三栏及首页图片设置状态。
- [x] 实现全局 `36px` 标题栏、默认 `260px / 400px / 1fr` 三栏和窄窗口自适应；原生 traffic lights 使用 `{ x: 14, y: 12 }`，标题做 `1px` 字面光学校正，在真实 Retina 截图中等高居中，不伪造 traffic lights。
- [x] 实现高密度 `FeedSidebar`，左侧真实填充 Library、Sources 和本地服务状态；左栏选中项为圆角不透明暖底和中等字重，中栏选中项为整行不透明暖底。
- [x] 实现 `EntryListPane` 与 `ArticlePane`，仅呈现真实字段、真实图片与明确状态。
- [x] 实现 `SourceListPane` 与 `SourceDetailPane`，让诊断只存在于来源管理模式。
- [x] 保留 AddFeed Dialog；创建成功进入新 Feed、加载 entries 并选择第一条，重复订阅定位现有 Feed。
- [x] 拆分控制器内的纯视图组件和纯模块，不引入全局状态库。
- [x] 运行 desktop 全部 unit tests 并完成一次可访问性语义检查。

## 8. 样式和 Trellis 规约

- [x] 用现有语义 token 实现暖色产品壳、发丝分隔、紧凑列表和编辑式 Article；不散落原始颜色，不套 Dashboard Card 网格。
- [x] Article 的 table/code/长链接和三个 pane 各自滚动，默认与最小窗口都不撑破布局。
- [x] 检查 light/dark token、默认/最小窗口、键盘路径、focus-visible、屏幕阅读器命名与 `prefers-reduced-motion`。
- [x] 将最终成立的三栏、原生 traffic lights、`design.md` 只读、全局 entries、sanitize、媒体代理、三态与 `1 GiB` LRU 规则写入 `.trellis/spec/`，不编辑根 `design.md`。

## 9. 真实打包与 E2E

- [x] 先运行 `agent-browser --help` 确认本机能力；Electron 连接失败时保留真实错误，再使用打包产物和 Playwright/CDP 既有路径。
- [x] `bun run --cwd packages/contracts typecheck && bun run --cwd packages/contracts test:run`
- [x] `bun run --cwd packages/server typecheck && bun run --cwd packages/server test:run`
- [x] `bun run --cwd packages/desktop typecheck && bun run --cwd packages/desktop test:run`
- [x] `bun run --cwd packages/desktop package`
- [x] 更新打包 E2E，断言标题栏高 `36px`、默认 sidebar `260px`、entries `400px`、article 占余宽，以及 macOS 原生按钮安全区无重叠。
- [x] 使用真实 `https://www.ruanyifeng.com/blog/atom.xml` 覆盖 Dialog 订阅、真实 entries、正文选择、刷新、重复订阅和完整重启恢复。
- [x] 用 server 受控 HTTP fixture 与 desktop 协议/sanitizer 单测覆盖媒体链路，不把不稳定的公网图片是否存在作为唯一断言；测试失败显式暴露，不写产品 fallback。
- [x] 运行 `bun run --cwd packages/desktop test:e2e`，保存真实打包截图并与 `demos/reader-home.html` 对照结构、密度、分隔和左栏占用。

## 10. 总体验收与收尾

- [x] `bun run check`
- [x] `git diff --check`
- [x] 复核根 `design.md` SHA-256 仍为 `9dc8f1c5115a1a79d104699732136872e1e97ed1a894ae89da62cda37913e3b4`。
- [x] 检查 git diff 只包含本任务文件，确认没有假数据、静默降级、远程图片直连或无界缓存。
- [x] 按 `trellis-check` 执行 spec compliance、cross-layer data flow、测试与残留检查；全部通过后再提交、归档和记录会话。

## 11. 回滚点

- 全局 entries slice 可在 UI 接入前独立保留；失败时回滚新增 contract/route/action，不触碰现有 per-feed API。
- outbound policy 重构若导致 Feed 回归，先还原该重构，不以放宽安全约束换取媒体功能。
- 媒体协议或缓存失败时整体回滚该 slice；禁止把 Renderer 直连源站作为临时 fallback。
- UI slice 回滚不删除 SQLite 数据；媒体缓存可独立清空，不影响 Feed/Entry。
