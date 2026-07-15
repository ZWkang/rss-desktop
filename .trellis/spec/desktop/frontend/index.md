# Desktop 开发入口

完整规则见 [桌面端规范](../index.md)，视觉合同见根 `design.md`。

## 开发前检查

- [ ] 确认逻辑属于 main、preload、IPC action、route 还是 component。
- [ ] renderer 没有直接导入 Electron 或 Node 原生模块。
- [ ] 新数据在 action 或 loader 边界完成 schema 解析。
- [ ] 页面没有不可用按钮或模拟结果。
- [ ] `routeTree.gen.ts` 由插件生成，不手工修改。

## 参考模式

`packages/desktop/src/routes/index.tsx` 的 loader 获取真实元数据、本地服务状态和 Feed 列表，`FeedWorkspace` 只消费已解析数据；`src/preload.ts` 对 source、origin、channel 和端口数量逐项校验。

## 质量检查

- [ ] Electron 安全选项保持开启。
- [ ] 组件和纯函数单测通过。
- [ ] package 后从真实 `app.asar` 完成 E2E。
- [ ] `bun run --filter @agent-collab/desktop typecheck`
- [ ] `bun run --filter @agent-collab/desktop test`
- [ ] `bun run --filter @agent-collab/desktop package`
- [ ] `bun run --filter @agent-collab/desktop test:e2e`
