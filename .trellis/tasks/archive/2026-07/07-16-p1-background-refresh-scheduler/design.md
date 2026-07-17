# P1 后台刷新调度设计

## 真实链路

```text
sidecar await startServer()
  -> SQLite initialize
  -> FeedRepository + FeedService ready
  -> Bun listener ready
  -> FeedRefreshScheduler.start()
  -> persisted Feed.lastCheckedAtMs selects due feeds
  -> FeedService.refreshFeed(feedId)
  -> existing conditional fetch / parser / dedupe / diagnostics / single-flight
  -> structured round summary

sidecar close()
  -> stop accepting/scheduling new refresh rounds
  -> await active scheduler round
  -> stop Bun listener
  -> close SQLite
```

调度器只拥有时间与编排，不拥有抓取、解析、Entry 写入、验证器或失败诊断逻辑。

## 配置唯一来源

`@agent-collab/contracts` 导出：

```ts
export const DEFAULT_FEED_REFRESH_INTERVAL_MS = 30 * 60 * 1_000;
```

Server 调度器和 Desktop 的“下次检查”展示都使用该常量。P1 不新增环境变量、设置页或每 Feed 周期字段。未来系统设置接入时替换调度器配置来源和公开调度状态，不能复制第二套到期计算。

Server 私有并发默认值：

```ts
export const DEFAULT_FEED_REFRESH_CONCURRENCY = 4;
```

并发数必须是正整数；非法配置直接抛错。

## Scheduler API

新增 `packages/server/src/feed/scheduler.ts`：

```ts
type FeedRefreshRoundSummary = {
  startedAtMs: number;
  completedAtMs: number;
  dueFeedCount: number;
  succeededFeedCount: number;
  failedFeedCount: number;
};

type FeedRefreshScheduler = {
  start(): void;
  runDueFeeds(): Promise<FeedRefreshRoundSummary>;
  stop(): Promise<void>;
};

type FeedRefreshSchedulerOptions = {
  repository: FeedRepository;
  feedService: FeedService;
  logger: Logger;
  refreshIntervalMs?: number;
  maxConcurrency?: number;
  now?: () => number;
  timer?: SchedulerTimer;
};
```

`SchedulerTimer` 只暴露 `setTimeout` / `clearTimeout`，测试使用受控实现；生产使用真实全局 timer。

## 到期计算与轮次

- `nextCheckAtMs = feed.lastCheckedAtMs + refreshIntervalMs`。
- `nextCheckAtMs <= now()` 的 Feed 到期；输入和输出使用稳定顺序，避免不可重复测试与日志。
- `start()` 只允许调用一次，安排一个 0ms 的首轮 timer，使 `sidecar-ready` 日志先完成；重复启动显式抛错。
- 每轮结束后从最新持久化 Feed 重新计算下一次唤醒；没有 Feed 时在一个默认周期后重查。
- 使用固定 worker pool 受控并行。单个 `refreshFeed()` reject 计为失败并记录 feed id、稳定错误码/消息；不能中止其他 Feed。
- 同 Feed 的手动与自动刷新继续由 `FeedService` 已有 single-flight 合并；调度器不增加第二把锁。
- 调度器本身不重写 `updated | unchanged | not-modified`，三种结果都计为成功。
- 列表读取或轮次编排异常记录 `feed_refresh_round_failed`，保留真实错误并继续下一次 timer，不伪装成功。

## 生命周期与关闭

- `startServer()` 是异步资源边界，在数据库、Service 和监听器都成功后创建并启动调度器；ready 日志之后首轮才实际执行。
- 调度器启动失败归类为新的 `scheduler` sidecar 启动阶段；必须 await 监听器停止、关闭数据库，再抛出 `ServerStartupError`。
- `RunningServer.close()` 停止调度器、停止监听器、关闭数据库。即使一个清理步骤失败，也继续尝试其余步骤，最终用 `AggregateError` 显式失败。
- `stop()` 清除待执行 timer、禁止新轮次并等待当前轮次 settle；完成后不得再访问 FeedService 或数据库。
- 未推进持久化检查时间的失败 Feed 使用一个刷新周期的 Server 私有重试门槛，避免 0ms 热循环；持久化时间推进后立即恢复以 SQLite 为准。
- 运行期 timer 重调度失败保留为终止错误，并在 `stop()` / `close()` 显式暴露。
- Feed 失败日志只包含 feed id、稳定错误码和安全消息；不得包含 Feed URL、查询参数、正文、验证器、凭据或未知异常原文。

## 公共可见性

- Feed 契约现有 `lastCheckedAtMs` 与唯一默认周期可以稳定推导下一次检查时间，不增加持久化调度字段。
- Desktop 来源详情新增“下次检查”，值为 `lastCheckedAtMs + DEFAULT_FEED_REFRESH_INTERVAL_MS`。
- 诊断与条目仍通过现有 Feed/Entry 查询读取；不新增假的“后台运行”按钮或每 Feed 设置。

## 验证矩阵

| 场景 | 预期 |
| --- | --- |
| 未到期 Feed | 不调用 `refreshFeed` |
| 多个到期 Feed，一个失败 | 其他 Feed 继续，汇总成功/失败准确 |
| 同 Feed 手动与自动重叠 | 只有一个真实上游请求 |
| 304 / 完整响应无新增 / 有新增 | 均保留现有真实状态语义并计为调度成功 |
| 进程重启 | 根据 SQLite 的 `lastCheckedAtMs` 重新计算 |
| close 时有活动轮次 | 等待轮次完成后关闭数据库 |
| close 完成后 | fixture 请求数不再增长 |
| scheduler 启动或关闭失败 | 结构化日志与明确异常，不静默跳过 |

## 必需测试

- Contracts：默认周期精确为 1,800,000ms。
- Scheduler unit：到期边界、稳定顺序、无 Feed、并发上限、单 Feed 失败隔离、三态成功、首轮 timer、重复 start、stop 清 timer/等活动轮次。
- FeedService integration：手动与调度刷新同一 Feed 共享 single-flight。
- Server process：短注入周期 + 真实 HTTP fixture + 真实 SQLite，确认自动刷新、重启恢复和关闭后无请求。
- Server lifecycle：scheduler 启停顺序和清理失败显式暴露。
- Desktop：下次检查使用唯一默认周期并正确展示。
- 收尾：最窄包测试、`bun run check`、`git diff --check`；涉及 Desktop 后执行 package 与 E2E。
