# P1 条件请求与抓取诊断实施计划

## 执行原则

- 按行为切片执行 Red -> Green -> Refactor；一次只推进一个可观察行为。
- 先修改 `@agent-collab/contracts`，再修改 Server 生产者，最后修改 Desktop 消费者。
- ETag 与 Last-Modified 只存在于 Server 内部类型和 SQLite，不得进入共享契约、日志或 Renderer。
- 不创建调度器、发现端点、WebSub、设置项或其他路线图占位能力。
- 失败保持显式；不得把网络、HTTP 或解析失败改写为 `unchanged` / `not-modified`。

## Slice 1：公开契约与状态枚举

- [ ] 在 contracts 测试中先加入 `lastHttpStatus`、`consecutiveFailureCount` 和 `not-modified` 合法样例。
- [ ] 加入 HTTP 状态越界、负连续失败数和未知刷新状态的非法样例。
- [ ] 更新 `feedFetchStatusSchema`、`feedSchema` 及推导类型，不手写平行接口。
- [ ] 搜索并更新所有 Feed fixture 与消费者编译错误。
- [ ] 验证 contracts test/typecheck。

## Slice 2：SQLite 迁移与 Repository 状态机

- [ ] 新增 `004_feed_fetch_diagnostics` 稳定迁移和列约束。
- [ ] 先写旧 003 数据库升级测试：新增列默认值正确、迁移幂等、重开可读。
- [ ] 定义 Server 私有 `FeedValidators` / `FeedFetchState`，验证器不进入公共 `Feed`。
- [ ] 扩展创建事务，一次写入 Feed、Entries、验证器和初始 HTTP 状态。
- [ ] 扩展完整成功事务：更新公开诊断、完整替换验证器、清错、归零失败并插入新 Entry。
- [ ] 新增 304 成功更新：不改 Feed 内容/Entry，更新成功时间和状态，按规则合并验证器。
- [ ] 扩展失败更新：保留验证器和最近成功，写入 nullable HTTP 状态并原子递增连续失败。
- [ ] 用真实临时 SQLite 覆盖关闭重开、连续失败累加、成功归零和验证器替换/保留。
- [ ] 验证 server repository/db 聚焦测试与 typecheck。

## Slice 3：条件 Fetcher

- [ ] 扩展真实 HTTP fixture，记录每跳请求头并返回 ETag、Last-Modified、304 和重定向。
- [ ] 先写失败测试：只有非空验证器生成条件头，重定向目标不继承验证器。
- [ ] 将 fetcher 结果改为 `document | not-modified` 判别联合并携带真实 HTTP 状态。
- [ ] 完整 2xx 返回正文和本次响应验证器；304 不读取正文。
- [ ] 无条件 304 抛 `FEED_HTTP_ERROR`；现有超时、体积、地址和重定向错误语义不回归。
- [ ] 验证 fetcher 聚焦测试与 server typecheck。

## Slice 4：FeedService 三态与 single-flight

- [ ] 把 `refreshFeed` 拆成 single-flight 包装与单次真实刷新实现。
- [ ] 先写同 Feed 并发测试，使用受控 deferred HTTP fixture 证明只发一次上游请求且共享真实结果。
- [ ] 写不同 Feed 并发测试，证明不存在全局串行锁。
- [ ] 创建订阅保存首次 2xx 状态与验证器，且无条件 304 不能创建。
- [ ] 刷新读取私有验证器；304 跳过 parser/Entry 写入并返回 `not-modified`。
- [ ] 2xx 新增/无新增分别返回 `updated` / `unchanged`。
- [ ] 解析失败保留已收到的 2xx 状态；网络失败状态为 null；HTTP 失败记录真实状态。
- [ ] 用文件 SQLite 关闭重开后再次刷新，断言条件头仍被发送。
- [ ] 验证 service、route 与 server 全包测试/typecheck。

## Slice 5：Desktop 消费与展示

- [ ] 更新 action/IPC/route 测试，确认新增公共字段跨 HTTP 和 IPC 后仍由共享 schema 解析。
- [ ] 更新 `FeedWorkspace` 三种成功 toast：新增条目、服务器确认没有更新、完整检查无新条目。
- [ ] 来源详情展示最近 HTTP 状态和连续失败；null 显示“无响应”。
- [ ] 保持失败 notice、request id、来源重新加载和条目刷新行为。
- [ ] 更新 E2E 的刷新结果匹配，不假定真实公网 Feed 一定返回某一种成功状态。
- [ ] 验证 desktop test/typecheck。

## Slice 6：规范、集成与收尾

- [ ] 新增 `.trellis/spec/shared/conditional-fetch-diagnostics.md`，记录跨层契约、状态机、隐私和必测边界。
- [ ] 更新 `.trellis/spec/shared/index.md` 索引，不修改用户拥有的根 `design.md`。
- [ ] 运行 contracts/server/desktop 最窄测试和 typecheck。
- [ ] 运行桌面 package 与真实打包 E2E；确认没有残留 Electron/sidecar 进程。
- [ ] 运行 `bun run check` 与 `git diff --check`。
- [ ] 检查 `git status --short --untracked-files=all`，只提交本任务文件和对应规范。

## 风险文件与回滚点

| 范围 | 风险 | 回滚点 |
| --- | --- | --- |
| `packages/contracts/src/index.ts` | 新必填字段会使所有生产者/fixture 立即失败 | 先由 contract test 固定形状，再按编译错误逐层更新 |
| `packages/server/src/db/schema.ts` | 迁移错误会阻断已有用户数据库启动 | 用真实旧库重开测试；迁移只增加 nullable/default 列 |
| `packages/server/src/db/feed-repository.ts` | 状态转换可能覆盖验证器或最近成功 | 每类转换独立事务测试，失败路径断言保留字段 |
| `packages/server/src/feed/fetcher.ts` | 条件头跨重定向泄露或错误接受 304 | 真实逐跳 fixture 断言每一跳请求头 |
| `packages/server/src/feed/service.ts` | single-flight 清理竞态导致重复请求或陈旧 Promise | 使用 Promise 身份检查清理，覆盖失败后重试 |
| `packages/desktop/src/components/feed-workspace.tsx` | 新状态被折叠成旧文案或错误被吞 | 组件测试分别断言三种成功和真实失败 |

## 提交前复核

- [ ] `prd.md` 已完成 convergence pass，无重复事实或已解决开放问题。
- [ ] `design.md` 与实现一致，未把 ETag/Last-Modified 暴露到公共契约。
- [ ] `implement.jsonl`、`check.jsonl` 只包含真实规范/研究上下文，无 `_example` 行。
- [ ] `task.py validate` 通过后才执行 `task.py start`。
- [ ] 任务激活后由 `trellis-implement` 实施、`trellis-check` 独立检查，主会话负责规范更新、提交和归档。
