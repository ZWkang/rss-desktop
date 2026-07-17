# P1 条件请求与抓取诊断技术设计

## 1. 目标与边界

本任务把现有的手动全量刷新升级为具备 HTTP 条件请求语义、持久化诊断和单 Feed 并发合并的可靠抓取链路。它直接服务 `BLUEPRINT.md` 的 P1 可靠订阅能力，并为后续后台刷新调度提供稳定的刷新结果与并发边界。

实现继续落在现有四包中的三个包：

- `@agent-collab/contracts`：公开 Feed 诊断字段和刷新结果枚举。
- `@agent-collab/server`：条件请求、SQLite 元数据、状态转换和 single-flight。
- `@agent-collab/desktop`：解析公开契约并展示三种成功结果与来源诊断。

不新增包、HTTP 端点或 IPC channel。后台调度、网页发现、WebSub、文章修订追踪和根文档的 P1 总体收口均不属于本子任务。

## 2. 当前链路与改造后链路

当前刷新链路：

```text
Renderer 刷新按钮
  -> feed.refreshFeed IPC
  -> POST /api/feeds/:id/refresh
  -> FeedService.refreshFeed
  -> fetchFeedDocument 普通 GET
  -> parseFeedDocument
  -> FeedRepository.recordSuccessfulFetch / recordFetchFailure
  -> updated | unchanged
```

改造后链路：

```text
Renderer 刷新按钮或后续调度器
  -> 现有 IPC / HTTP 路径
  -> FeedService 按 feedId single-flight
  -> FeedRepository 读取公开 Feed + 私有验证器
  -> fetchFeedDocument 发送可用的条件请求头
     -> 2xx document: 返回正文、HTTP 状态和最新验证器
     -> 304 not-modified: 不读取正文
     -> failure: 保留稳定错误和可用 HTTP 状态
  -> FeedService 选择成功、304 或失败状态转换
  -> FeedRepository 原子持久化
  -> updated | unchanged | not-modified
  -> Desktop 展示真实结果与公开诊断
```

## 3. 公共契约

### 3.1 Feed 公开诊断

`feedSchema` 增加：

- `lastHttpStatus: number | null`：最近一次抓取得到的真实 HTTP 状态；必须为 `100..599` 的整数。DNS、连接、URL 策略等没有 HTTP 响应的失败写 null。
- `consecutiveFailureCount: number`：从最近一次成功之后累计的连续失败次数，非负整数。

ETag 和 Last-Modified 不进入 `feedSchema`，也不进入 HTTP、IPC、日志或 Renderer。

### 3.2 刷新结果

`feedFetchStatusSchema` 从 `updated | unchanged` 扩展为：

- `updated`：完整 2xx 响应解析成功且至少插入一条新 Entry。
- `unchanged`：完整 2xx 响应解析成功但未插入新 Entry。
- `not-modified`：带条件请求的真实 HTTP 304。

现有响应形状、路由和 IPC channel 保持不变。

## 4. Fetcher 设计

### 4.1 输入

`FetchFeedDocumentOptions` 增加可选私有验证器：

```ts
type FeedValidators = {
  etag: string | null;
  lastModified: string | null;
};
```

只有非空验证器才生成 `If-None-Match` 或 `If-Modified-Since`。Accept 和 User-Agent 继续使用现有值。

### 4.2 输出

`fetchFeedDocument()` 返回判别联合：

```ts
type FeedFetchResult =
  | {
      kind: 'document';
      finalUrl: string;
      body: string;
      contentType: string | null;
      httpStatus: number;
      validators: FeedValidators;
    }
  | {
      kind: 'not-modified';
      finalUrl: string;
      httpStatus: 304;
      validators: FeedValidators;
    };
```

`document` 只接受成功 2xx；`not-modified` 只在本跳确实发送了至少一个条件请求头时接受。无条件请求得到 304 时抛 `FEED_HTTP_ERROR`，避免创建订阅或缺少本地表示时伪装成功。

### 4.3 重定向和隐私

旧资源的验证器只发送到刷新开始时的直接 URL。发生重定向后，继续执行现有逐跳协议、公网地址、凭据和次数检查，但不把旧 ETag 或 Last-Modified 转发给目标地址。目标返回完整 2xx 时以其响应头建立新验证器，并继续把最终 URL 作为规范化 Feed URL。

响应头读取规则：

- 完整 2xx：ETag 和 Last-Modified 都使用本次响应值，缺失即为 null，替换旧值。
- 304：响应中存在的验证器替换旧值，缺失的字段保留旧值。
- 失败：验证器保持不变。

错误消息继续只使用 `safeUrlLabel()`，不包含查询参数、凭据、响应正文或验证器。

## 5. SQLite 与 Repository

### 5.1 迁移

新增稳定迁移 `004_feed_fetch_diagnostics`，向 `feeds` 增加：

- `etag TEXT`
- `last_modified TEXT`
- `last_http_status INTEGER`，nullable，约束在 `100..599`
- `consecutive_failure_count INTEGER NOT NULL DEFAULT 0`，约束非负

旧数据库升级后验证器和 HTTP 状态为 null，连续失败为 0。迁移仍由现有 `schema_migrations` 事务逐条应用，并覆盖重复初始化与关闭重开。

