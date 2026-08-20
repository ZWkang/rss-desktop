# 修复 main 差异代码审查问题执行计划

## Behavior 1 · MCP error code/stage

- Public interface：`mcpServiceErrorSchema.parse()` / `mcpServiceStatusSchema.parse()`。
- Red：表驱动覆盖全部合法组合与每个 code 的非法 stage。
- Green：用按 code 判别的 schema 联合表达映射，不在 consumer 追加平行 if。
- Mock boundary：无 mock，直接运行 contracts schema。

## Behavior 2 · Business event requestId

- Public interface：`readingEntriesChangedBusinessEventSchema`、`readingScopeChangedBusinessEventSchema`。
- Red：`\r`、`\n` 和 trim 后空值拒绝；普通 Agent request id 的既有测试不变。
- Green：只在 business event envelope 使用专用 refined request id schema。
- Mock boundary：无 mock。

## Behavior 3 · Summary 不是正文

- Public interface：`ReadingToolExecutor.listUnread({ includeContent: true })`。
- Red：业务详情返回 `feed-summary` 时结果正文不可用且不含 summary；真实正文来源保持可用。
- Green：收窄 Agent content schema并修正 `projectContent()`。
- Mock boundary：只 mock `BusinessApiClient` HTTP 边界，使用真实 contracts parse。

## Behavior 4 · MCP registration 去重

- Public interface：modern/legacy discover/list/call 协议测试。
- Red/基线：先保持三个 tool 全部通过的现有协议回归。
- Refactor：抽取类型化 capability binding，保持测试全绿；不改变 registry 或协议 JSON。
- Mock boundary：沿用真实官方 MCP client 与 loopback HTTP 集成边界。

## Behavior 5 · Theme IPC boolean

- Public interface：`setTheme()`、`toggleTheme()`、持久化失败补偿。
- Red：IPC apply/toggle/rollback 返回 string/object 时 reject，storage 和 DOM 不被错误 boolean 更新。
- Green：每个 IPC boolean 结果在 action 边界 schema parse。
- Mock boundary：只 mock IPC；localStorage、classList 与 style 使用真实 jsdom。

## Behavior 6 · SSE duplicate 幂等

- Public interface：`createBusinessEventSseParser().push()`。
- Red：完全相同业务 event 重复返回 `[]`，随后下一 sequence 仍成功；相同 ID 冲突 payload 与重复 ready 失败。
- Green：为业务事件保存 canonical payload并在 sequence 校验前处理 identical duplicate。
- Mock boundary：无 mock，使用真实 UTF-8/SSE framing/schema。

## Behavior 7 · 单一 startup deadline

- Public interface：`LocalServiceManager.start()`。
- Red：真实 fixture 覆盖 health 永不完成、ready 消耗部分预算后 SSE 再延迟，以及 stop during deadline；总耗时不重新获得完整预算。
- Green：一次 deadline + 分阶段剩余预算 + abortable health/SSE wait。
- Mock boundary：使用真实子进程和真实 loopback HTTP fixture，不 mock timer/fetch/spawn。

## Verification

- `bun run --filter @agent-collab/contracts test`
- `bun run --filter @agent-collab/contracts typecheck`
- `bun run --filter @agent-collab/mcp test`
- `bun run --filter @agent-collab/mcp typecheck`
- `bun run --filter @agent-collab/desktop test:run -- <theme/parser/manager focused files>`
- `bun run --filter @agent-collab/desktop typecheck`
- `bun run check`
- `bun run check:residue`
- `git diff --check`

## Completion

- [x] Behavior 1：MCP error code/stage 判别联合与编译期穷举。
- [x] Behavior 2：业务事件 raw requestId CR/LF 拒绝且通用 schema 兼容。
- [x] Behavior 3：五类正文来源投影，summary 零泄漏。
- [x] Behavior 4：capability ID 精确类型 binding 与单一注册骨架。
- [x] Behavior 5：Theme IPC boolean 解析及 malformed side-effect 补偿。
- [x] Behavior 6：identical duplicate 幂等，冲突/gap/ready 严格失败。
- [x] Behavior 7：ready/health/SSE 单一 deadline 与 stop 主动取消。
- [x] Check：Contracts 107、MCP 18、Server 374、Desktop 361、CLI 5、Root 27；全 workspace typecheck、lint、format、MCP build、residue、diff 和 `bun run check` 通过。
