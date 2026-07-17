# P1 网页 Feed 自动发现

## Goal

让用户可以粘贴普通网站 URL，而不必先自行寻找 Feed 地址。应用只把网页公开声明的 RSS、Atom 或 JSON Feed 作为候选；单一候选可以继续订阅，多个候选必须由用户明确选择，最终订阅继续复用现有安全抓取、解析、去重和持久化链路。

本任务可以在条件请求任务完成后独立实施；不依赖后台调度或 OPML。

## Confirmed Facts

- 当前创建订阅契约只接受一个 HTTP(S) Feed URL，并立即抓取和解析；普通 HTML 页面会进入格式不支持或解析失败。
- 当前共享 outbound policy 已覆盖 HTTP(S)、凭据 URL、公网地址、DNS、逐跳重定向、超时和响应体上限。
- 当前桌面添加订阅使用受控 Dialog，只有 URL 输入、提交、重复订阅定位和真实错误展示。
- 当前没有 HTML discovery parser、候选契约、discovery HTTP 路由或对应 IPC action。
- 产品不要求执行网页 JavaScript、使用浏览器渲染或猜测未公开的站点内部接口。
- 用户已确认 P1 只识别网页明确声明的 `<link rel=\"alternate\">`，不尝试 `/feed`、`/rss` 等常见路径。

## Requirements

### R1 发现输入与网络边界

- 发现入口接受一个 HTTP(S) URL，同时支持直接 Feed URL 和普通网站 URL。
- 抓取必须复用现有公网地址、凭据、DNS、重定向、超时和体积限制，不能建立较宽松的 discovery fetcher。
- 直接 Feed 文档返回自身作为唯一候选；HTML 页面只解析公开 `<link rel=\"alternate\">` 声明。
- 非 HTML、非支持 Feed、无候选、候选 URL 非法和网络失败使用稳定、可诊断的结果。

### R2 候选模型

- 候选至少包含规范化 URL、可选标题和声明格式；相对 URL 按最终网页 URL 解析。
- 只接受声明为 RSS、Atom 或 JSON Feed 的候选；重复 URL 规范化后合并，保留确定顺序。
- 候选必须再次经过 URL 安全验证；发现成功不等于订阅成功。

### R3 用户选择与订阅

- 单一候选可以从现有添加订阅流程继续确认并调用真实创建订阅行为。
- 多个候选必须显示真实标题、格式和 URL 供用户选择；默认选择可以存在，但不能在用户确认前自动创建多个订阅。
- 取消选择不创建 Feed、不写数据库，也不显示成功。
- 订阅阶段的重复、抓取、解析和存储错误继续使用现有稳定错误与 request id。

### R4 展示与兼容

- 直接输入 Feed URL 的现有流程继续可用，不要求用户新增操作步骤。
- 无候选时明确说明该网站未公开声明受支持 Feed，不静默尝试固定路径并宣称成功。
- 现有来源列表、文章阅读、手动刷新和 sidecar 生命周期保持兼容。

## Observable Behavior Slices

| 切片 | 公开界面 | 输入或动作 | 可观察结果 | Mock 边界 |
| --- | --- | --- | --- | --- |
| 文档识别 | discovery parser | Feed 文档、HTML、非法内容 | 直接 Feed 返回自身；HTML 返回声明候选；非法内容显式失败 | parser 纯函数不 mock |
| 安全抓取 | discovery service | 重定向、私网目标、超时、超限 HTML | 复用现有安全策略并返回稳定错误 | 单元测试可注入 fetch/address policy；关键行为用真实 HTTP fixture |
| 候选契约 | `POST /api/feed-discovery` | URL | 返回有序、去重、可解析的候选列表或稳定错误 | route 可注入 discovery service；contract 不 mock |
| 多候选选择 | IPC/action/Dialog | 用户提交网站 URL 并选择一个候选 | 只把选中 URL交给现有 createFeed；取消不写入 | Renderer 单测 mock action；不 mock选择组件 |
| 完整订阅 | 打包 Electron | 真实/受控网站 URL | 发现 → 选择 → 创建 → 条目可读 → 重启恢复 | E2E 使用真实 sidecar、HTTP fixture/明确公网源和 SQLite |

## Acceptance Criteria

- [x] 直接 Feed URL 通过发现入口返回自身并继续现有订阅流程。
- [x] HTML 中相对和绝对 RSS/Atom/JSON Feed 声明被正确解析、规范化、去重并保持顺序。
- [x] 没有 `<link rel=\"alternate\">` 的普通网页明确返回无候选，且不会额外请求猜测路径。
- [x] 多候选界面只订阅用户确认的候选；取消不创建任何数据。
- [x] 无候选、非法候选、受限网络地址、重定向违规、HTTP 错误和超限页面均显式失败。
- [x] 发现成功后，最终创建仍完整执行 Feed URL 安全校验、格式解析、去重和 SQLite 事务。
- [x] 直接 Feed URL 的现有添加、重复订阅、刷新和重启 E2E 不回归。
- [x] contracts、server、desktop 最窄测试和真实发现链路 E2E 通过。
- [x] `bun run check` 与 `git diff --check` 通过。

## Out of Scope

- 猜测 `/feed`、`/rss` 等常见路径或递归爬站。
- 执行网页 JavaScript、控制真实浏览器或处理登录态页面。
- 从 sitemap、社交账号或第三方目录发现来源。
- Newsletter、无 RSS 网站监测和认证 Feed。
- 自动订阅所有候选。
