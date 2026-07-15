# P1 Feed 订阅闭环技术设计

## 1. 范围与结果

本任务建立一个可从打包 Electron 应用直接使用的真实纵向闭环。桌面主进程自动管理随包本地服务，Renderer 通过现有 oRPC IPC 发起用户动作，本地服务完成安全获取、格式识别、标准化、去重、SQLite 持久化和查询，桌面界面只展示真实返回结果。

```text
Electron Renderer
  → typed action / oRPC IPC
  → Electron main local-service client
  → loopback HTTP + per-launch credential
  → contract parse
  → URL policy
  → upstream fetch
  → RSS / Atom / JSON Feed parser
  → normalized Feed + Entry
  → transaction
  → HTTP response + contract parse
  → Renderer state
```

## 2. 包职责

### `@agent-collab/contracts`

- 拥有 Feed、Entry、订阅请求、刷新结果、分页响应和稳定错误 envelope。
- 只暴露跨包字段，不泄露 SQLite 行名或内部抓取器类型。
- Zod schema 是运行时边界和 TypeScript 类型的唯一来源。

### `@agent-collab/server`

- 使用当前 `bun:sqlite` 连接、迁移机制和 Hono 应用工厂。
- 新增 URL policy、fetcher、parser、normalizer、repository、service 和路由组。
- SQL 只进入 `src/db/` 或 repository 边界；路由不直接准备 SQL。
- 失败继续进入现有 error handler，并保留 request ID。
- 保持独立 Bun 进程边界：服务入口 bundle 为单个 JS 文件，当前平台官方签名 Bun runtime 与入口一起随 Electron 应用打包；不把 `Bun.serve` 或 `bun:sqlite` 导入 Electron 主进程。

### `@agent-collab/desktop`

- 主进程拥有 sidecar 路径解析、进程启动、就绪握手、访问凭据、退出监控和关闭。
- 主进程通过本地服务 client 调用 loopback HTTP；Renderer 只通过 oRPC IPC action 使用 Feed 能力，不知道端口、凭据或数据库路径。
- UI 使用本文件和 contracts 中明确的字段接入真实数据，不预建占位按钮或假成功路径。

## 3. 本地应用生命周期

### 构建与打包

- 构建脚本以当前 Bun `1.2.19` 把服务入口 bundle 为不依赖 `node_modules` 的 `agent-collab-server.js`，再原样复制正在执行构建的官方签名 Bun runtime 为 `agent-collab-bun`；保持 `Bun.serve` 与 `bun:sqlite` 的现有运行时语义。
- 采用 runtime + entrypoint 是真实 macOS arm64 网络门的结论：`bun build --compile` 输出会成为 ad-hoc 签名 Mach-O，本机网络策略对其 HTTPS 外连返回 `ConnectionRefused`；复制后的官方签名 runtime 在相同 `PATH=/usr/bin:/bin` 条件下可真实抓取 HTTPS Feed。不得以关闭 TLS 校验、外部 Bun 或假源规避该门。
- Electron Forge 在 package/make 前构建当前目标平台 sidecar 资源，并通过应用 resources 同时收入 runtime 与入口；打包不得从开发机绝对路径或用户 `PATH` 寻找服务。
- 开发模式使用显式开发产物路径，打包模式使用 `process.resourcesPath`；两者执行同一服务入口和同一就绪协议。

### 启动与关闭

