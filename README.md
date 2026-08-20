# Agent Collab

Agent Collab 是当前保留的工程标识，产品是一套本地优先的 RSS 阅读与信息整理工作台。它面向持续处理大量订阅源的个人用户，优先解决可靠获取、高效阅读、长期找回和数据可迁移，再在稳定阅读闭环之上扩展可选的 AI 阅读辅助。

> 当前状态：P0 工程骨架、P1 可靠订阅、P2 阅读工作台和 P3 高级信息管理均已完成；P4 AI 阅读辅助尚未实现。保存搜索、标签和规则的底层契约、HTTP、IPC、SQLite 与测试能力仍然存在，但相关设置页管理入口当前暂不展示。

## 核心能力

- 可靠订阅：支持 RSS 2.0、Atom、JSON Feed、网页公开声明发现、OPML 导入导出、手动与运行期 30 分钟自动刷新、HTTP 条件请求、持久化诊断和稳定去重。
- 阅读工作台：提供三栏桌面布局、安全正文与远程图片代理/缓存、未读/收藏/稍后读/归档、批量操作、递归文件夹范围、阅读位置恢复和阅读数据备份恢复。
- 信息管理：支持网页正文提取、基础与进阶检索、标签、保存搜索、可解释规则、文章修订差异和保留全部来源的近重复聚合。
- 本地优先：核心数据保存在本地 SQLite；Electron Renderer 不直接访问数据库、远程 Feed、内部服务端口、访问凭据或本机文件路径。
- 失败可诊断：抓取、解析、正文提取、检索索引和跨进程调用保留明确错误，不用模拟成功或静默降级掩盖问题。

## 当前边界

- P4 摘要、要点、解释、翻译和文章问答尚未实现，没有对应模型调用、派生数据表、HTTP 路由或可点击入口。
- P5 主题追踪、跨来源聚类、时间线、简报和告警属于后续路线，不是当前产品能力。
- CLI command core、Streamable HTTP MCP server 和五项 Agent 原子能力已经实现；Desktop 对 MCP sidecar 的生命周期管理、设置入口和产品 Skill 尚未交付。当前启动桌面应用不会自动暴露 MCP endpoint，CLI/MCP 还不是完整的桌面端到端入口。
- MCP 首版设计为仅绑定 `127.0.0.1` 且不做客户端身份认证；本机其他进程可以调用，loopback 和固定端口都不是身份认证机制。

## 文档地图

| 文档                                                                                         | 职责                                                 |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| [BLUEPRINT.md](./BLUEPRINT.md)                                                               | 产品定义、当前能力、路线阶段和完成边界的唯一准绳     |
| [ARCHITECTURE.md](./ARCHITECTURE.md)                                                         | 当前工程事实、运行时数据流、安全不变量和包演进条件   |
| [RSS 阅读器功能与 AI 扩展能力调研](./docs/research/rss-reader-features-and-ai-extensions.md) | 协议、竞品与候选能力证据；不代表当前实现或已批准路线 |
| [CONTRIBUTING.md](./CONTRIBUTING.md)                                                         | Trellis 任务、开发、文档同步、验证和提交规则         |

## 产品路线

```text
P0 工程骨架（已完成）
  → P1 可靠订阅（已完成）
  → P2 阅读工作台（已完成）
  → P3 高级信息管理（已完成）
  → P4 AI 阅读辅助（下一阶段，尚未实现）
  → P5 个人情报工作流（后续）
```

主线顺序是“可靠获取 → 高效阅读 → 长期找回 → AI 阅读辅助 → 可选个人情报”。可靠性、安全、可迁移性和失败可诊断是从 P1 起贯穿每个阶段的验收门。

## 工程组成

| 包                        | 当前职责                                                                                                | 主要技术                                             |
| ------------------------- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `@agent-collab/contracts` | HTTP、IPC、本地服务、P0-P3 业务数据与 Agent 能力的运行时契约                                            | TypeScript、Zod                                      |
| `@agent-collab/server`    | Feed 获取与解析、SQLite 持久化、阅读事实、正文、检索、标签/规则、修订、近重复聚合、媒体缓存和认证事件流 | Hono、Bun SQLite、feedsmith、parse5                  |
| `@agent-collab/desktop`   | 隔离 IPC、随包本地服务、原生文件协调、三栏阅读工作台、主题与外观、P0-P3 桌面交互                        | Electron、React、Vite、TanStack Router、Tailwind CSS |
| `@agent-collab/cli`       | Agent 命令核心、MCP client、稳定的人类/JSON 输出与退出码                                                | Bun、TypeScript、MCP SDK                             |
| `@agent-collab/mcp`       | 本机 Streamable HTTP MCP sidecar、工具协议适配、Host/Origin 防护和脱敏结构化日志                        | Hono、MCP SDK、Zod                                   |

