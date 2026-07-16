# `@agent-collab/contracts` 规范

## 职责

这个包是 HTTP 与 IPC 跨边界数据的契约源。当前入口是 `packages/contracts/src/index.ts`。

## 本地模式

- schema 使用可组合的 Zod 定义，并导出稳定名称，例如 `healthResponseSchema`、`appMetadataSchema`。
- TypeScript 类型直接由 schema 推导，例如 `type AppMetadata = z.infer<typeof appMetadataSchema>`。
- 枚举值、非空字符串、整数范围等约束在 schema 中表达，不留给消费者自行猜测。
- 契约只描述已经接通的数据。当前 Feed、Entry、单来源/全局分页、刷新结果、媒体缓存状态、稳定错误和本地服务生命周期已跨越 HTTP/IPC；阅读状态、搜索和 AI 模型只有在真实跨边界时才加入。

## 测试

`packages/contracts/src/contracts.test.ts` 是参考：每个重要 schema 同时覆盖合法输入和关键非法输入。新增跨边界字段时，先更新契约测试，再更新生产者和消费者。

## 避免

- 不在服务端或桌面端复制一份同形接口。
- 不把数据库内部行结构直接暴露为公共契约。
- 不用 `z.unknown()` 长期替代已知的业务结构；只有真正开放的容器层可以保留未知数据。
