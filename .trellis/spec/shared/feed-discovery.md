# 网页 Feed 自动发现闭环

## 1. Scope / Trigger

触发条件：变更网站 URL 添加订阅、Feed discovery 候选、HTML `<link rel="alternate">` 解析、`POST /api/feed-discovery`、Feed discovery IPC/action 或添加订阅 Dialog 的候选选择。

自动发现只读取网页公开声明，不执行 JavaScript、不猜测 `/feed` / `/rss` 等路径、不递归爬站，也不批量订阅。发现与订阅是两个独立安全阶段：发现只返回候选，最终写入必须继续调用现有 `createFeed`。

真实链路：

```text
Dialog website-or-feed URL
  -> discoverFeed action
  -> feed.discoverFeed IPC
  -> POST /api/feed-discovery
  -> bounded fetchFeedDocument
  -> direct Feed parser OR parse5 HTML alternate links
  -> normalize + stable dedupe + public-address validation
  -> one candidate: createFeed(candidate.url)
     multiple candidates: user confirms one -> createFeed(candidate.url)
  -> existing safe fetch + parser + duplicate + SQLite transaction
```

## 2. Signatures

### 公共契约

```ts
type FeedDiscoveryRequest = { url: string };

type FeedDiscoveryCandidate = {
  url: string;
  title: string | null;
  format: 'rss' | 'atom' | 'json-feed';
};

type FeedDiscoveryResponse = {
  success: true;
  data: { candidates: FeedDiscoveryCandidate[] };
};
```

成功候选数组最少一项；候选对象、data 和响应都拒绝未知字段。候选标题非空、已 trim 或 null。

### HTTP / IPC

- HTTP：`POST /api/feed-discovery`
- IPC：`feed.discoverFeed(request)`
- Renderer：`discoverFeed(request)`
- 最终创建保持：`POST /api/feeds` / `feed.createFeed(request)`

### 稳定错误

- `FEED_DISCOVERY_NO_CANDIDATES`
- `FEED_DISCOVERY_UNSUPPORTED_DOCUMENT`
- `FEED_DISCOVERY_INVALID_CANDIDATE`

输入抓取继续复用 `FEED_URL_BLOCKED`、`FEED_REDIRECT_BLOCKED`、`FEED_FETCH_FAILED`、`FEED_HTTP_ERROR`。

## 3. Contracts

### 文档识别

- 首先把完整 2xx 正文交给现有 `parseFeedDocument()`。RSS、Atom、JSON Feed 识别成功时，最终响应 URL 自身成为唯一候选，标题和格式来自真实 Feed。
- Feed 解析失败后，只有 `text/html` 或 `application/xhtml+xml` 才进入 HTML discovery；其他正文返回 `FEED_DISCOVERY_UNSUPPORTED_DOCUMENT`。
- HTML 使用 Server 直接依赖的 `parse5` 容错解析，不用正则模拟 DOM。
- 只处理 `<link>`；`rel` 按 ASCII 空白拆词且大小写不敏感，必须包含 `alternate`。
- `type` 去参数、trim、转小写，只接受：
  - `application/rss+xml` → `rss`
  - `application/atom+xml` → `atom`
  - `application/feed+json` → `json-feed`
- `href` 以实际抓取后的最终网页 URL 解析。空或非法 href 返回 `FEED_DISCOVERY_INVALID_CANDIDATE`。
- URL 通过 Feed URL 规范化后按第一次出现的顺序去重；后续重复项不覆盖首项标题和格式。
- 空标题变为 null。注释、script 内容和不支持 MIME 不能生成候选。

### 网络安全

- 页面抓取复用 `fetchFeedDocument()` 的 HTTP(S)、无内嵌凭据、DNS、公网地址、逐跳重定向、15s timeout、5 redirects 和 2 MiB 正文上限。
- discovery 不发送条件验证器，不写数据库，不建立第二个宽松 fetcher。
- HTML 候选规范化后，再调用与页面抓取相同的 `PublicAddressPolicy.assertAllowed()`；该步骤只校验地址，不请求候选正文。
- 发现与创建之间地址或 DNS 可能变化；最终 `createFeed()` 必须重新执行完整地址、重定向、抓取、解析和 SQLite 事务。
- 错误消息不得包含完整查询参数、凭据、HTML/Feed 正文或候选响应内容。

### 用户选择

- 单候选继续一键流程：discovery 返回后立即创建该候选，不增加第二个确认步骤。
- 多候选显示真实 title、format 和 URL；可以默认第一项，但只能在“订阅所选”后创建当前选中项。
- 取消/关闭 Dialog 清空 discovery 状态，不调用 createFeed、不写数据、不显示成功。
- 重复订阅仍定位现有 Feed；创建错误继续保留 request id。

