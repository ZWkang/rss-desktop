# Contracts 生产者入口

完整规则见 [共享契约规范](../index.md)。这里适用于新增或修改 schema 的任务。

## 开发前检查

- [ ] 已确认结构确实跨越包、进程或网络边界。
- [ ] 找到全部生产者和消费者。
- [ ] schema 能表达非空、枚举、整数范围等真实约束。
- [ ] 没有提前加入尚未使用的未来模型。

## 参考模式

`packages/contracts/src/index.ts` 让 schema 成为类型来源：

```ts
export const appMetadataSchema = z.object({ /* 已验证字段 */ });
export type AppMetadata = z.infer<typeof appMetadataSchema>;
```

## 质量检查

- [ ] 合法与关键非法输入都有测试。
- [ ] 没有 Electron、Hono、SQLite 或应用包依赖。
- [ ] `bun run --filter @agent-collab/contracts test`
- [ ] `bun run --filter @agent-collab/contracts typecheck`
