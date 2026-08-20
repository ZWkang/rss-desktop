# MCP Backend 开发入口

完整规则见 [MCP 服务规范](../index.md)。这里适用于新增或修改 MCP tool、协议 handler、业务适配、日志与 sidecar 生命周期。

## 开发前检查

- [ ] 公共能力已经由 `@agent-collab/contracts` 的唯一 registry 与严格 schema 定义。
- [ ] 生产代码只进程内调用 `@agent-collab/cli/command-core`；CLI-owned executor 再通过认证 loopback HTTP 访问业务 sidecar，不导入 server 私有实现或 SQLite。
- [ ] modern/legacy 共用同一个 executor，没有手写协议 fallback、session store 或额外 tool。
- [ ] Adapter 只传 capability ID、raw input、requestId 并投影 `CallToolResult`，没有业务 switch、错误 map 或 Reading 投影。
- [ ] MCP 不 spawn CLI binary，也不调用 CLI remote MCP executor形成自递归。
- [ ] 环境、Host、Origin、业务响应和 tool 输出都在拥有边界处严格解析。
- [ ] `callerKind` 与 `protocolEra` 分离，错误日志与启动事件使用正确输出流。

## 质量检查

- [ ] modern 与 legacy 官方 client 均真实 `tools/list` / `tools/call`。
- [ ] Reading 与 Feed 闭环穿过真实 MCP HTTP、业务 API 与临时 SQLite。
- [ ] 构建后的用户 CLI 也经同一 MCP adapter/CLI core 跑五命令、删除 preview-confirm 和幂等回读。
- [ ] Sidecar 测试使用构建产物、真实子进程和真实 socket。
- [ ] 正文查询不触发 extraction、网络或快照写入。
- [ ] `bun run --filter @agent-collab/mcp test`
- [ ] `bun run --filter @agent-collab/mcp typecheck`
- [ ] `bun run --filter @agent-collab/mcp build`
- [ ] `bun run check:public-hygiene`
