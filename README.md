# Agent Collab

Agent Collab 是一个面向人类成员与本机 Agent 协作的平台工程仓库。当前版本交付的是可运行、可验证的仓库骨架：共享契约、中心服务基础层、命令行入口和 Electron 桌面控制台。

> 当前边界：Agent Runtime、身份、团队、任务、实时事件、Provider 和多人协作能力尚未接入。仓库不会用占位命令、模拟结果或不可用按钮宣称这些能力已经存在。

## 当前包含什么

| 包                        | 当前职责                                                         | 主要技术                                         |
| ------------------------- | ---------------------------------------------------------------- | ------------------------------------------------ |
| `@agent-collab/contracts` | HTTP 与 IPC 共用的运行时契约                                     | TypeScript、Zod                                  |
| `@agent-collab/server`    | 服务索引、健康检查、请求上下文、日志、错误处理和 SQLite 迁移骨架 | Hono、Bun SQLite                                 |
| `@agent-collab/cli`       | 真实的帮助、版本和错误出口                                       | Bun、TypeScript                                  |
| `@agent-collab/desktop`   | 安全隔离的桌面壳、原生窗口能力、oRPC IPC 和仓库状态页            | Electron、React、Vite、TanStack Router、Tailwind |

应用包之间不直接导入实现，跨边界数据统一指向 `@agent-collab/contracts`。

## 环境要求

- Bun `>= 1.2.19`
- Node.js `>= 22.13.0`
- 桌面打包需要当前平台支持的 Electron 工具链

## 开始使用

```bash
bun install --frozen-lockfile
bun run check
```

启动中心服务骨架：

```bash
bun run dev:server
```

默认监听 `127.0.0.1:8787`，当前公开：

- `GET /`
- `GET /api`
- `GET /api/health`

运行命令行：

```bash
bun run --filter @agent-collab/cli start -- --help
bun run --filter @agent-collab/cli start -- --version
```

启动桌面开发环境：

```bash
bun run dev:desktop
```

## 常用命令

| 命令                                              | 作用                                  |
| ------------------------------------------------- | ------------------------------------- |
| `bun run lint`                                    | 全仓 Oxlint 检查                      |
| `bun run typecheck`                               | 四包 TypeScript 检查                  |
| `bun run test`                                    | 四包测试与仓库级测试                  |
| `bun run format:check`                            | Prettier 格式检查                     |
| `bun run check:residue`                           | 原项目领域残留检查                    |
| `bun run check`                                   | 完整基础质量门                        |
| `bun run --filter @agent-collab/cli build`        | 构建 CLI JavaScript 和声明文件        |
| `bun run --filter @agent-collab/desktop package`  | 生成当前平台 Electron 产物            |
| `bun run --filter @agent-collab/desktop test:e2e` | 验证已打包 `app.asar` 的真实 IPC 链路 |

## 仓库结构

```text
agent-collab/
├── packages/
│   ├── contracts/
│   ├── server/
│   ├── cli/
│   └── desktop/
├── scripts/
├── tests/
├── .trellis/
├── ARCHITECTURE.md
├── CONTRIBUTING.md
└── design.md
```

架构边界和完整演进顺序见 [ARCHITECTURE.md](./ARCHITECTURE.md)，开发流程见 [CONTRIBUTING.md](./CONTRIBUTING.md)。

## 许可证

本项目采用 [GPL-3.0-or-later](./LICENSE)。
