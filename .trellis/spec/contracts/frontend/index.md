# Contracts 消费者入口

完整规则见 [共享契约规范](../index.md)。这里适用于桌面或未来 Web 消费跨边界数据的任务。

## 开发前检查

- [ ] 数据在进入组件前已经由共享 schema 解析。
- [ ] 组件没有通过类型断言重新定义协议。
- [ ] 字段变化同步覆盖生产者、消费者和错误路径。

参考实现：`packages/desktop/src/actions/app.ts` 在 IPC action 层调用 `appMetadataSchema.parse`，页面只接收 `AppMetadata`。

## 质量检查

- [ ] 无平行手写接口。
- [ ] 无未经解析的 `unknown` 进入渲染层。
- [ ] Contracts 与消费包测试、类型检查同时通过。