## 4. Validation & Error Matrix

| 条件 | HTTP | UI / 持久化 |
| --- | --- | --- |
| 直接支持 Feed | 200，一个自身候选 | 继续 createFeed |
| HTML 一个受支持声明 | 200，一个候选 | 直接创建该候选 |
| HTML 多个声明 | 200，有序去重候选 | 用户只确认创建一个 |
| HTML 无声明 | 422 `FEED_DISCOVERY_NO_CANDIDATES` | Dialog 显式错误，零写入 |
| 非 HTML/Feed | 422 `FEED_DISCOVERY_UNSUPPORTED_DOCUMENT` | Dialog 显式错误 |
| 支持声明 href 非法或受限 | 422 `FEED_DISCOVERY_INVALID_CANDIDATE` | 零候选、零写入 |
| 初始/重定向地址受限 | 403 Feed blocked error | 不尝试固定路径 |
| HTTP、DNS、timeout、超限 | 502 Feed fetch error | 保留 request id |
| discovery 未知错误 | 全局 error boundary | 不改写为空候选 |
| 最终创建重复/解析失败 | 现有 createFeed 状态码 | 现有重复定位/错误展示 |

`/api/feed-discovery` 受每次启动的 bearer token 保护，并同时出现在根和 `/api` 服务索引。

## 5. Good / Base / Bad Cases

- Good：输入普通网页，页面重定向后用最终 URL 解析相对 Feed href；两个等价 URL 规范化为一个候选，用户选择后创建并在重启后恢复。
- Good：输入直接公开 RSS，discovery 返回自身；随后 createFeed 重新抓取并完成真实订阅。
- Base：`rel="stylesheet alternate"`、大小写 MIME 和带 charset 参数按标准识别；无 title 显示“未命名 Feed”。
- Bad：HTML 没有声明时额外尝试 `/feed`、`/rss` 并把碰巧成功的路径报告为发现。
- Bad：用正则扫描 HTML，把 script/comment 内伪造 link 当候选。
- Bad：discovery 返回多个候选后自动批量调用 createFeed。
- Bad：发现阶段通过后直接把候选写数据库，跳过最终 Feed 安全抓取。

## 6. Tests Required

### Contracts

- 合法 request、三种候选格式、成功响应和 action result 通过。
- 拒绝非 HTTP(S)、空候选、空/未 trim 标题、未知格式、未知字段和 malformed action data。

### Parser / Service

- 直接 RSS、Atom、JSON Feed 返回自身候选。
- HTML 覆盖相对/绝对 href、最终 URL、多 token/大小写 rel、MIME 参数、标题、稳定去重、注释/script 干扰。
- 无候选、非 HTML、缺失/非法 href 返回稳定 discovery 错误。
- 真实 HTTP fixture 覆盖 redirect、blocked、DNS、HTTP、timeout、too large；断言没有猜测路径请求。
- 候选 policy 被调用但候选正文没有被请求；blocked 候选显式失败。

### HTTP / Desktop

- Route 覆盖认证、request schema、成功、三类 discovery 错误、四类 fetch 错误、request id 和未知错误上抛。
- 根与 `/api` endpoint index 都列出 discovery。
- IPC handler 与 Renderer action 分别重新解析共享 schema。
- Component 覆盖单候选直接创建、多候选只创建选中项、取消零创建、discovery 错误、重复定位和创建错误。
- Packaged E2E 从“网站或 Feed URL”点击“查找订阅”，完成 discover、subscribe、deduplicate、refresh、full restart。

### 收尾

```bash
bun run --filter @agent-collab/contracts test
bun run --filter @agent-collab/server test
bun run --filter @agent-collab/desktop test
bun run --filter @agent-collab/desktop package
bun run --filter @agent-collab/desktop test:e2e
bun run check
git diff --check
```

## 7. Wrong vs Correct

### Wrong

```ts
for (const suffix of ['/feed', '/rss', '/atom.xml']) {
  const response = await fetch(new URL(suffix, websiteUrl));
  if (response.ok) await createFeed({ url: response.url });
}
```

这会猜测未声明路径、扩大网络访问，并绕过用户对多候选的选择。

### Correct

```ts
const discovery = await discoverFeed({ url: websiteUrl });
const selected = discovery.candidates.length === 1 ? discovery.candidates[0] : await userChoose(discovery.candidates);
await createFeed({ url: selected.url });
```

这样 discovery 只解释公开声明，用户选择和最终订阅仍各自经过真实边界。
