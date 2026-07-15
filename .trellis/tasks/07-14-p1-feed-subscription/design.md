# P1 Feed 订阅闭环技术设计

## 1. 范围与结果

本任务只建立一个真实纵向闭环：Feed URL 进入服务端后完成安全获取、格式识别、标准化、去重、SQLite 持久化和 HTTP 查询。桌面端只维护 UI 设计交接，不在服务端能力可用前接入假数据。

```text
HTTP request
  → contract parse
  → URL policy
  → upstream fetch
  → RSS / Atom / JSON Feed parser
  → normalized Feed + Entry
  → transaction
  → HTTP response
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

### `@agent-collab/desktop`

- 本任务不接入运行时数据。
- UI 设计只使用本文件和 contracts 中明确的字段。
- 真正实现前另行确认桌面到本地服务的通道，不预建占位按钮或假成功路径。

## 3. HTTP 契约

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

## 4. 标准模型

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

## 5. SQLite 设计

- 沿用 `packages/server/src/db/client.ts` 的 `bun:sqlite` 连接和 `schema_migrations`。
- 新迁移只向前增加 `feeds`、`entries` 和抓取诊断所需字段，不改写既有 migration ID。
- `feeds.url` 唯一；`entries(feed_id, source_key)` 唯一。
- 所有跨层时间为 Unix 毫秒并以 `AtMs` / `_at_ms` 显式命名。
- Feed 和首次 Entries 在同一事务中写入；任何一步失败都回滚并向调用方暴露错误。
- 测试使用真实临时 SQLite 文件并覆盖重开、外键、唯一约束和事务回滚。

## 6. 网络与解析边界

- 只接受 `http:` / `https:`。
- 每次重定向都重新执行目标地址策略，不能只校验首个 URL。
- 默认禁止 loopback、RFC1918、链路本地和云元数据地址；测试通过显式配置开放本地 fixture。
- 设置明确超时、重定向次数、响应体上限和允许的内容格式。
- XML 禁止外部实体和 DTD 网络访问。
- RSS/Atom 以 XML 根元素识别；JSON Feed 以 JSON 结构和 `version` 识别；`Content-Type` 只作提示。
- 远程 HTML 只作为不可信字符串保存，本任务不负责渲染或全文清洗。

## 7. 错误矩阵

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

## 8. UI 状态矩阵

| 状态 | 必须呈现 | 允许动作 |
| --- | --- | --- |
| 空订阅 | 产品用途、URL 输入、格式提示 | 添加订阅 |
| 校验失败 | 对应字段错误 | 修正 URL |
| 抓取中 | 当前 URL 和真实进行中状态 | 后端支持时才允许取消 |
| 首次成功 | 来源名称、格式、新增文章数、抓取时间 | 查看来源状态 |
| 已存在 | 明确指出已有来源 | 定位既有来源 |
| 来源列表 | 名称、域名、格式、最近成功时间、文章数、健康状态 | 选择、手动刷新 |
| 无更新 | 最近检查时间和 `unchanged` | 返回列表 |
| 抓取失败 | 错误类别、摘要、失败时间 | 手动重试 |
| 解析失败 | 不支持与内容损坏的区别 | 修正 URL 或重试 |

第一部分默认不展示文章列表，避免提前进入 P2 阅读工作台。若用户确认加入，只允许只读的最近条目证明抓取结果，不加入未读、收藏或正文阅读。

## 9. 视觉与交互合同

- 根 [`design.md`](../../../design.md) 是视觉 source of truth；P1 以 Geist 产品壳字体为主，不把 P2 正文 serif 样式扩散到诊断面板。
- 主要区域是来源列表和来源详情；如果采用三栏，中间栏只能是明确标注的只读抓取证据，右栏仍是来源健康诊断。
- 珊瑚色只用于主要动作、焦点和少量强调；错误、警告和健康状态使用独立语义色并同时提供文字。
- 保留 Electron 自定义标题栏和窗口控制逻辑，不引入第三方品牌标识、营销导航、玻璃拟态或装饰动画。
- URL 表单支持 Enter；临时层支持 Escape 并归还焦点；来源列表支持键盘选择。
- 加载状态不展示虚构百分比；后端没有取消能力时不出现取消按钮。
- UI 实现时 token 进入单一样式入口，组件内不散落重复颜色值。

## 10. TDD planning gate

### 观察行为切片

1. 合法 Feed 首次订阅 → `201`，Feed 与首批 entries 写入 SQLite。
2. 同一规范化 URL 重复订阅 → `409`，不重复写入。
3. 非 HTTP(S) 或受限目标 → `400/403`，不发起网络。
4. 上游非成功、HTML 或损坏内容 → 对应 `502/422`，不创建 Feed。
5. 手动刷新有新条目 → `updated`；全部重复 → `unchanged`。
6. Feed 列表、详情和文章分页在数据库重开后可查询且排序稳定。
7. RSS 2.0、Atom 1.0、JSON Feed 1.1 进入同一标准模型。

### 公共接口

- HTTP：`POST /api/feeds`、`POST /api/feeds/:id/refresh`、`GET /api/feeds`、`GET /api/feeds/:id`、`GET /api/feeds/:id/entries`。
- Contract：`FeedCreateRequest`、`Feed`、`Entry`、`RefreshResult`、列表/详情/分页响应和 `ErrorEnvelope`。
- Service：订阅、刷新、列表、详情和条目分页。
- Repository：Feed 唯一写入、Entry 缺失写入、稳定查询。
- Identity：`normalizeFeedUrl` 与 `deriveSourceKey`。

### 真实边界

- HTTP 使用真实本地 fixture server，不 mock `fetch`。
- SQLite 使用真实临时文件，不 mock `bun:sqlite`。
- 时间与 ID 通过显式依赖注入获得稳定 fixture，不全局篡改运行时。
- 网络策略通过显式测试配置开放 loopback，不根据环境变量静默放宽。

## 11. 兼容与回滚

- 新迁移只向前新增，旧数据库可幂等升级。
- 路由索引只列出真实已注册端点。
- parser 与持久化通过标准模型隔离，替换解析库不改变 HTTP 契约。
- 失败时允许回滚代码和新增迁移；应用不得静默删除已写入用户数据。
