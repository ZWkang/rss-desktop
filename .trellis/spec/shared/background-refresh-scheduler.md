# 后台 Feed 刷新调度闭环

## 1. Scope / Trigger

触发条件：变更自动 Feed 刷新周期、到期选择、调度并发、scheduler timer、sidecar 启停顺序、调度日志或桌面“下次检查”展示。

该链路跨越 Contracts、Server scheduler、FeedService、SQLite、sidecar 生命周期与 Desktop。调度器只编排现有刷新入口，不能复制 fetcher、parser、Entry 去重、HTTP 验证器或抓取诊断状态机。

真实链路：

```text
startServer()
  -> initialize SQLite
  -> create FeedRepository + FeedService
  -> listen
  -> start scheduler with 0ms timer
  -> emit sidecar-ready
  -> persisted lastCheckedAtMs selects due feeds
  -> FeedService.refreshFeed(feedId)
  -> conditional fetch + parser + dedupe + diagnostics + single-flight
  -> structured round summary

close()
  -> stop scheduler and await active round
  -> stop listener
  -> close SQLite
```

## 2. Signatures

唯一生产默认周期：

```ts
export const DEFAULT_FEED_REFRESH_INTERVAL_MS = 30 * 60 * 1_000;
```

Server 私有默认并发：

```ts
export const DEFAULT_FEED_REFRESH_CONCURRENCY = 4;
```

Scheduler 边界：

```ts
type FeedRefreshScheduler = {
  start(): void;
  runDueFeeds(): Promise<FeedRefreshRoundSummary>;
  stop(): Promise<void>;
};

type FeedRefreshRoundSummary = {
  startedAtMs: number;
  completedAtMs: number;
  dueFeedCount: number;
  succeededFeedCount: number;
  failedFeedCount: number;
};
```

`startServer()` 是异步资源边界，返回 `Promise<RunningServer>`；调用方必须 await 后才能注册关闭处理。

## 3. Contracts

- `nextCheckAtMs = lastCheckedAtMs + refreshIntervalMs`；到期条件为 `nextCheckAtMs <= nowMs`。
- 生产刷新周期只由 `DEFAULT_FEED_REFRESH_INTERVAL_MS` 拥有。P1 不增加环境变量、设置页、每 Feed 周期或第二套计算。
- Feed 使用 SQLite 中的 `lastCheckedAtMs` 恢复到期状态，重启不能依赖内存计数器或持久化 timer。
- 到期 Feed 按 `lastCheckedAtMs`、`feed.id` 稳定排序；不同 Feed 使用固定 worker pool 受控并行。
- 每个到期 Feed只调用 `FeedService.refreshFeed(feedId)`。三种成功结果 `updated | unchanged | not-modified` 都计为成功，失败不能中止本轮其他 Feed。
- 同 Feed 的手动和自动刷新继续由 FeedService single-flight 合并；scheduler 不增加第二把锁。
- 若刷新失败后持久化 `lastCheckedAtMs` 仍然到期，Server 私有内存门槛将该 Feed 延迟一个刷新周期，防止 0ms 热循环。持久化时间一旦推进即删除门槛，重新以 SQLite 为准。
- `start()` 只调用一次并安排 0ms timer；首轮回调发生在 `sidecar-ready` 日志之后。非法周期、非法并发或重复启动直接失败。
- timer 重调度失败是 scheduler 终止错误，`stop()` 和 `RunningServer.close()` 必须显式 reject，不能只写日志后报告关闭成功。
- Feed 级日志只允许 feed id、稳定错误码和安全消息；未知异常使用固定安全消息。不得记录 Feed URL、查询参数、凭据、验证器、正文或原始未知异常文本。

## 4. Validation & Error Matrix

| 条件 | 调度行为 | 生命周期 / 日志 |
| --- | --- | --- |
| Feed 未到期 | 不调用刷新 | 下一次唤醒按持久化时间计算 |
| 多 Feed 到期 | 受控并行 | 记录开始、结束、到期、成功、失败数 |
| 一个 Feed 已知失败 | 其他 Feed 继续 | 安全码和消息；诊断由 FeedService 持久化 |
| 未知失败且时间未推进 | 延迟一个周期 | 固定 `UNKNOWN` 安全消息，不热循环 |
| 列表或轮次编排失败 | 轮次 reject | 结构化 round failure，下一周期重试 |
| timer 首次注册失败 | scheduler 启动失败 | await listener 清理，再关 DB，stage=`scheduler` |
| timer 运行期重调度失败 | scheduler 进入终止状态 | close 聚合并显式 reject |
| close 时轮次在执行 | 不启动新轮次并等待 settle | 之后停 listener、关 DB |

关闭中的 scheduler、listener、database 每一步都要尝试；一个或多个失败最终通过 `AggregateError` 暴露。

## 5. Good / Base / Bad Cases

- Good：应用重启后，SQLite 中已经到期的 Feed 在 ready 后自动刷新；真实 304 继续返回 `not-modified`，无新增和新增保持原语义。
- Good：手动和自动同时刷新同一 Feed，只有一个真实上游请求；多个不同 Feed 最多按配置并发执行。
- Base：没有 Feed 时一个默认周期后重查；没有到期 Feed 时不访问上游。
- Bad：未知异常未更新 `lastCheckedAtMs`，scheduler 连续安排 0ms timer 形成热循环。
- Bad：scheduler 启动失败后 fire-and-forget 停 listener，同时先关闭 SQLite 并立即返回错误。
- Bad：把原始上游异常消息直接写日志，泄露 URL 查询参数或凭据。

## 6. Tests Required

### Contracts / Desktop

- 默认周期精确为 `1_800_000`ms。
- sidecar 启动阶段接受 `scheduler`，非法阶段继续拒绝。
- 来源详情的“下次检查”等于 `lastCheckedAtMs + DEFAULT_FEED_REFRESH_INTERVAL_MS`，不在组件另写 30 分钟。

### Scheduler unit

- 到期边界、稳定顺序、无 Feed、下一唤醒时间、非法配置和重复 start。
- 最大并发、单 Feed 失败隔离、三态成功、同时调用 `runDueFeeds()` 共享活动轮次。
- 未推进持久化时间的失败只在一个周期后重试，不产生 0ms 热循环。
- Feed 日志不含原始敏感错误文本。
- stop 清除 timer、等待活动轮次；clearTimeout、活动轮次和运行期 timer 失败显式 reject。

### Server integration

- 真实 HTTP fixture + 临时 SQLite + 短注入周期覆盖自动刷新、关闭后请求数不增长。
- 关闭重开真实 SQLite 后，到期 Feed 自动补刷。
- 手动和自动重叠只产生一次真实请求。
- scheduler 启动失败后 await 真实监听端口关闭，数据库随后安全关闭并返回 `scheduler` 阶段。
- close 顺序和聚合错误有行为测试。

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
setInterval(() => {
  for (const feed of feedsInMemory) void fetchAndParseAgain(feed.url);
}, 30 * 60 * 1_000);
```

这会复制抓取逻辑、丢失重启状态、制造并发刷新，并把周期散落在实现中。

### Correct

```ts
const dueFeeds = selectDueFeeds(repository.listFeeds(), now(), DEFAULT_FEED_REFRESH_INTERVAL_MS);
await runWithConcurrency(dueFeeds, DEFAULT_FEED_REFRESH_CONCURRENCY, (feed) =>
  feedService.refreshFeed(feed.id),
);
```

```ts
const runningServer = await startServer(config);
registerProcessShutdown(runningServer);
```

这样调度只拥有时间和编排，刷新状态机仍只有一个真实实现，启动和关闭也能完整等待资源清理。
