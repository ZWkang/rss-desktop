# CLI 开发入口

完整规则见 [CLI 包规范](../index.md)。这个层只对应命令行边界，不包含数据库或前端约定。

## 开发前检查

- [ ] 确认命令代表已经接通的真实能力。
- [ ] 参数解析、IO 和副作用可以分开测试。
- [ ] 未知参数与运行失败都有非零退出码。
- [ ] command core 只依赖 contracts/Zod；用户 runtime 只增加官方 MCP client，不依赖 workspace MCP package。
- [ ] 用户 binary 与 MCP sidecar 使用不同 composition，handler 不自行选择 transport。
- [ ] 所有 execute 成败都显式 close，close 失败返回 transport exit 3。

## 参考模式

`packages/cli/src/cli.ts` 通过注入 IO、env、request ID 与 executor factory 保持核心可测试：

```ts
export function runCli(argv: readonly string[], options?: RunCliOptions): Promise<0 | 1 | 2 | 3 | 4>;
```

bin 文件只加载构建产物、await `runCli` 并设置 `process.exitCode`，不重复解释参数。

## 质量检查

- [ ] `bun run --filter @agent-collab/cli test`
- [ ] `bun run --filter @agent-collab/cli typecheck`
- [ ] `bun run --filter @agent-collab/cli build`
- [ ] 真实 bin 的帮助、版本、三个 Reading 命令与 `0/1/2/3/4` 均有断言。