应用包之间不直接导入私有实现；所有跨边界数据统一由 `@agent-collab/contracts` 定义。CLI 拥有命令语义，MCP 只做协议适配；两者都不直接访问 SQLite 或 Server 私有 repository。

## 环境要求

- Bun `>= 1.2.19`
- Node.js `>= 22.13.0`
- 桌面打包需要当前平台支持的 Electron 工具链

## 开始使用

安装依赖并运行完整基础质量门：

```bash
bun install --frozen-lockfile
bun run check
```

启动桌面开发环境：

```bash
bun run dev:desktop
```

Electron 主进程会构建并管理本地业务服务，开发与打包模式使用相同的 IPC、Bearer 认证和 SQLite 边界。Renderer 不持有服务端口、访问凭据或数据库路径。

启动独立开发服务：

```bash
bun run dev:server
```

开发服务默认监听 `127.0.0.1:8787`，使用 `data/agent-collab-dev.sqlite`；所有路由都经过本地 Bearer 认证。服务索引会返回当前实际挂载的 endpoint，业务能力按以下路由族组织：

- Feed discovery、Feed、Entry、Folder、OPML 和 Media；
- 阅读状态、计数、批量/范围命令、位置、基础与进阶检索；
- 阅读数据导出、零写入恢复预检和事务恢复；
- 网页正文、修订、标签、保存搜索、规则和近重复聚合；
- 供桌面静默同步使用的认证事件流。

## CLI 与 MCP

构建 CLI 后可以查看真实命令面：

```bash
bun run --filter @agent-collab/cli build
./packages/cli/bin/agent-collab.mjs --help
```

当前命令与 MCP tools 共用同一能力 registry：

| 能力                | CLI                              | MCP tool                      | 风险       |
| ------------------- | -------------------------------- | ----------------------------- | ---------- |
| 分页列出未读条目    | `reading list-unread`            | `reading_list_unread_entries` | 只读       |
| 标记单篇已读        | `reading mark-read <entry-id>`   | `reading_mark_entry_read`     | 可逆写入   |
| 标记单篇未读        | `reading mark-unread <entry-id>` | `reading_mark_entry_unread`   | 可逆写入   |
| 订阅公开 Feed       | `feed add <url>`                 | `feed_create`                 | 联网写入   |
| 预览或确认删除 Feed | `feed delete <feed-id>`          | `feed_delete`                 | 破坏性写入 |

CLI 通过 `--endpoint`、`AGENT_COLLAB_MCP_URL`、默认 `http://127.0.0.1:49051/mcp` 的优先级解析 endpoint，并支持单行 `--json` 输出。永久删除 Feed 必须使用预览返回的同一 Feed ID 和文章数显式确认。

> 集成状态：上述命令、tools、协议协商和真实业务 API 适配已有测试覆盖，但 Desktop 尚未负责启动和配置 MCP sidecar。标准桌面启动流程当前不会提供默认 endpoint。

## 常用命令

| 命令                                              | 作用                                       |
| ------------------------------------------------- | ------------------------------------------ |
| `bun run lint`                                    | 全仓 Oxlint 检查                           |
| `bun run typecheck`                               | 全工作区 TypeScript 检查                   |
| `bun run test`                                    | 构建 Server sidecar 并运行各包与仓库级测试 |
| `bun run format:check`                            | Prettier 格式检查                          |
| `bun run check:public-hygiene`                    | 公网提交身份、真实路径和敏感信息检查       |
| `bun run check`                                   | 完整基础质量门                             |
| `bun run --filter @agent-collab/cli build`        | 构建 CLI JavaScript 与声明文件             |
| `bun run --filter @agent-collab/mcp build`        | 构建 MCP sidecar 入口                      |
| `bun run --filter @agent-collab/desktop package`  | 生成当前平台 Electron 产物                 |
| `bun run --filter @agent-collab/desktop test:e2e` | 验证真实 `app.asar` 的核心桌面链路         |

## 仓库结构

```text
agent-collab/
├── packages/
│   ├── contracts/    # 跨边界运行时契约
│   ├── server/       # 本地业务服务与 SQLite
│   ├── desktop/      # Electron 桌面应用
│   ├── cli/          # 命令核心与命令行入口
│   └── mcp/          # Streamable HTTP MCP sidecar
├── scripts/          # 仓库质量与公网卫生脚本
├── tests/            # 仓库级契约测试
├── docs/research/    # 调研证据，不代表当前实现
├── .trellis/         # 任务、规范与开发记录
├── BLUEPRINT.md
├── ARCHITECTURE.md
├── CONTRIBUTING.md
└── design.md
```

## 许可证

本项目采用 [GPL-3.0-or-later](./LICENSE)。