1. Electron `app.whenReady()` 后解析 `app.getPath('userData')` 下的数据库与日志路径，并把 local-service manager 初始化为 `starting`。
2. 主进程先完成 IPC 注册并创建不可执行 Feed 操作的应用窗口；Renderer 通过 lifecycle action 显示真实初始化状态，不短暂显示空订阅或模拟内容。
3. 主进程验证随包 runtime 可执行、入口可读，生成本次启动的本地访问凭据，以 `127.0.0.1:0` 和明确环境执行 `agent-collab-bun agent-collab-server.js`。
4. sidecar 完成数据库迁移和监听后，通过结构化 stdout readiness 事件报告实际端口；现有 JSON logger 可承载该事件，但字段必须形成稳定 schema。
5. 主进程验证 `/api/health` 后把状态切换为 `ready`，Renderer 才开放订阅、刷新和查询动作。
6. 启动或迁移失败时状态切换为 `failed` 并保留失败阶段、退出码和 stderr 摘要；窗口继续承载可诊断错误，不静默退出或连接其他端点。
7. sidecar 运行中异常退出时状态切换为 `interrupted` 并通知 Renderer；不自动连接其他端点或伪造离线成功。
8. 应用退出时主进程请求 sidecar 正常关闭；超时或失败必须记录并显式结束进程，避免留下孤儿服务。

### 本地安全边界

- sidecar 只监听 loopback，不接受外部网卡地址。
- 本地 HTTP 需要每次启动生成的访问凭据；只有 Electron 主进程 client 持有并附带凭据。
- Renderer 不直接调用 loopback HTTP，避免端点、凭据和服务内部错误绕过 preload/oRPC 边界。
- 用户数据保存在 Electron `userData` 下；日志不记录访问凭据、Feed 正文或完整敏感查询参数。

## 4. HTTP 契约

### 创建订阅

`POST /api/feeds`

```json
{ "url": "https://example.com/feed.xml" }
```

成功返回 `201`，包含标准化 Feed、首次抓取结论和新增文章数量。重复 URL 返回 `409 FEED_ALREADY_EXISTS`，并带 `existingFeedId` 供客户端定位既有来源。

### 手动刷新

`POST /api/feeds/:feedId/refresh`

返回 `updated` 或 `unchanged`，并包含 `checkedAtMs`、`insertedEntryCount` 和来源最新健康状态。失败不能改写成 `unchanged`。

### 查询

- `GET /api/feeds`
- `GET /api/feeds/:feedId`
- `GET /api/feeds/:feedId/entries?limit=&cursor=`

列表和分页必须有稳定排序；数据库重开后返回结果保持一致。

## 5. 标准模型

### Feed

- `id`
- `url`
- `siteUrl?`
- `title`
- `description?`
- `format`: `rss | atom | json-feed`
- `lastCheckedAtMs`
- `lastSuccessfulAtMs?`
- `lastError?`
- `entryCount`

### Entry

- `id`
- `feedId`
- `sourceKey`
- `url?`
- `title`
- `author?`
- `summary?`
- `contentHtml?`
- `contentText?`
- `publishedAtMs?`
- `updatedAtMs?`
- `createdAtMs`

### Entry 身份

`sourceKey` 按以下顺序派生：

1. 源内稳定 ID：RSS `guid`、Atom `id`、JSON Feed `id`。
2. 规范化文章 URL。
3. `title + published time + normalized content` 的稳定 hash。

日期缺失时不使用当前时间伪造发布时间；缺少可用身份的条目显式报告解析问题。

## 6. SQLite 设计

- 沿用 `packages/server/src/db/client.ts` 的 `bun:sqlite` 连接和 `schema_migrations`。
- 新迁移只向前增加 `feeds`、`entries` 和抓取诊断所需字段，不改写既有 migration ID。
- `feeds.url` 唯一；`entries(feed_id, source_key)` 唯一。
- 所有跨层时间为 Unix 毫秒并以 `AtMs` / `_at_ms` 显式命名。
- Feed 和首次 Entries 在同一事务中写入；任何一步失败都回滚并向调用方暴露错误。
- 测试使用真实临时 SQLite 文件并覆盖重开、外键、唯一约束和事务回滚。
- 生产数据库路径由 Electron 主进程从 `userData` 派生后传入 sidecar；服务端开发默认路径不得进入打包应用。

## 7. 网络与解析边界

