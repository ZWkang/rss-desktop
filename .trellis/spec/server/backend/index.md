# Server 开发入口

完整规则见 [服务端规范](../index.md)。

## 开发前检查

- [ ] 新路由的输入、输出和错误契约已确定。
- [ ] 环境变量只通过 `src/config/env.ts` 进入。
- [ ] SQL 只放在 `src/db/`，迁移有稳定 ID 和事务边界。
- [ ] 路由不启动监听器、不直接创建进程级资源。

## 参考模式

`packages/server/src/app.ts` 只组合应用：

```ts
export function createApp(options: CreateAppOptions): App;
```

`packages/server/src/server.ts` 才负责真实端口与关闭生命周期。

## 质量检查

- [ ] 成功、错误、404 和 request ID 均有行为测试。
- [ ] 数据库使用真实临时 SQLite 验证迁移和外键。
- [ ] `bun run --filter @agent-collab/server test`
- [ ] `bun run --filter @agent-collab/server typecheck`
