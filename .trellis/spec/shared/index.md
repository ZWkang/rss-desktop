# 共享工作区规范

## 适用范围

这些规则适用于根工作区和 `packages/*` 全部包。

## 包边界与依赖方向

- `packages/contracts` 只拥有跨进程、跨包的 Zod 契约和推导类型，不依赖其他工作区包。
- `packages/server` 和 `packages/desktop` 可以依赖 `@agent-collab/contracts`，但不能互相导入实现。
- `packages/cli` 是独立命令入口；尚未接入的能力不能通过占位命令、固定成功输出或模拟结果伪装成已实现。
- 工作区内部依赖统一使用 `workspace:*`。根 `package.json` 只负责工作区编排、质量门和发布工具。

当前证据：根 `package.json`、四个包的 `package.json`、`tests/repository.test.ts`。

## 边界验证与类型

- 外部环境变量、HTTP 响应、IPC 返回值等 `unknown` 数据必须在拥有该边界的位置解析。
- 跨包数据结构优先在 `packages/contracts/src/index.ts` 定义 Zod schema，再用 `z.infer` 推导类型；不要手写一份平行接口。
- TypeScript 保持严格模式，不用 `any` 绕过设计问题。自动生成的 `packages/desktop/src/routeTree.gen.ts` 除外，且不得手工编辑。

## 错误策略

- 失败必须显式暴露：抛出错误、返回非零退出码、生成结构化错误响应或让测试失败。
- 不新增静默降级、模拟成功、吞错或仅为“先跑起来”设置的隐式限制。
- 只有真正可恢复的边界才允许捕获错误；捕获后必须保留上下文并有明确日志或用户反馈。

当前证据：`packages/server/src/config/env.ts`、`packages/server/src/middleware/error-handler.ts`、`packages/cli/src/cli.ts`。

## 文档与命名

- 项目自有 Markdown、用户可见文案和规划使用简体中文；代码标识符、包名和协议字段保持英文。
- 新包使用 `@agent-collab/*` 命名空间；包名、二进制名和桌面 `productName` 继续使用 `Agent Collab` 工程标识。
- 产品定义和阶段名称以根目录 `BLUEPRINT.md` 为准；代码级重命名必须作为独立任务处理。
- 研究文档只提供证据和候选能力，不能覆盖蓝图或把规划能力写成当前事实。
- 当前仓库不得重新引入原项目名称、原项目领域表名或业务文案；`bun run check:residue` 是强制检查。

## 质量门

提交前至少执行：

```bash
bun run check
git diff --check
```

涉及桌面打包链路时还要执行：

```bash
bun run --filter @agent-collab/desktop package
bun run --filter @agent-collab/desktop test:e2e
```

测试必须覆盖真实边界。服务端烟测使用真实监听端口，桌面 E2E 使用实际生成的 `app.asar`，不能用假响应代替。
