# Agent Collab

Agent Collab 是当前保留的工程标识，仓库的产品方向已经收敛为一套本地优先的 RSS 阅读与信息整理工作台：可靠订阅和抓取信息，帮助用户快速筛选、舒适阅读，并让历史内容可以被组织和再次找到。

> 当前边界：P1 可靠订阅已经完成。应用已接通直接 Feed URL、网页公开声明发现、OPML 导入导出与只读文件夹、三种 Feed 格式、手动刷新、运行期间统一 30 分钟自动刷新、HTTP 条件请求和持久化诊断。P2 阅读工作台正在进行中：三栏浏览、正文安全展示、远程图片代理/缓存和来源管理已经实现，阅读状态、收藏、稍后读、归档、批量操作、阅读位置恢复、文件夹编辑和基础搜索仍待完成。

## 文档地图

| 文档                                                                                         | 职责                                                       |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| [BLUEPRINT.md](./BLUEPRINT.md)                                                               | 产品定义、能力边界和阶段名称的唯一准绳                     |
| [ARCHITECTURE.md](./ARCHITECTURE.md)                                                         | 当前工程事实、目标数据流和包演进条件                       |
| [RSS 阅读器功能与 AI 扩展能力调研](./docs/research/rss-reader-features-and-ai-extensions.md) | 协议、竞品和候选能力证据；不代表当前实现或已经批准的路线图 |
| [CONTRIBUTING.md](./CONTRIBUTING.md)                                                         | 任务、开发、文档同步和验证规则                             |

## 产品路线

```text
P0 工程骨架（已完成）
  → P1 可靠订阅（已完成）
  → P2 阅读工作台（进行中：部分已实现）
  → P3 高级信息管理
  → P4 AI 阅读辅助
  → P5 个人情报工作流
```

主线优先级是“可靠获取 → 高效阅读 → 长期找回 → AI 阅读辅助 → 可选个人情报”。可靠性、安全和可迁移性从 P1 起就是每个阶段的验收门，不延后到单独阶段。

## 当前包含什么

| 包                        | 当前职责                                                                                                      | 当前边界                                                                                 | 主要技术                                         |
| ------------------------- | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `@agent-collab/contracts` | HTTP/IPC 共用的 Feed、Entry、Discovery、Folder/OPML、刷新诊断、媒体、错误和本地服务生命周期契约               | 尚无阅读状态、搜索和 AI 契约                                                             | TypeScript、Zod                                  |
| `@agent-collab/server`    | 安全抓取、网页发现、OPML、30 分钟调度、条件请求、三种 Feed 解析、诊断、去重、SQLite 查询和媒体代理/缓存       | 尚无阅读状态、网页正文提取、全文搜索和 AI 派生数据                                       | Hono、Bun SQLite、feedsmith、parse5              |
| `@agent-collab/cli`       | 真实的帮助、版本和错误出口                                                                                    | 当前没有 OPML 等业务命令；只在真实命令需求出现后接入                                     | Bun、TypeScript                                  |
| `@agent-collab/desktop`   | 隔离 IPC、随包服务、网站/Feed 添加、OPML 文件协调、只读文件夹、三栏阅读、来源诊断、正文清洗与远程图片安全链路 | 尚无阅读状态、收藏、稍后读、归档、批量操作、位置恢复、文件夹编辑、基础搜索和 AI 功能入口 | Electron、React、Vite、TanStack Router、Tailwind |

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

启动独立开发服务：

```bash
bun run dev:server
```

开发环境默认监听 `127.0.0.1:8787`，提供：

- `GET /`
- `GET /api`
- `GET /api/health`
- `POST /api/feed-discovery`
- `POST /api/feeds`
- `GET /api/feeds`
- `GET /api/feeds/:feedId`
- `GET /api/feeds/:feedId/entries`
- `POST /api/feeds/:feedId/refresh`
- `GET /api/entries`
- `GET /api/folders`
- `GET /api/media`
- `GET /api/media/cache`
- `DELETE /api/media/cache`
- `POST /api/opml/preview`
- `POST /api/opml/import`
- `GET /api/opml/export`

运行命令行：

```bash
bun run --filter @agent-collab/cli start -- --help
bun run --filter @agent-collab/cli start -- --version
```

启动桌面开发环境：

```bash
bun run dev:desktop
```

桌面应用自动构建并管理本地服务；Renderer 不直接访问 SQLite、远程 Feed、服务端口或每次启动的访问凭据。

## 常用命令

| 命令                                              | 作用                                                             |
| ------------------------------------------------- | ---------------------------------------------------------------- |
| `bun run lint`                                    | 全仓 Oxlint 检查                                                 |
| `bun run typecheck`                               | 四包 TypeScript 检查                                             |
| `bun run test`                                    | 四包测试与仓库级测试                                             |
| `bun run format:check`                            | Prettier 格式检查                                                |
| `bun run check:residue`                           | 原项目领域残留检查                                               |
| `bun run check`                                   | 完整基础质量门                                                   |
| `bun run --filter @agent-collab/cli build`        | 构建 CLI JavaScript 和声明文件                                   |
| `bun run --filter @agent-collab/desktop package`  | 生成当前平台 Electron 产物                                       |
| `bun run --filter @agent-collab/desktop test:e2e` | 验证真实 `app.asar` 的 discovery、订阅、去重、手动刷新与重启链路 |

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
