# CLI 开发入口

完整规则见 [CLI 包规范](../index.md)。这个层只对应命令行边界，不包含数据库或前端约定。

## 开发前检查

- [ ] 确认命令代表已经接通的真实能力。
- [ ] 参数解析、IO 和副作用可以分开测试。
- [ ] 未知参数与运行失败都有非零退出码。
- [ ] 需要跨包对象时只依赖 `@agent-collab/contracts`。

## 参考模式

`packages/cli/src/cli.ts` 通过注入 IO 保持核心可测试：

```ts
export function runCli(argv: readonly string[], io: CliIO = defaultIo): number;
```

bin 文件只加载构建产物，不重复解释参数。

## 质量检查

- [ ] `bun run --filter @agent-collab/cli test`
- [ ] `bun run --filter @agent-collab/cli typecheck`
- [ ] `bun run --filter @agent-collab/cli build`
- [ ] 真实 bin 的帮助、版本为零退出，未知参数为非零退出。
