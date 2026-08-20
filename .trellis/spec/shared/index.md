# 共享工作区规范

## 适用范围

这些规则适用于根工作区和 `packages/*` 全部包。

## 包边界与依赖方向

- `packages/contracts` 只拥有跨进程、跨包的 Zod 契约和推导类型，不依赖其他工作区包。
- `packages/server`、`packages/mcp`、`packages/cli` 和 `packages/desktop` 可以依赖 `@agent-collab/contracts`，但不能导入 server/Desktop 私有实现。`packages/cli/command-core` 通过认证 loopback HTTP 调用业务 sidecar，不得导入 server repository 或直接访问 SQLite。
- `packages/cli` 是 Agent command 语义的唯一 owner；用户 binary 作为官方 MCP client，`packages/mcp` 作为协议 adapter 生产依赖 CLI command-core。允许 `mcp → cli → contracts`，禁止 `cli → mcp` 与任何生产依赖循环。
- 尚未接入的能力不能通过占位命令、固定成功输出或模拟结果伪装成已实现。
- 工作区内部依赖统一使用 `workspace:*`。根 `package.json` 只负责工作区编排、质量门和发布工具。

当前证据：根 `package.json`、各 workspace 包的 `package.json`、`tests/repository.test.ts`。

## 边界验证与类型

- 外部环境变量、HTTP 响应、IPC 返回值等 `unknown` 数据必须在拥有该边界的位置解析。
- 跨包数据结构优先在 `packages/contracts/src/index.ts` 定义 Zod schema，再用 `z.infer` 推导类型；不要手写一份平行接口。
- TypeScript 保持严格模式，不用 `any` 绕过设计问题。自动生成的 `packages/desktop/src/routeTree.gen.ts` 除外，且不得手工编辑。

## 错误策略

- 失败必须显式暴露：抛出错误、返回非零退出码、生成结构化错误响应或让测试失败。
- 不新增静默降级、模拟成功、吞错或仅为“先跑起来”设置的隐式限制。
- 只有真正可恢复的边界才允许捕获错误；捕获后必须保留上下文并有明确日志或用户反馈。

当前证据：`packages/server/src/config/env.ts`、`packages/server/src/middleware/error-handler.ts`、`packages/cli/src/cli.ts`。

## 文档与命名

- 项目自有 Markdown、用户可见文案和规划使用简体中文；代码标识符、包名和协议字段保持英文。
- 新包使用 `@agent-collab/*` 命名空间；包名、二进制名和桌面 `productName` 继续使用 `Agent Collab` 工程标识。
- 产品定义和阶段名称以根目录 `BLUEPRINT.md` 为准；代码级重命名必须作为独立任务处理。
- 研究文档只提供证据和候选能力，不能覆盖蓝图或把规划能力写成当前事实。
- 当前仓库不得重新引入原项目名称、原项目领域表名或业务文案；`bun run check:residue` 是强制检查。

### 设计源文件与实现规约边界

- 根目录 `design.md` 是用户拥有的设计源文件，默认只读。只有用户明确要求修改 `design.md` 时才允许编辑；“参考”“对齐”“以其为准”或要求实现某个设计，都不构成修改授权。
- 平台适配、布局几何、编码约束、验证门槛和实现中发现的规则统一写入对应的 `.trellis/spec/`，不得为了迁就当前代码而反向改写 `design.md`。
- 开始编辑 `design.md` 前必须在当前用户请求中找到直接、明确的修改授权；没有授权就保持文件不变。

错误做法：为了记录 Electron 标题栏预留或当前组件结构，直接向 `design.md` 增加实现规则。

正确做法：保持 `design.md` 原文不变，把 Electron 约束写入 `.trellis/spec/desktop/`，让实现代码适配设计源文件。

### 公网仓库卫生