### 5.2 私有读取模型

Repository 定义只在 Server 内使用的 `FeedFetchState`：

```ts
type FeedFetchState = {
  feed: Feed;
  validators: FeedValidators;
};
```

刷新通过 `getFeedFetchState(feedId)` 一次读取公开 Feed 和私有验证器。普通 `getFeed()`、`listFeeds()` 仍只返回 `Feed`，从结构上防止验证器越过包边界。

### 5.3 状态转换

| 事件 | 内容/条目 | 验证器 | 时间 | HTTP 状态 | 连续失败 | lastError |
| --- | --- | --- | --- | --- | --- | --- |
| 创建 2xx 成功 | 写入 | 用响应值完整替换 | checked/success 更新 | 实际 2xx | 0 | 清空 |
| 刷新 2xx 成功 | 更新 Feed，插入新 Entry | 用响应值完整替换 | checked/success 更新 | 实际 2xx | 0 | 清空 |
| 条件请求 304 | 不修改内容和 Entry | 响应值覆盖，缺失保留 | checked/success 更新 | 304 | 0 | 清空 |
| 有 HTTP 的失败 | 不修改内容和 Entry | 保留 | 只更新 checked | 实际状态 | +1 | 写入稳定错误 |
| 无 HTTP 的失败 | 不修改内容和 Entry | 保留 | 只更新 checked | null | +1 | 写入稳定错误 |
| 2xx 后解析失败 | 不修改内容和 Entry | 保留旧值 | 只更新 checked | 实际 2xx | +1 | 写入解析错误 |

所有更新在 Repository 的事务或单条原子 UPDATE 中完成。失败不覆盖 `last_successful_at_ms`。

## 6. FeedService 与 single-flight

`createFeedService()` 内部维护：

```ts
Map<string, Promise<RefreshFeedResponse['data']>>
```

`refreshFeed(feedId)` 首先复用同一 feedId 的进行中 Promise；没有进行中请求时创建真实刷新 Promise，并在 settle 后仅删除仍指向该 Promise 的条目。不同 feedId 使用不同 Promise，可以并行。

刷新执行顺序：

1. 读取 `FeedFetchState`，不存在时抛 `FEED_NOT_FOUND`。
2. 带私有验证器调用 fetcher。
3. `not-modified` 直接记录 304 成功，不调用 parser 或 Entry 写入。
4. `document` 记录收到的 HTTP 状态后再解析；解析失败因此仍能持久化 2xx 状态。
5. 完整成功通过现有标准化与去重路径写入。
6. 捕获稳定抓取/解析错误，记录 HTTP 状态和连续失败，再把原错误抛给现有 HTTP/IPC 边界。

创建订阅仍走相同 fetcher，但不发送验证器；只有完整 2xx 才能创建 Feed，并在首次事务中写入响应验证器和 HTTP 状态。

## 7. Desktop 展示

Renderer 继续通过 action 层的共享 schema 解析结果。刷新 toast 使用：

- `updated`：成功 toast，标题“新增 N 篇条目”。
- `not-modified`：信息 toast，标题“服务器确认没有更新”。
- `unchanged`：信息 toast，标题“完成检查但没有新条目”。
- 失败：保持当前可见错误和 request id，不转成信息 toast。

来源详情增加“最近 HTTP”和“连续失败”事实项。`lastHttpStatus === null` 显示明确的“无响应”，而不是 0 或空字符串。ETag 和 Last-Modified 没有公开字段，组件无法读取。

## 8. 兼容、回滚与文档边界

- API 路径、IPC channel、Feed/Entry 标识和现有数据库数据保持兼容。
- 回滚代码时，SQLite 的新增 nullable/default 列可以保留；旧代码的显式列清单不会读取它们，不需要破坏性降级迁移。
- 本子任务完成后新增共享可执行规范并更新规范索引。
- `BLUEPRINT.md`、`ARCHITECTURE.md`、`README.md` 的 P1 总体叙事由父任务在四个子任务集成收口时统一更新，避免单个切片把整个 P1 写成已完成。

## 9. 验证策略

### TDD 行为切片

1. Contracts 先失败：新增公开字段和 `not-modified` 合法/非法样例。
2. Fetcher 先失败：真实本地 HTTP server 验证请求头、200 验证器、304 无正文、无条件 304 错误和重定向不转发验证器。
3. Repository 先失败：真实 SQLite 文件验证迁移、重开、成功/304/失败状态转换和私有验证器不进入公共 Feed。
4. Service 先失败：真实 fetcher + SQLite 验证三种成功、解析失败 HTTP 状态、验证器跨重启和 single-flight。
5. Desktop 先失败：组件/action 测试覆盖三种 toast、公开诊断和真实失败。

### 最终门禁

```bash
bun run --filter @agent-collab/contracts test
bun run --filter @agent-collab/contracts typecheck
bun run --filter @agent-collab/server test
bun run --filter @agent-collab/server typecheck
bun run --filter @agent-collab/desktop test
bun run --filter @agent-collab/desktop typecheck
bun run --filter @agent-collab/desktop package
bun run --filter @agent-collab/desktop test:e2e
bun run check
git diff --check
```
