# P1 网页 Feed 自动发现执行计划

## Phase 1：契约与文档解析

1. 增加 discovery request/candidate/response/action schema 与稳定错误码。
2. 增加 Server HTML parser 直接依赖和纯文档识别模块。
3. 覆盖直接 Feed、标准 alternate link、相对 URL、去重、无候选与非法内容测试。

```bash
bun run --filter @agent-collab/contracts test
bun run --filter @agent-collab/server test
```

## Phase 2：安全服务与 HTTP

1. 实现 FeedDiscoveryService，页面抓取复用 Feed fetcher，候选地址复用同一 policy。
2. 新增认证 `POST /api/feed-discovery`，稳定映射 discovery 与现有 Feed 抓取错误。
3. 接入 `createApp()` / `startServer()` 和两个服务索引。
4. 真实 HTTP fixture 覆盖重定向、私网策略、超时、超限、无猜测请求和未知错误。

```bash
bun run --filter @agent-collab/server test
bun run --filter @agent-collab/server typecheck
```

## Phase 3：IPC 与 Dialog 选择

1. 增加 feed discovery IPC handler 与 Renderer action，两层解析共享 schema。
2. 添加 Dialog 输入/多候选选择状态。
3. 单候选直接创建，多候选只创建用户确认项，取消零写入。
4. 保持重复定位、请求错误、Feed 创建成功和现有阅读流程。

```bash
bun run --filter @agent-collab/desktop test
bun run --filter @agent-collab/desktop typecheck
```

## Phase 4：完整验收

1. 固化共享 Feed discovery 规范并勾选 PRD。
2. 确认没有固定路径猜测、浏览器执行、候选批量创建或敏感日志。
3. 执行完整质量门和真实打包 E2E。

```bash
bun run --filter @agent-collab/desktop package
bun run --filter @agent-collab/desktop test:e2e
bun run check
git diff --check
```
