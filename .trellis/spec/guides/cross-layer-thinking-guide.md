# 跨层数据流思考指南

## 先画真实链路

跨层功能开始前写清：

```text
输入边界 → schema 解析 → 内部处理 → 持久化或传输 → 消费端解析 → 展示或退出码
```

当前主要链路有两类：

- HTTP：环境配置 → Hono 中间件 → 路由 → 共享响应契约。
- 桌面 IPC：React action → oRPC 客户端 → preload MessagePort → 主进程 handler → 共享契约解析。

## 每个边界必须回答

- 原始数据是谁产生的，谁负责从 `unknown` 解析？
- 失败以异常、HTTP 错误、非零退出码还是界面错误暴露？
- schema、实现和测试是否在同一改动中更新？
- 是否把内部数据库行或 Electron 对象泄漏到了外层？

## 改动清单

涉及共享字段时按顺序检查：

1. `packages/contracts` 的 schema 与非法输入测试。
2. 数据生产者。
3. 所有消费者。
4. HTTP、CLI 或 Electron 的真实边界测试。
5. `bun run check:public-hygiene`，确认当前文件、提交身份与可发布历史符合公网仓库卫生要求。

不要让 UI、命令行或路由通过类型断言重新定义协议，也不要在某一层捕获错误后返回模拟成功。
