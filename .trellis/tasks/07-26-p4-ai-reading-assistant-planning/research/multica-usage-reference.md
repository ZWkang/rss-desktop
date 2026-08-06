# Multica 用量系统参考

本文件基于对 `<multica-repo>` 的只读检查，提取适合 P4 的模式并明确不照搬的部分。

## 真实链路

Multica 的用量链路不是用 tokenizer 猜出来的：

1. 每个 Claude、Codex、Cursor、Hermes 等 runtime adapter 解析供应商或 CLI 的真实事件。
2. adapter 把不同字段归一为按模型聚合的 `TokenUsage`：
   - `input`
   - `output`
   - `cacheRead`
   - `cacheWrite`
3. daemon 在任务完成、失败或被取消后，独立于最终状态上报 usage，避免失败路径丢失已经发生的消耗。
4. server 以 `task + provider + model` 写入原始 `task_usage`。
5. PostgreSQL 把原始数据聚合到 UTC 小时粒度的 `task_usage_hourly`，保留 workspace、runtime、agent、project、provider 和 model 维度。
6. Dashboard 按查看者时区重新切日，并展示 Token、成本、时间、任务、模型和 Agent 等聚合。

关键证据：

- `<multica-repo>/server/pkg/agent/agent.go`
- `<multica-repo>/server/internal/daemon/daemon.go`
- `<multica-repo>/server/internal/handler/daemon.go`
- `<multica-repo>/server/migrations/032_task_usage.up.sql`
- `<multica-repo>/server/migrations/101_task_usage_hourly_schema.up.sql`
- `<multica-repo>/server/pkg/db/queries/task_usage.sql`
- `<multica-repo>/packages/views/runtimes/utils.ts`
- `<multica-repo>/packages/views/dashboard/components/dashboard-page.tsx`

## 应该复用的设计

### 1. Provider adapter 负责口径归一化

不同供应商和执行器的 usage 形状不一致，统一层只接收 canonical buckets。P4 可以采用：

```text
provider + model
inputTokens
outputTokens
cacheReadTokens
cacheWriteTokens
reasoningTokens?
reportedCost?
measurementSource
```

`reasoningTokens` 和 `reportedCost` 是 P4 在 Multica 四桶基础上的扩展，不能强塞进 output 或丢弃。

### 2. 缓存 Token 不能重复计算

Multica 对 Codex 的 cached input 做了历史修复，说明供应商字段可能把缓存 token 包含在 input total 中。P4 每个 adapter 必须明确字段是 inclusive 还是 exclusive，并在契约测试中防止重复计数。

### 3. 失败和取消也要保存用量

实际调用已经开始后，即使结构校验失败、用户取消或保存摘要失败，供应商仍可能计费。用量写入必须独立于 AI 派生结果是否成功。

### 4. Provider 与 Model 组成稳定维度

`auto` 等通用 model ID 会在多个 provider 中冲突。连接、用量和定价都应以 `(providerId, modelId)` 作为身份，不得只按 model 字符串聚合。

### 5. 未知必须可见

Multica 的部分 adapter 在拿不到用量时保留空 usage，而不是写误导性的零。P4 也应区分：

- `reported`
- `estimated`
- `unknown`

零只表示供应商明确报告为零，不能表示“没有拿到数据”。

### 6. UTC 记录，按查看时区聚合

原始事件统一存 UTC，Dashboard 查询时按用户当前时区切日，避免跨时区出现“今天”数据对不上。

## 不应直接照搬

### 1. 不采用 task 级累计 upsert

Multica 的原始表以 `(task, provider, model)` 唯一并累计写入，适合长时间 Agent task。P4 需要审计每次摘要/解释/翻译调用，因此应使用 append-only execution event；一次重试、失败或重新生成都是独立记录。

### 2. 首版不做小时 rollup 管线

Multica 为多 workspace、高任务量和 PostgreSQL Dashboard 建了小时表、dirty queue、watermark、backfill 与调度器。单机 SQLite 的 P4 首版可以直接对有索引的原始事件聚合；只有真实数据量证明查询过慢时才引入 rollup。

### 3. 不让未定价模型静默贡献零成本

Multica 客户端对未映射模型的 `estimateCost()` 返回 0，同时另行显示未映射警告。P4 Dashboard 应把金额标成 `unknown` 或“仅覆盖部分调用”，不能让总成本看起来完整。

### 4. 不用当前价格重算全部历史

Multica 不在数据层物化成本，客户端按当前静态价格表或用户自定义价格实时重算。这适合观察性估算，但会让历史金额随定价表变化。

P4 若要可审计历史，应在调用时记录：

- token 实测值；
- provider/model；
- 采用的价格版本或价格快照；
- estimated cost；
- 是否为供应商直接报告成本。

后续价格变化只影响新调用，不重写旧调用。

### 5. 不把自定义价格只放本地 UI 状态

Multica 的 custom pricing 使用前端持久化 store。P4 的价格定义会影响长期 Dashboard 对账，应放入明确的本地业务存储和版本模型，而不是仅靠 Renderer 状态。

## P4 建议映射

| Multica 维度 | P4 维度 |
| --- | --- |
| task | AI execution |
| provider | model connection provider / executor type |
| model | model ID |
| agent | reading assistant |
| project | feature module |
| runtime | model connection / executor registration |
| task status | execution status |

文章 ID 和正文版本是 P4 额外需要的审计维度，但 Dashboard 默认不必展示文章级明细。

