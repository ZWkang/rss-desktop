# 贡献指南

## 开始前

本仓库使用 Trellis 管理任务与项目规范。开始编码前：

1. 阅读 `.trellis/workflow.md`。
2. 阅读 `.trellis/spec/shared/index.md` 和目标包规范。
3. 跨包改动同时阅读 `.trellis/spec/guides/cross-layer-thinking-guide.md`。
4. 复杂功能先形成独立 PRD、设计和实施计划，不把路线图直接当实现任务。

## 基本约束

- 用户可见文案、项目自有 Markdown 和规划使用简体中文。
- 包名使用 `@agent-collab/*`，内部依赖使用 `workspace:*`。
- 应用包不能互相导入私有实现；跨边界结构放入 `contracts`。
- 不增加模拟成功、静默降级、吞错或不可用入口。
- 不手工编辑 `packages/desktop/src/routeTree.gen.ts` 等生成文件。
- 不提交 `node_modules`、`.vite`、`out`、测试报告、本地数据库或 Trellis 运行态缓存。

## 开发与验证

安装依赖：

```bash
bun install --frozen-lockfile
```

最小全仓质量门：

```bash
bun run check
git diff --check
```

按包运行：

```bash
bun run --filter @agent-collab/contracts test
bun run --filter @agent-collab/server test
bun run --filter @agent-collab/cli test
bun run --filter @agent-collab/desktop test
```

涉及 CLI 发布形态时：

```bash
bun run --filter @agent-collab/cli build
./packages/cli/bin/agent-collab.mjs --help
./packages/cli/bin/agent-collab.mjs --version
```

涉及 Electron 主进程、preload、IPC、路由或打包配置时：

```bash
bun run --filter @agent-collab/desktop package
bun run --filter @agent-collab/desktop test:e2e
```

## 测试原则

- 测试公共行为，而不是只覆盖实现细节。
- 允许单元测试使用窄接口替身，但不能用它替代真实 HTTP、SQLite、CLI bin 或 Electron E2E 验收。
- 新增 schema、端点、命令或 IPC handler 时，同时覆盖错误路径。
- 发现失败先保留原始错误并定位根因，不放宽断言掩盖问题。

## 提交

提交遵循 Conventional Commits，例如：

```text
feat: add runtime registration contract
fix: preserve request id in error response
docs: clarify control plane boundary
```

提交应保持单一目的；格式化、生成文件和功能改动不要混入无关变化。提交前检查 `git status --short` 和待提交 diff。