- 只接受 `http:` / `https:`。
- 每次重定向都重新执行目标地址策略，不能只校验首个 URL。
- 默认禁止 loopback、RFC1918、链路本地和云元数据地址；测试通过显式配置开放本地 fixture。
- 设置明确超时、重定向次数、响应体上限和允许的内容格式。
- 格式解析固定使用稳定版 `feedsmith@2.9.6`，不使用 3.x beta；RSS/Atom/JSON Feed 的原始结构先由库解析，再由本项目 normalizer 映射为标准模型。
- XML 在进入解析器前拒绝 `DOCTYPE/DTD`；解析器不拥有网络能力，不能解析或获取外部实体。
- RSS/Atom 以 XML 根元素识别；JSON Feed 以 JSON 结构和 `version` 识别；`Content-Type` 只作提示。`feedsmith` 的宽容解析不能替代业务最小字段、日期和条目身份校验。
- 远程 HTML 只作为不可信字符串保存，本任务不负责渲染或全文清洗。

## 8. 错误矩阵

| 条件 | HTTP | 稳定代码 |
| --- | ---: | --- |
| 请求体或 URL 非法 | 400 | `INVALID_REQUEST` |
| 协议或目标地址受限 | 403 | `FEED_URL_BLOCKED` |
| 重定向目标受限 | 403 | `FEED_REDIRECT_BLOCKED` |
| Feed 已订阅 | 409 | `FEED_ALREADY_EXISTS` |
| Feed 不存在 | 404 | `FEED_NOT_FOUND` |
| 上游网络或超时失败 | 502 | `FEED_FETCH_FAILED` |
| 上游 HTTP 非成功 | 502 | `FEED_HTTP_ERROR` |
| 格式不支持 | 422 | `FEED_FORMAT_UNSUPPORTED` |
| 格式已识别但解析失败 | 422 | `FEED_PARSE_FAILED` |

日志可以记录 feed ID、阶段、状态码、耗时和稳定错误代码，不记录文章全文、凭据或完整敏感查询参数。

## 9. UI 状态矩阵

| 状态 | 必须呈现 | 允许动作 |
| --- | --- | --- |
| 本地服务启动中 | 明确初始化状态 | 等待，不展示虚构进度 |
| 本地服务启动失败 | 失败阶段、可理解摘要、日志位置 | 退出或显式重试启动 |
| 本地服务运行中断 | 连接已中断、已有数据未丢失说明 | 显式重启服务或退出 |
| 空订阅 | 产品用途、URL 输入、格式提示 | 添加订阅 |
| 校验失败 | 对应字段错误 | 修正 URL |
| 抓取中 | 当前 URL 和真实进行中状态 | 后端支持时才允许取消 |
| 首次成功 | 来源名称、格式、新增文章数、抓取时间 | 查看来源状态 |
| 已存在 | 明确指出已有来源 | 定位既有来源 |
| 来源列表 | 名称、域名、格式、最近成功时间、文章数、健康状态 | 选择、手动刷新 |
| 无更新 | 最近检查时间和 `unchanged` | 返回列表 |
| 抓取失败 | 错误类别、摘要、失败时间 | 手动重试 |
| 解析失败 | 不支持与内容损坏的区别 | 修正 URL 或重试 |

第一部分不展示文章列表，止于订阅管理与抓取诊断；文章列表、未读、收藏和正文阅读均属于 P2 阅读工作台。抓取是否成功通过来源状态、文章数量、新增数量和抓取诊断证明，不用提前展示文章内容。

## 10. 视觉与交互合同

- 根 [`design.md`](../../../design.md) 是 P1 需求、信息架构与设计取舍的准绳；P1 以 Geist 产品壳字体为主，不把 P2 正文 serif 样式扩散到诊断面板。
- [`demos/reader-home.html`](../../../demos/reader-home.html) 是 UI 实现时必须实际使用的视觉与交互参考，但只作参考，不冻结组件树、路由、契约字段或运行时依赖。
- P1 的布局从“添加订阅、来源选择、抓取诊断”三项真实任务和根 `design.md` 的 P1 订阅管理规则重新推导，不从文章列表或正文阅读界面反推。
- 主要区域是来源列表和来源详情；如果采用三栏，中间栏只能是明确标注的只读抓取证据，右栏仍是来源健康诊断。
- 珊瑚色只用于主要动作、焦点和少量强调；错误、警告和健康状态使用独立语义色并同时提供文字。
- 保留 Electron 自定义标题栏和窗口控制逻辑，不引入第三方品牌标识、营销导航、玻璃拟态或装饰动画。
- URL 表单支持 Enter；临时层支持 Escape 并归还焦点；来源列表支持键盘选择。
- 加载状态不展示虚构百分比；后端没有取消能力时不出现取消按钮。
- UI 实现时 token 进入单一样式入口，组件内不散落重复颜色值。

