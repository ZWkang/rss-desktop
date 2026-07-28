# 网页正文提取器与安全边界研究

## 结论

- 使用 `@mozilla/readability + jsdom` 作为服务端正文识别基线。
- 网页只能由现有受控 fetcher 设计的 content 专属实现获取；禁止 `JSDOM.fromURL()`。
- jsdom 不启用 `runScripts`、`resources`、共享 cookie jar 或 visual 模式。
- Readability 输出不是 sanitizer 输出；服务端必须再经过 DOMPurify allowlist，Desktop 仍保留现有 `sanitizeEntryContent()`。
- 提取算法、DOM/解码、sanitizer 与 hash 规范由应用 `extractorVersion` 共同版本化。

## 仓库证据

- 公共地址策略在 `packages/server/src/net/public-address.ts`；Feed 与媒体 fetcher 已复用逐跳校验。
- Feed 默认 15s、5 次重定向、2 MiB；媒体默认 15s、5 次重定向、20 MiB。HTML DOM 解析的本任务边界定为 15s、5 次、5 MiB，并同时限制声明和流式正文。
- migration 当前截止 `009_entry_search_documents`；父任务已经预留 `010` revision、`011` web content。
- Feed repository 现有 transaction 同时写 Entry、reading state 与 search projection；正文网络不能进入这条事务。
- Desktop `sanitizeEntryContent()` 已有严格结构 allowlist、HTTP(S) URL 规范化和媒体协议改写。

## 上游官方证据

### Mozilla Readability

来源：<https://github.com/mozilla/readability>

- 官方 Node 示例使用 `jsdom` 提供 DOM，并要求把页面 URI 传给 DOM，便于相对 URL 解析。
- 官方明确说明 Readability 不负责清除不可信 HTML，建议输出进入 DOMPurify 等 sanitizer。
- `isProbablyReaderable()` 只是快速启发式，存在 false positive/negative；本任务不把它作为成功门，直接以 `parse()` 结果与非空规范化正文判断。

### jsdom

来源：<https://github.com/jsdom/jsdom>

- 默认不执行页面 `<script>`，只有显式设置 `runScripts: "dangerously"` 才会执行；官方警告不可信网页不得启用。
- 默认不加载 script、stylesheet、image、iframe 等子资源，只有显式设置 `resources` 才会加载。
- `url` 影响相对 URL 解析；构造 DOM 时使用受控 fetcher 的 final URL。
- `fromURL()` 自己负责初始请求、重定向和 cookie，不能复用项目的公共地址逐跳策略，因此本任务禁止使用。

## 实施验证要求

- 真实本地 HTTP fixture 证明只有 content fetcher 的初始/重定向请求，没有 jsdom 子资源请求。
- 恶意 fixture 证明 script、事件属性、iframe、form、SVG 和非 HTTP(S) URL 不进入持久化 HTML。
- sidecar build 与 packaged Electron E2E 证明依赖能在真实 bundle 中运行。
- URL query、凭据、响应 HTML 和提取正文不得进入 error/message/log。
