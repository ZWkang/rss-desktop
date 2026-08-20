# CLI 增加与删除信源：实施计划

## TDD 行为切片

每个切片严格执行一条失败测试 → 最小实现 → 保持全绿后的重构，不把全部测试一次性写完。

### Slice 1：公共 Feed capability 契约

1. 在 contracts 测试中先断言五个 capability 的确定顺序、显式 annotations、Feed create/delete 严格输入与结果联合、非法确认组合和 Feed 错误 code。
2. 扩展 `agent-mcp-contracts.ts` 与 `index.ts` 的 schema/type exports。
3. 运行 contracts test/typecheck。

### Slice 2：Server 删除 preview 与事务

1. 在 FeedRepository 测试中建立包含 reading、revision、content、tags、search index、duplicate features/groups 的完整 fixture；先证明裸删除被约束阻止。
2. 新增 migration 与 repository preview/delete 接口；实现无外键副本清理、相关 duplicate generation 失效、Feed 级联和 receipt 幂等。
3. 覆盖成功、预览过期、同 request replay、request ID 冲突、目标缺失和中途故障回滚。
4. 在 FeedService/route 测试中冻结 GET preview、DELETE commit、body/path 确认和稳定 HTTP 状态/错误。
5. 运行 Server Feed/migration 聚焦测试与 typecheck。

### Slice 3：CLI-owned Feed command core

1. 为 `feed.create` / `feed.delete` handler 写失败测试：严格输入、请求路径/method/body/request ID、响应投影、业务错误与 malformed response。
2. 扩展 business client 支持 `DELETE`，保留内容类型和 request correlation 校验。
3. 新增 `feed-handlers.ts` 并接入唯一 `CommandExecutor` switch/map。
4. 使用真实临时 SQLite + 真实业务 HTTP 跑 add → preview → commit → replay / reread not-found 集成闭环。
5. 运行 CLI command-core/integration test 与 typecheck。

### Slice 4：CLI argv 与输出

1. 先写 parser/help/human/JSON 测试：add、preview、commit、缺半套确认、confirm ID 不同、非法 count、`--json`/`--endpoint` 位置和退出码。
2. 泛化 `parseCommand` 的根命令定位，接入 registry-derived help 与 Feed human formatter。
3. 构建二进制并验证真实 argv/stdio。

### Slice 5：MCP adapter 与端到端闭环

1. 先扩展 protocol 测试，断言 modern/legacy 的五个 tools、严格 schemas 和真实 annotations。
2. 改为 descriptor annotations 直通，保持 MCP 无 Feed 业务 switch。
3. 用官方 MCP clients 和构建后的 CLI 跑真实 Feed fixture：add → duplicate error → preview → confirm delete → new-request not-found；同 request replay 在可显式固定 request ID 的 Server/command-core 集成层验证。
4. 断言结构化日志没有 URL、Feed ID、payload、token、内部 URL 或路径。

## 影响文件

- `packages/contracts/src/index.ts`
- `packages/contracts/src/agent-mcp-contracts.ts`
- 对应 contracts tests
- `packages/server/src/db/schema.ts`
- `packages/server/src/db/feed-repository.ts`
- `packages/server/src/feed/service.ts`
- `packages/server/src/routes/feeds.ts`
- 对应 server tests
- `packages/cli/src/command-core/index.ts`
- `packages/cli/src/command-core/business-api-client.ts`
- 新增 `packages/cli/src/command-core/feed-handlers.ts`
- `packages/cli/src/cli.ts`
- 对应 CLI tests
- `packages/mcp/src/protocol.ts`
- 对应 MCP integration/E2E tests
- 父任务和当前任务规划产物

## 验证命令

```bash
bun run --filter @agent-collab/contracts test
bun run --filter @agent-collab/contracts typecheck
bun run --filter @agent-collab/server test
bun run --filter @agent-collab/server typecheck
bun run --filter @agent-collab/cli test
bun run --filter @agent-collab/cli typecheck
bun run --filter @agent-collab/cli build
bun run --filter @agent-collab/mcp test
bun run --filter @agent-collab/mcp typecheck
bun run --filter @agent-collab/mcp build
bun run check
bun run check:residue
git diff --check
```

## 风险与停止点

- 若完整 schema 下删除仍被未知 `RESTRICT` 或无外键副本阻断，停止发布 CLI/MCP descriptor，先补齐 repository 事务；禁止关闭 foreign keys。
- 若删除相关 duplicate generation 会破坏未删除 Feed 的持久事实，保持事务失败并重新设计失效粒度；不得部分提交。
- 若现有 business client 无法保留 Feed 具体错误而不泄露 payload，先扩展严格 typed error mapping，再接 UI/help。
- 若真实 MCP/CLI 重试不能复用 request ID，receipt 语义必须显式暴露，不能声称网络重试幂等。
- 当前任务不解决 Desktop Feed 实时同步；验收不得把手工刷新或页面重载写成静默同步已实现。
