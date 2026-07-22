# 阅读状态基础 TDD 实施计划

## 1. Preflight

- [x] 确认用户已授权启动本子任务，依赖为空，任务状态由 planning 正常进入 in_progress。
- [x] 读取 manifest 中 specs，运行 contracts/server/desktop 最窄基线和 `git diff --check`。

基线记录：三个包 typecheck 与 contracts tests 通过。server/desktop 中依赖真实 loopback listener 的测试在当前托管沙箱统一失败；最小 Python socket bind 返回 `EPERM`，Bun `port: 0` 对同一限制报告 `EADDRINUSE`。该环境限制保持显式，不修改产品代码或测试绕过；不依赖 listener 的最窄测试继续作为实施反馈，完整监听测试须在允许 loopback 的环境复验。

## 2. Slice A：契约与旧库迁移

### Red
- [x] 测试 reading state/entry/scope/page/count/command 的合法、非法和一致性约束。
- [x] 用真实文件型 SQLite 测试 004 旧库升级、旧 Entry 已读、重复 initialize、外键级联和失败暴露。

### Green / Refactor
- [x] 新增共享 schemas/types 与 `005_entry_reading_state`。
- [x] 保持 `Entry` 原始契约不含用户状态，运行 contracts 与 db tests。

## 3. Slice B：新 Entry 未读且刷新不覆盖

### Red
- [x] 覆盖 create Feed、OPML create、refresh 新增、refresh duplicate 及状态插入失败的事务测试。
### Green / Refactor
- [x] 在 Entry 实际插入成功时同事务插入默认未读状态；duplicate 路径不触碰状态。
- [x] 运行 FeedRepository/FeedService/OPML 回归测试。

## 4. Slice C：范围分页、计数与命令

### Red
- [x] 真实 SQLite 覆盖 inbox/unread/feed 过滤、稳定分页、并列时间、坏游标、缺失状态行和计数。
- [x] service/route 覆盖 mark read/unread、重复命令、Entry 不存在、error envelope/request id。
### Green / Refactor
- [x] 实现 ReadingRepository/Service 和 HTTP routes；SQL 不进入 route。
- [x] 返回提交后的 state/counts，运行 server tests/typecheck。

## 5. Slice D：IPC/action 与三栏交互

### Red
- [x] IPC/action 测试路径编码、schema 解析和错误传播。
- [x] UI 测试无自动选中、点击先开正文、成功/失败/重试、未读行移除但右栏保留、切换范围清空。
### Green / Refactor
- [x] 接通 reading IPC/actions；将默认入口更名收件箱并切换到 ReadingEntry 数据源。
- [x] 用独立 opened snapshot 保持右栏，不做 optimistic 状态。

## 6. Verification

- [x] `bun run --cwd packages/contracts typecheck && bun run --cwd packages/contracts test:run`
- [x] `bun run --cwd packages/server typecheck && bun run --cwd packages/server test:run`
- [x] `bun run --cwd packages/desktop typecheck && bun run --cwd packages/desktop test:run`
- [x] `bun run check`
- [x] `git diff --check`
- [x] `trellis-check` 通过并把稳定阅读状态约束写入 `.trellis/spec/`。

验证记录（2026-07-22）：

- `bun run --cwd packages/contracts test:run` exit 0，47 passed；全仓 `bun run typecheck` exit 0，四个 package 均通过。
- 阅读状态 server 最窄集合 exit 0，27 passed；OPML 新条目未读测试 exit 0，1 passed。
- 阅读状态 desktop 最窄集合 exit 0，29 passed；`feed-workspace` 单文件 exit 0，26 passed。
- `bun run --cwd packages/server test:run` exit 1，144 passed、90 failed、40 errors；失败簇均由托管沙箱禁止 `Bun.serve` loopback listener 引发的 `EADDRINUSE` 及其 teardown 连锁错误，未出现阅读状态断言失败。
- `bun run --cwd packages/desktop test:run -- --reporter=dot` exit 1，72 passed、2 failed；两项均为 bundled sidecar 无法监听，不是 renderer/reading 断言失败。
- `bun run lint`、`bun run format:check`、`bun run check:residue`、`git diff --check` 均 exit 0。
- `bun run check` exit 1：lint/typecheck 通过，随后 `build:sidecar` 因源 `/usr/local/bin/bun` 自身与复制产物均无法通过 `codesign --verify --strict` 而中止；未把该环境失败记为质量门通过。
- 本 implementer 受递归保护规则约束，未自行调度 `trellis-check`；该项随后由下述独立 reviewer 完成。

独立 `trellis-check` 复核记录（2026-07-22）：

- 修复命令成功后旧计数错误不清除、重复选择当前范围清空列表、跨范围过期“加载更多”混入新列表、刷新重载与旧分页竞态、跨范围命令提交后当前范围未重载五类状态一致性问题；补充刷新后列表重载失败仍保留正文的回归覆盖。
- reading action 新增命令响应 `entryId` 与请求目标一致性检查；contracts 补充未知字段和 Entry/state id 不一致的拒绝用例。
- Feed 刷新新增状态行失败时，Feed 元数据、验证器和新 Entry 整笔回滚的真实 SQLite 测试。
- 新增 `.trellis/spec/shared/reading-state.md`，并同步 contracts/server/desktop/shared 现状与签名；未写入收藏、搜索等后续子任务能力。
- contracts 全包 47 passed；server 无监听集合 23 passed，OPML 新 Entry 未读 1 passed；desktop reading 集合 35 passed，其中 `feed-workspace` 32 passed。
- server 全包 145 passed、90 failed、40 errors，失败簇仍全部来自沙箱禁止 loopback listener 的 `EADDRINUSE` 与 teardown 连锁；desktop 全包 78 passed、2 failed，两项仍为 sidecar 无法监听。
- `bun run lint`、四包 `typecheck`、`format:check`、`check:residue`、`git diff --check` 均通过。
- `bun run check` 在 lint/typecheck 通过后仍因 bundled Bun runtime 签名校验失败而中止；保持环境失败显式暴露，未改产品或测试规避。

当前环境最终复验（2026-07-22）：

- 本地 loopback、Bun runtime 签名与打包环境可用后重新执行完整质量门：contracts 52/52、server 225/225、desktop 93/93、根测试 9/9。
- `bun run check`、desktop package、packaged E2E 2/2 与 `git diff --check` 全部通过；旧环境失败不再构成完成阻塞。
