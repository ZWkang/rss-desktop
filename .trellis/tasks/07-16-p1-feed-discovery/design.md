# P1 网页 Feed 自动发现设计

## 真实链路

```text
Add Feed Dialog URL
  -> Desktop discoverFeed action
  -> typed IPC feed.discoverFeed
  -> POST /api/feed-discovery
  -> FeedDiscoveryService.discover({ url })
  -> existing bounded Feed fetcher + public address policy + redirect validation
  -> try existing Feed parser
     -> supported Feed: one self candidate
     -> HTML: parse explicit <link rel="alternate"> candidates
  -> normalize + dedupe + safety-check candidates
  -> typed candidate response
     -> one candidate: call existing createFeed immediately
     -> multiple candidates: user chooses one, then call existing createFeed
  -> existing create / parse / duplicate / SQLite transaction
```

发现成功只证明候选声明有效且在发现时通过网络地址策略，不代表已经订阅。创建阶段必须重新执行完整 Feed 安全抓取和持久化链路。

## 公共契约

在 `@agent-collab/contracts` 增加：

```ts
type FeedDiscoveryCandidate = {
  url: string;
  title: string | null;
  format: 'rss' | 'atom' | 'json-feed';
};

type FeedDiscoveryRequest = { url: string };

type FeedDiscoveryResponse = {
  success: true;
  data: { candidates: FeedDiscoveryCandidate[] };
};
```

成功响应至少一个候选。新增稳定 discovery 错误码：

- `FEED_DISCOVERY_NO_CANDIDATES`：HTML 没有受支持声明。
- `FEED_DISCOVERY_UNSUPPORTED_DOCUMENT`：既不是支持 Feed，也不是可发现 HTML。
- `FEED_DISCOVERY_INVALID_CANDIDATE`：受支持声明的 href 无法规范化或通过地址策略。

输入抓取继续复用 `FEED_URL_BLOCKED`、`FEED_REDIRECT_BLOCKED`、`FEED_FETCH_FAILED`、`FEED_HTTP_ERROR`。

## 文档识别

新增 `packages/server/src/feed/discovery-document.ts` 纯解析模块：

1. 先使用现有 `parseFeedDocument(body, finalUrl)` 识别 RSS、Atom、JSON Feed。
2. 识别成功时返回最终 URL 自身，标题和格式来自真实 Feed 文档。
3. 只有 Feed 解析失败后才尝试 HTML。HTML 由 Server 直接依赖的容错解析器解析，不用正则模拟 DOM，也不执行 JavaScript。
4. 只遍历 `<link>`，`rel` 按 ASCII 空白拆分且大小写不敏感，必须包含 `alternate`。
5. `type` 去参数、trim、转小写，只接受：
   - `application/rss+xml` → `rss`
   - `application/atom+xml` → `atom`
   - `application/feed+json` → `json-feed`
6. `href` 必填；相对地址以抓取后的最终网页 URL 解析。
7. `title` trim 后空字符串变为 null。
8. URL 规范化后按首次出现顺序去重，同 URL 后续声明不能覆盖第一项。

HTML 没有任何受支持声明时返回 `FEED_DISCOVERY_NO_CANDIDATES`。非 HTML/Feed 文档返回 `FEED_DISCOVERY_UNSUPPORTED_DOCUMENT`。声明为受支持类型但 href 非法时整个发现请求显式失败，不能静默丢弃。

## 安全抓取与候选校验

- 页面抓取直接调用现有 `fetchFeedDocument()`，共享 15s timeout、5 redirects、2MiB、无凭据 HTTP(S)、DNS 与逐跳公网地址策略。
- discovery 不发送 Feed HTTP validators，不建立缓存或写数据库。
- HTML 候选完成 URL 解析和规范化后，再调用与 Feed fetcher 同一地址策略校验目标 host；不请求候选正文。
- 候选校验的 DNS/地址失败使用稳定、安全消息，不泄露查询参数、凭据或 HTML 正文。
- 用户确认创建时 `FeedService.createFeed()` 再次抓取所选 URL。发现与创建之间地址变化时，以创建阶段安全检查为准。

## Server / HTTP

新增 `FeedDiscoveryService` 和 `POST /api/feed-discovery`：

- body 必须通过共享 request schema。
- 成功响应通过共享 response shape。
- discovery 稳定错误映射：blocked 403、fetch/http 502、no candidates/unsupported/invalid candidate 422。
- 未知错误继续进入全局 error boundary。
- 根服务索引和 `/api` 索引同时列出真实 endpoint。
- `startServer()` 创建 discovery service，并复用 FeedService 相同的 `feedAddressPolicy` 注入；不新增更宽松生产 policy。

## Desktop 交互

Feed IPC 增加 `discoverFeed(request)`，handler 只请求 `/api/feed-discovery` 并解析 action result；Renderer action 再解析一次。

添加订阅 Dialog 状态：

```ts
type FeedDiscoveryDialogState =
  | { stage: 'input' }
  | { stage: 'choosing'; candidates: FeedDiscoveryCandidate[]; selectedUrl: string };
```

- 输入提示改为“网站或 Feed URL”，初始提交按钮为“查找订阅”。
- 单候选不增加第二个操作步骤，直接调用 `createFeed(candidate.url)`。
- 多候选显示真实标题、格式和完整 URL，默认可选择第一项，但只有用户按“订阅所选”后才创建一个 Feed。
- 关闭/取消选择清空候选状态，不调用 createFeed、不写数据、不显示成功。
- discovery 错误留在 Dialog，并保留 request id；createFeed 的重复定位和稳定错误保持原逻辑。

## 验证矩阵

| 场景 | 结果 |
| --- | --- |
| 直接 RSS/Atom/JSON Feed | 返回自身单候选，随后现有创建成功 |
| HTML 相对/绝对声明 | 按最终页面 URL 解析、规范化、去重、稳定排序 |
| HTML 多候选 | 用户只创建确认的一个；取消为零写入 |
| HTML 无声明 | 422 `FEED_DISCOVERY_NO_CANDIDATES`，无猜测请求 |
| 非 HTML/Feed | 422 `FEED_DISCOVERY_UNSUPPORTED_DOCUMENT` |
| 支持类型但 href 非法/受限 | 422 `FEED_DISCOVERY_INVALID_CANDIDATE` |
| 输入/重定向受限 | 403，复用现有 Feed 安全错误 |
| HTTP、超时、超限 | 502，复用现有 Feed 抓取错误 |
| 发现后创建重复/解析失败 | 现有 createFeed 错误与 request id |

## 必需测试

- Contracts：候选、请求、成功响应、action result 与三种 discovery 错误的合法/非法数据。
- Document parser：三种直接 Feed；大小写/多 token rel；MIME 参数；相对 URL；标题；重复；注释/script 干扰；无候选；非法 href；非 HTML。
- Service/fetcher：真实 HTTP fixture 覆盖重定向、blocked、timeout、too large、无猜测路径和候选地址校验。
- Route/app：认证、request id、状态码、真实 endpoint index、未知错误上抛。
- Desktop action/IPC：两层 schema 解析，错误保留 request id。
- Desktop component：单候选直接创建、多候选只创建所选、取消零创建、无候选错误可见、重复定位不回归。
- Package E2E：真实打包 sidecar 通过 discovery 入口订阅直接公开 Feed，重复、刷新、关闭重启保持通过。
- 收尾：最窄包测试、`bun run check`、`git diff --check`、Desktop package 与 E2E。
