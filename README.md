# Agent Collab

Agent Collab 是当前保留的工程标识，仓库的产品方向已经收敛为一套本地优先的 RSS 阅读与信息整理工作台：可靠订阅和抓取信息，帮助用户快速筛选、舒适阅读，并让历史内容可以被组织和再次找到。

> 当前边界：仓库仍处于 P0 工程骨架阶段。Feed 订阅、解析、抓取、文章存储、阅读状态、搜索和 AI 阅读辅助均尚未实现；仓库不会用占位端点、模拟结果或不可用按钮宣称这些能力已经存在。

## 文档地图

| 文档                                                                                         | 职责                                                       |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| [BLUEPRINT.md](./BLUEPRINT.md)                                                               | 产品定义、能力边界和阶段名称的唯一准绳                     |
| [ARCHITECTURE.md](./ARCHITECTURE.md)                                                         | 当前工程事实、目标数据流和包演进条件                       |
| [RSS 阅读器功能与 AI 扩展能力调研](./docs/research/rss-reader-features-and-ai-extensions.md) | 协议、竞品和候选能力证据；不代表当前实现或已经批准的路线图 |
| [CONTRIBUTING.md](./CONTRIBUTING.md)                                                         | 任务、开发、文档同步和验证规则                             |

## 产品路线

```text
P0 工程骨架（当前）
  → P1 可靠订阅
  → P2 阅读工作台
  → P3 高级信息管理
  → P4 AI 阅读辅助
  → P5 个人情报工作流
```

主线优先级是“可靠获取 → 高效阅读 → 长期找回 → AI 阅读辅助 → 可选个人情报”。可靠性、安全和可迁移性从 P1 起就是每个阶段的验收门，不延后到单独阶段。

## 当前包含什么

| 包                        | 当前职责                                                         | 在 RSS 路线中的演进方向                       | 主要技术                                         |
| ------------------------- | ---------------------------------------------------------------- | --------------------------------------------- | ------------------------------------------------ |
| `@agent-collab/contracts` | HTTP 与 IPC 共用的运行时契约                                     | 真实跨边界使用后加入 Feed、文章和阅读状态契约 | TypeScript、Zod                                  |
| `@agent-collab/server`    | 服务索引、健康检查、请求上下文、日志、错误处理和 SQLite 迁移骨架 | 抓取、解析、存储和查询基础层                  | Hono、Bun SQLite                                 |
| `@agent-collab/cli`       | 真实的帮助、版本和错误出口                                       | 只在存在真实导入、导出或诊断行为后增加命令    | Bun、TypeScript                                  |
| `@agent-collab/desktop`   | 安全隔离的桌面壳、原生窗口能力、oRPC IPC 和仓库状态页            | 订阅管理、文章列表、阅读器和搜索界面          | Electron、React、Vite、TanStack Router、Tailwind |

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

启动当前 HTTP 基础服务：

```bash
bun run dev:server
```

默认监听 `127.0.0.1:8787`，当前只公开：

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

当前桌面首页仍是工程状态页，不是 RSS 阅读器界面。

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
├── docs/
│   └── research/
├── .trellis/
├── BLUEPRINT.md
├── ARCHITECTURE.md
├── CONTRIBUTING.md
└── design.md
```

## 许可证

本项目采用 [GPL-3.0-or-later](./LICENSE)。