- 源码、文档、任务记录、提交消息和 Git 元数据必须遵守[公网仓库隐私与历史卫生](./public-repository-hygiene.md)。
- 真实个人/企业邮箱和用户目录绝对路径都是发布阻断项；不能用 `.mailmap`、删除当前文件或只改 Git 配置伪装成历史已清理。
- 根 `bun run check:residue` 同时验证当前候选文件、仓库本地 Git identity 和全部可发布分支历史。

## 质量门

提交前至少执行：

```bash
bun run check
git diff --check
```

涉及桌面打包链路时还要执行：

```bash
bun run --filter @agent-collab/desktop package
bun run --filter @agent-collab/desktop test:e2e
```

测试必须覆盖真实边界。服务端烟测使用真实监听端口，桌面 E2E 使用实际生成的 `app.asar`，不能用假响应代替。

## 跨层专题

- [OPML 订阅迁移闭环](./opml-portability.md)：Folder/Feed 编辑契约、空文件夹往返、严格 XML、导入去重、Electron 原生文件边界与测试验收边界。
- [条件抓取与诊断闭环](./conditional-fetch-diagnostics.md)：HTTP 验证器、304 三态结果、SQLite 抓取状态机、single-flight 与桌面反馈边界。
- [后台 Feed 刷新调度闭环](./background-refresh-scheduler.md)：持久化到期计算、受控并行、防热循环、sidecar 生命周期与关闭验收边界。
- [网页 Feed 自动发现闭环](./feed-discovery.md)：直接 Feed 识别、HTML alternate 候选、安全校验、用户选择与真实订阅边界。
- [阅读状态、集合与批量闭环](./reading-state.md)：独立状态迁移、收藏/稍后读/归档语义、七类范围、显式批量、递归 Folder 范围、稳定分页、服务端计数与桌面并发状态机。
- [正文与时间线位置恢复闭环](./reading-position.md)：相对正文进度、七类范围锚点、稳定窗口、请求身份绑定、滚动/观察竞态与真实重启恢复。
- [本地基础搜索闭环](./local-search.md)：六字段确定性投影、严格一致性、原子 Feed 同步、稳定分页、零网络与搜索 UI 并发状态机。
- [阅读数据备份与恢复闭环](./reading-data-portability.md)：严格 version 1 文档、稳定身份、零副作用预览、单事务权威恢复、原子文件保存与 Renderer 隔离。
- [本地业务事件与桌面静默同步闭环](./business-event-sync.md)：事务后领域事件、认证 SSE、Electron 私有连接、断流生命周期与 Renderer generation 协调。

## 场景：打包桌面应用中的 Feed 订阅闭环

### 1. Scope / Trigger

- 触发条件：变更 Feed/Entry 契约、本地服务生命周期、Feed HTTP 路由、SQLite Feed 数据或桌面 Feed action/UI。
- 这是跨 Electron、IPC、loopback HTTP、Bun sidecar 与 SQLite 的基础设施链路，任何单层改动都必须按完整数据流验证。

### 2. Signatures

- HTTP：`POST /api/feeds`、`GET /api/feeds`、`GET /api/feeds/:feedId`、`GET /api/feeds/:feedId/delete-preview`、`DELETE /api/feeds/:feedId`、`GET /api/feeds/:feedId/entries?limit=&cursor=`、`GET /api/entries?limit=&cursor=`、`POST /api/feeds/:feedId/refresh`、`GET /api/reading/entries`、`GET /api/reading/counts`、`GET /api/reading/scope-unread-count`、`POST /api/reading/entries/:entryId/commands`、`POST /api/reading/entries/batch-commands`、`POST /api/reading/scope-commands/preview`、`POST /api/reading/scope-commands`、`GET|PUT /api/reading/entries/:entryId/position`、`GET|PUT /api/reading/scope-position`、`GET /api/reading/anchor-window`、`GET /api/reading/search`。
- Desktop IPC：`feed.getLocalServiceStatus`、`feed.createFeed`、`feed.listFeeds`、`feed.getFeed`、`feed.listEntries`、`feed.listAllEntries`、`feed.refreshFeed`、`reading.listEntries`、`reading.searchEntries`、`reading.getCounts`、`reading.getScopeUnreadCount`、`reading.commandEntry`、`reading.commandBatch`、`reading.previewScopeCommand`、`reading.commandScope`、`reading.getEntryPosition`、`reading.saveEntryPosition`、`reading.getScopePosition`、`reading.saveScopePosition`、`reading.getAnchorWindow`。
- SQLite：`feeds.url` 唯一，`entries(feed_id, source_key)` 唯一，`entries.feed_id` 外键指向 `feeds.id`；`entry_reading_states.entry_id` 与 Entry 一对一并级联删除。Feed 永久删除还要显式清理无 Feed 外键的范围位置、搜索副本与 duplicate generation，并以最小 `feed_deletion_receipts` 回执绑定 request ID。
- Sidecar：`agent-collab-bun agent-collab-server.js`，以结构化 `sidecar-ready` 或 `sidecar-failure` stdout 事件报告生命周期。