### 参考优先级

```text
产品范围与阶段：BLUEPRINT.md
  → 运行时与包边界：ARCHITECTURE.md
  → 设计准绳：根 design.md
  → 界面参考：demos/reader-home.html（只参考，不照搬实现）
  → P1 行为、字段和状态：本任务 prd.md / design.md / contracts
```

`reader-home.html` 不能反向增加 P2/P4 能力；发生冲突时以本任务 PRD 与根 `design.md` 为准。

## 11. TDD planning gate

### 观察行为切片

1. 打包应用启动 → 随包 sidecar 自动启动、迁移 `userData` 数据库并通过 IPC 报告 ready。
2. 合法 Feed 首次订阅 → UI 显示真实成功，Feed 与首批 entries 写入 SQLite。
3. 同一规范化 URL 重复订阅 → UI 显示已存在，不重复写入。
4. 非 HTTP(S) 或受限目标 → 稳定错误，不发起网络。
5. 上游非成功、HTML 或损坏内容 → 对应抓取/解析错误，不创建 Feed。
6. 手动刷新有新条目 → `updated`；全部重复 → `unchanged`。
7. 关闭并重启打包应用 → Feed 列表、详情和抓取状态从同一用户数据库恢复。
8. sidecar 缺失、启动失败、迁移失败或运行中崩溃 → 应用显示对应生命周期错误，不连接外部服务。
9. RSS 2.0、Atom 1.0、JSON Feed 1.1 进入同一标准模型。

### 公共接口

- Desktop IPC actions：本地服务状态、创建订阅、刷新、Feed 列表/详情与条目分页；Renderer 不拥有 HTTP 地址。
- Local service lifecycle：sidecar runtime/entrypoint paths、结构化 readiness 事件、退出状态和显式 shutdown。
- HTTP：`POST /api/feeds`、`POST /api/feeds/:id/refresh`、`GET /api/feeds`、`GET /api/feeds/:id`、`GET /api/feeds/:id/entries`。
- Contract：`FeedCreateRequest`、`Feed`、`Entry`、`RefreshResult`、列表/详情/分页响应和 `ErrorEnvelope`。
- Service：订阅、刷新、列表、详情和条目分页。
- Repository：Feed 唯一写入、Entry 缺失写入、稳定查询。
- Identity：`normalizeFeedUrl` 与 `deriveSourceKey`。

### 真实边界

- Electron 生命周期使用真实子进程；打包 E2E 从实际 `app.asar` 和 resources 中的 Bun runtime/sidecar 入口启动，不 mock `spawn` 或伪造 ready。
- HTTP 使用真实本地 fixture server，不 mock `fetch`。
- SQLite 使用真实临时文件，不 mock `bun:sqlite`。
- 时间与 ID 通过显式依赖注入获得稳定 fixture，不全局篡改运行时。
- 网络策略通过显式测试配置开放 loopback，不根据环境变量静默放宽。

## 12. 兼容与回滚

- 新迁移只向前新增，旧数据库可幂等升级。
- 路由索引只列出真实已注册端点。
- parser 与持久化通过标准模型隔离，替换解析库不改变 HTTP 契约。
- 失败时允许回滚代码和新增迁移；应用不得静默删除已写入用户数据。
- sidecar bundle、官方 runtime 复制、资源装配和主进程生命周期作为一个可回滚切片；回滚后应用必须明确回到 P0 状态，不能留下指向不存在 sidecar 的按钮或 IPC action。
