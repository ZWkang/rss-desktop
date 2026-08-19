# CLI 命令核心与 MCP 适配重构执行计划

## 1. Registry、依赖图与 command-core API

- [ ] Red：CLI command binding 必须与 contracts 三项 capability 1:1、同序、argv path 唯一，缺失/额外 binding 失败。
- [ ] Green：新增无顶层 IO 的 `@agent-collab/cli/command-core` source subpath、typed registry、CommandExecutor/result map。
- [ ] Red：根 workspace 测试枚举五包并对生产 dependencies 做真实 cycle detection，允许 `mcp → cli`、拒绝 `cli → mcp`。
- [ ] Green：更新 package exports/dependencies/build entry，不引入 clean checkout 的 dist 前置依赖。

## 2. Business client 迁移

- [ ] Red：CLI 包内测试覆盖 loopback base URL、Bearer、requestId、JSON MIME、JSONP/非 JSON/malformed response、身份不一致、断连与脱敏错误。
- [ ] Green：将 business URL 校验、BusinessApiClient/Error 从 MCP 迁到 CLI command core，消除对 MCP config 的反向 import。
- [ ] 确认 CLI binary 的 public args/env/help 不含业务 URL 或 `LOCAL_API_TOKEN`。

## 3. Reading command handlers

- [ ] Red：CLI core 覆盖默认/显式正文投影、cursor/counts、正文 ownership、详情失败、零 extraction/network/write、mark-read/unread ownership/状态/幂等与错误 envelope。
- [ ] Green：把 MCP Reading executor 迁为 capability-generic CLI handlers，复用 contracts registry/schema。
- [ ] Red：真实业务 Hono + Bearer + 临时 SQLite 先失败，再通过 CLI business executor 完成 unread → read×2 → reread → unread×2 → reread。
- [ ] Green：确认最终列表/counts 恢复并仍发布连续 business SSE。

## 4. CLI binary 与 MCP client transport

- [ ] Red：异步 parser 覆盖 help/version、三个命令、global/command options、严格位置/重复/未知参数、无 token surface。
- [ ] Green：实现 endpoint `flag > env > default`、官方 MCP client executor、显式 close 和 injectable async runCli。
- [ ] Red：JSON/human 输出与退出码 `0/1/2/3/4` 覆盖 success、usage、transport、业务和 internal failure。
- [ ] Green：从同一 result formatter 输出，stdout/stderr 分离；bin 保持薄启动器。
- [ ] 构建后真实运行 bin，验证 help/version/unknown 与三个命令 smoke/integration。

## 5. MCP adapter 所有权反转

- [ ] Red：注入 spy CommandExecutor，modern/legacy 有效 tools/call 都传相同 capability ID、raw input、requestId 并得到同构 result/error。
- [ ] Green：MCP protocol 改为通用 command executor，server 从 `@agent-collab/cli/command-core` 创建 business executor。
- [ ] 删除 MCP business client/Reading executor/旧 exports 与重复测试；不保留兼容别名。
- [ ] 保留 Host/Origin、modern/legacy、request correlation、callerKind/protocolEra、structured logs、SSE observer、sidecar ready/failure。

## 6. 跨入口真实闭环

- [ ] 构建后的用户 CLI 连接真实 MCP endpoint，完成三个命令与幂等回读；不接触业务 token。
- [ ] 外部 official MCP client 通过同一 CLI handler 重跑闭环，CLI/MCP result/error 精确一致。
- [ ] 真实业务 SSE 收到连续写入事件，Desktop 静默同步回归保持通过。
- [ ] 静态扫描无 `mcp/business-api-client`、`createReadingToolExecutor`、CLI→workspace MCP、tool-call spawn/stdout parse、token option/env/file。

## 7. 验证与收尾

- [ ] `bun run --filter @agent-collab/contracts test`
- [ ] `bun run --filter @agent-collab/contracts typecheck`
- [ ] `bun run --filter @agent-collab/cli test`
- [ ] `bun run --filter @agent-collab/cli typecheck`
- [ ] `bun run --filter @agent-collab/cli build`
- [ ] `bun run --filter @agent-collab/mcp test`
- [ ] `bun run --filter @agent-collab/mcp typecheck`
- [ ] `bun run --filter @agent-collab/mcp build`
- [ ] 相关 Server/Desktop tests 与类型检查。
- [ ] `bun run check`
- [ ] `bun run check:residue`
- [ ] `git diff --check`
- [ ] 按 `trellis-update-spec` 更新 CLI/MCP ownership、依赖方向和测试约束。

## 风险与回滚点

- 先让 CLI command core 在原 MCP 尚未切换时独立 Green，再一次性切 MCP import；不能长期保留双 owner。
- BusinessApiError class identity、business URL 校验和 tests 必须同批迁移，否则 `instanceof`/错误映射会分叉。
- MCP protocol generic 化后立刻跑 modern/legacy/requestId/logging focused tests，避免把协议回归拖到最后。
- CLI binary 全链路只有在真实 MCP endpoint 上验收；不得用直接注入 business executor冒充用户 CLI transport。
