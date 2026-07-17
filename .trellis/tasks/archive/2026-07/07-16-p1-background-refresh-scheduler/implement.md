# P1 后台刷新调度执行计划

## Phase 1：公共周期与调度纯逻辑

1. 在 contracts 定义并测试 30 分钟唯一默认周期。
2. 新增 Server Feed scheduler，完成到期计算、受控并发、轮次汇总、结构化日志与可注入 timer/clock。
3. 用单元测试覆盖边界、失败隔离、三态成功和 start/stop 状态机。

验证：

```bash
bun run --filter @agent-collab/contracts test
bun run --filter @agent-collab/server test
bun run --filter @agent-collab/server typecheck
```

## Phase 2：Sidecar 生命周期与真实链路

1. 将 scheduler 接入 `startServer()`，首轮在 ready 之后执行。
2. 扩展 sidecar 启动阶段以明确表示 scheduler 启动失败。
3. 关闭时先阻止新轮次并等待活动轮次，再关闭监听器和 SQLite；聚合暴露清理错误。
4. 增加短周期真实 HTTP + SQLite 进程级测试，覆盖自动刷新、重启恢复和关闭后停止。
5. 覆盖手动刷新与自动刷新共享 FeedService single-flight。

验证：

```bash
bun run --filter @agent-collab/server test
bun run --filter @agent-collab/server typecheck
```

## Phase 3：Desktop 可见性

1. 来源详情以公共默认周期从 `lastCheckedAtMs` 推导并展示“下次检查”。
2. 更新组件与边界测试，不增加设置入口或不可用控件。

验证：

```bash
bun run --filter @agent-collab/desktop test
bun run --filter @agent-collab/desktop typecheck
```

## Phase 4：完整验收

1. 复核调度日志不包含 URL、正文、验证器或凭据。
2. 更新任务验收项和共享专题规范。
3. 执行完整质量门与真实打包 E2E。

```bash
bun run --filter @agent-collab/desktop package
bun run --filter @agent-collab/desktop test:e2e
bun run check
git diff --check
```