### 3. Contracts

- 创建请求：`{ url: string }`，只接受无内嵌凭据的公开 `http:` / `https:` URL。
- Feed/Entry、阅读状态/范围/计数/命令、刷新结论、分页、稳定错误和生命周期状态只由 `@agent-collab/contracts` 的 Zod schema 定义；HTTP 生产者、IPC handler 和 Renderer action 都要解析对应 schema。
- 生产 sidecar 必需环境变量：`NODE_ENV=production`、`SERVER_HOST=127.0.0.1`、`SERVER_PORT=0`、`DATABASE_PATH`、`MEDIA_CACHE_PATH`、`LOCAL_API_TOKEN`。
- `DATABASE_PATH` 由 Electron `userData` 派生；端口和 token 只存在于主进程，Renderer 不可见。
- 打包资源必须同时包含可执行的 `agent-collab-bun` 与可读的 `agent-collab-server.js`。macOS 打包必须保留 Bun runtime 的有效签名，不能改用 ad-hoc compiled 二进制或用户 `PATH` 中的 Bun。

### 4. Validation & Error Matrix

| 条件 | 结果 |
| --- | --- |
| 请求或 URL 非法 | `400 INVALID_REQUEST` |
| 初始目标或重定向目标受限 | `403 FEED_URL_BLOCKED` / `FEED_REDIRECT_BLOCKED` |
| 已存在的规范化 Feed URL | `409 FEED_ALREADY_EXISTS`，包含 `existingFeedId` |
| Feed 不存在 | `404 FEED_NOT_FOUND` |
| Feed 删除确认 ID 不匹配、preview 文章数过期或 request ID 已绑定其他 Feed | `409 FEED_DELETE_CONFIRMATION_MISMATCH` / `FEED_DELETE_PREVIEW_STALE` / `FEED_DELETE_IDEMPOTENCY_CONFLICT`，事务零部分删除 |
| 阅读范围、命令或游标非法 | `400 INVALID_REQUEST` |
| 阅读命令目标 Entry 不存在 | `404 ENTRY_NOT_FOUND` |
| Entry 缺少阅读状态行 | `500 INTERNAL_SERVER_ERROR`，保留 request id，不返回空页 |
| 上游网络/HTTP 失败 | `502 FEED_FETCH_FAILED` / `FEED_HTTP_ERROR` |
| 格式不支持或已识别但解析失败 | `422 FEED_FORMAT_UNSUPPORTED` / `FEED_PARSE_FAILED` |
| sidecar 资源、迁移、监听或启动失败 | 生命周期 `failed`，保留具体 `stage`、message 与 exit code |
| ready 后 sidecar 退出 | 生命周期 `interrupted`，不能改连开发服务或返回缓存成功 |

每次重定向都要重新执行网络地址策略。错误消息不能包含 URL 查询参数、访问凭据或 Feed 正文。

### 5. Good / Base / Bad Cases

- Good：打包应用在 `PATH=/usr/bin:/bin` 下订阅真实公开 Feed，重复提交返回冲突，手动刷新返回 `updated` 或 `unchanged`，关闭重开后从同一 SQLite 恢复。
- Base：RSS 2.0、Atom 1.0、JSON Feed 1.1 fixture 进入同一 Feed/Entry 模型；缺失发布日期时保持 `null`，不使用当前时间伪造。
- Bad：私网 URL、带凭据 URL、受限重定向、超时、超大响应、DTD、损坏 Feed、迁移失败或 sidecar 中断都必须形成稳定错误并在 UI 可见。

### 6. Tests Required

- Contracts：合法 Feed/Entry/生命周期/错误通过；非法 URL、枚举、时间戳和响应被拒绝；五项 Agent capability 的顺序、annotations、Feed add 与 delete preview/commit 判别输入保持严格。
- Server：真实 HTTP fixture 覆盖重定向、超时、HTTP 状态、体积限制和地址策略；真实临时 SQLite 覆盖迁移幂等、事务回滚、唯一约束与重开查询。Feed 删除额外断言无外键搜索副本、Feed scope position、duplicate generation、receipt replay/conflict 和其他 Feed 隔离。
- CLI/MCP：构建后 CLI 经 modern/legacy MCP 调用同一 command core；覆盖 Feed add、重复订阅、delete preview、精确 ID/count 确认、半套确认拒绝、同 request 回执与新 request not-found，并断言日志不出现 URL query、Feed ID 或 payload。
- Desktop unit：action 再解析 IPC 数据；manager 覆盖缺失资源、启动超时、迁移失败和 ready 后异常退出；组件覆盖 Enter 提交、重复、无更新、上游失败、生命周期失败、无自动选中、命令失败重试及范围切换并发。
- Package E2E：先 `package`，再从真实 `.app` / `app.asar` 启动，断言 resources 权限、无 Bun/Node PATH、真实公网 Feed、重复/刷新、完整关闭重开和无 renderer error。
- 收尾：`bun run check`、`git diff --check`，并确认没有残留 Electron 或 sidecar 进程。

### 7. Wrong vs Correct

#### Wrong

```ts
// Renderer 直接知道端口并绕过 IPC/契约。
await fetch('http://127.0.0.1:8787/api/feeds');

// 缺少随包 runtime 时静默改用用户环境。
spawn('bun', ['agent-collab-server.js']);

// 裸删 Feed 会被 duplicate RESTRICT 阻断，也会遗留无外键派生副本。
connection.query('DELETE FROM feeds WHERE id = ?').run(feedId);
```

#### Correct

```ts
// Renderer action 只调用类型化 IPC，并在边界重新解析。
const result = feedListActionResultSchema.parse(await ipc.client.feed.listFeeds());

// 主进程只执行已验证的应用资源，并显式暴露缺失/退出状态。
spawn(runtimePath, [entrypointPath], { env: productionSidecarEnv });

// 永久删除只经 repository transaction：先核对 preview，再清理派生副本/引用并写幂等回执。
feedRepository.deleteFeed({ feedId, expectedEntryCount, requestId, deletedAtMs });
```

## 场景：桌面文章正文与远程图片闭环

### 1. Scope / Trigger

- 触发条件：变更文章 HTML 清洗、图片加载模式、`agent-collab-media` 协议、媒体 HTTP 路由、磁盘缓存或对应 IPC/action。
- 这是 Renderer、Electron 主进程、认证 loopback HTTP、公网抓取与本地磁盘之间的跨层安全链路，不能用浏览器直连或静默回退跳过任何一层。

### 2. Signatures

- HTTP：`GET /api/media?url=<encoded-http-url>`、`GET /api/media/cache`、`DELETE /api/media/cache`。
- Electron protocol：`agent-collab-media://image/<encodeURIComponent(normalizedSourceUrl)>`。
- Desktop IPC：`media.getCacheStatus()`、`media.clearCache()`。
- Renderer：`sanitizeEntryContent({ html, baseUrl, imageMode })`，其中 `imageMode` 为 `automatic | on-demand | blocked`。
- Cache：`createMediaCache({ directory, maxBytes?, now? })`，生产 `maxBytes=1_073_741_824`。

### 3. Contracts

- 媒体缓存响应为 `{ success: true, data: { byteCount, entryCount, maxByteCount } }`；三个数字都是非负整数，`maxByteCount` 必须为正整数。
- `MEDIA_CACHE_PATH` 在 test/production 必填；桌面端从 `app.getPath('userData')/media-cache` 派生，Renderer 不可获得该路径、loopback token 或端口。
- `agent-collab-media` 在 `app.ready` 前以 `standard + secure + supportFetchAPI` 注册，ready 后安装 handler；不得设置 `bypassCSP`。CSP 只在 `img-src` 增加 `agent-collab-media:`。
- sanitizer 只保留阅读所需标签/属性，规范化 HTTP(S) 链接与图片；automatic 才生成协议 URL，on-demand 先生成无 `src` 按钮，blocked 不生成可请求 URL。

### 4. Validation & Error Matrix

| 条件 | 结果 |
| --- | --- |
| URL 缺失、协议 URL 形状错误或超过 16384 字符 | `INVALID_REQUEST` 或协议解析错误 |
| 非 HTTP(S)、带凭据、localhost、私网或保留地址 | `403 MEDIA_URL_BLOCKED` |
| 重定向进入受限地址 | `403 MEDIA_REDIRECT_BLOCKED` |
| 上游网络失败、超时、重定向过多或非成功 HTTP | `502 MEDIA_FETCH_FAILED` / `MEDIA_HTTP_ERROR` |
| SVG、HTML、未知类型或 magic bytes 不匹配 | `415 MEDIA_TYPE_BLOCKED` |
| `Content-Length` 或流式正文超过 20 MiB | `413 MEDIA_TOO_LARGE` |
| 缓存元数据、写入、淘汰或清空失败 | `500 MEDIA_CACHE_FAILED`，保留 request id |

错误消息不得包含 URL 查询参数、凭据或媒体正文。

### 5. Good / Base / Bad Cases

- Good：文章图片经应用协议命中 sidecar 缓存；重复查看命中磁盘，不访问上游；缓存达到 1 GiB 前按最近访问时间淘汰旧项。
- Base：无图片文章正常阅读；automatic、on-demand、blocked 都能切换并以版本化键保存；清空缓存返回真实 0 byte / 0 entry 状态。
- Bad：恶意 HTML、`javascript:`、SVG、类型伪装、私网重定向、超大响应、损坏元数据和删除失败必须在边界拒绝并显式可见。

### 6. Tests Required

- Sanitizer unit：恶意标签/属性/URL 被移除；合法正文结构、相对链接和 figure 保留；三种图片模式只有 automatic 含协议 `src`。
- Server unit/integration：逐跳地址策略、请求头、类型与 magic bytes、15s/5 redirects/20 MiB 边界；临时目录覆盖 hit/miss、并发合并、原子写入、重启恢复和 LRU 顺序。
- Desktop unit：协议编解码、handler 只通过认证 manager 转发、media action 再解析 schema、缓存清空错误与正文外链错误可见。
- Package E2E：真实 `app.asar` 断言 36px 标题栏、260/400/余宽三栏、84px 原生按钮安全区；真实 Feed 验证条目与正文，受控 fixture 验证媒体协议和缓存。

### 7. Wrong vs Correct

#### Wrong

```tsx
// Renderer 直连源站，泄露 IP/Cookie/Referer，并绕过本地缓存与地址策略。
<img src={remoteUrl} />
```

#### Correct

```tsx
const { html } = sanitizeEntryContent({ html: entry.contentHtml, baseUrl: entry.url, imageMode });
// automatic 图片被改写为 agent-collab-media://，主进程再通过认证 sidecar 获取。
```
