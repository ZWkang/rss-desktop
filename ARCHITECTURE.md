# Agent Collab 架构

## 1. 目标与当前状态

Agent Collab 的长期目标，是让人类成员与多个本机 Agent 在同一团队空间内共享任务事实、实时进度、人工决策和可审计结果。

当前处于 **P0 仓库骨架**：四个包、工具链、桌面 IPC、HTTP 基础层、SQLite 迁移机制和开发工作流已经接通；身份、协作领域、Agent 执行和实时网络协议仍属于后续阶段。

架构遵循两条原则：

1. 只为真实行为建立代码边界，不提前创建空包。
2. 路线图说明未来依赖，但不作为当前实现证明。

## 2. 当前仓库拓扑

```text
@agent-collab/contracts
        ▲          ▲
        │          │
@agent-collab/server   @agent-collab/desktop

@agent-collab/cli      当前保持独立
```

| 包          | 拥有的事实                                              | 不拥有的事实                              |
| ----------- | ------------------------------------------------------- | ----------------------------------------- |
| `contracts` | 跨进程 schema、由 schema 推导的类型                     | 数据库、网络监听、Electron 对象           |
| `server`    | HTTP 生命周期、配置、日志、错误、健康状态、迁移基础设施 | 桌面实现、本机 Agent 进程、未来 Provider  |
| `desktop`   | Electron 生命周期、隔离桥、原生能力、React 控制台       | 中心服务内部模块、数据库、Agent CLI 细节  |
| `cli`       | 参数入口、输出和退出码                                  | 尚未实现的登录、Runtime、Agent 或任务行为 |

依赖方向只有应用包指向 `contracts`。应用包之间不直接导入私有模块；未来跨进程交互必须经公开契约和明确传输层。

## 3. 当前运行链路

### 3.1 Electron 本地 IPC

```text
React Renderer
  → IPCManager 创建 MessageChannel
  → window.postMessage
  → preload 校验 source、origin、channel、port
  → ipcRenderer 转交 MessagePort
  → Electron main 的 oRPC handler
  → app / theme / window / shell 原生能力
```

安全基线：

- `contextIsolation: true`
- `nodeIntegration: false`
- `sandbox: true`
- 外部链接只能由主进程调用系统浏览器
- 打包后的不透明文件 origin 有显式校验，不使用通配 origin

这里的 oRPC 只服务于同一台机器上的 main 与 renderer，不等同于未来中心控制面的网络协议。

### 3.2 HTTP 服务

```text
HTTP 请求
  → request ID / context
  → 结构化请求日志
  → Hono route
  → 共享响应契约
  → JSON 成功结果或显式错误
```

当前只有服务索引、API 索引、健康检查和结构化 404。不存在协作业务路由。

### 3.3 SQLite 迁移

```text
DATABASE_PATH
  → 创建父目录并打开真实 SQLite
  → 开启 foreign_keys
  → 创建 schema_migrations
  → 在事务中幂等记录迁移
```

当前没有协作领域表。这个 SQLite 层只证明本地迁移机制成立，不代表未来生产控制面的数据库选型已经确定。

## 4. 长期平台拓扑

```text
Electron Desktop ─┐
Future Web ───────┼── HTTP 命令/查询 + WebSocket 事件 ── Central Control Plane
Local Runtime ────┘                                      │
       │                                                   ├─ 身份与权限
       ├─ Provider Adapter                                 ├─ 任务事实与审计
       ├─ Agent CLI Process                                ├─ 节点发现
       └─ Local Workspace / Artifacts                      └─ 事件持久化

可选 P2P：Runtime ↔ Runtime，或 Runtime ↔ Client
```

### 4.1 中心控制面

中心控制面是团队事实来源，负责：

- 身份、组织、成员、节点和权限。
- 任务状态、租约、人工决策、审计和事件持久化。
- 节点发现、在线状态与控制命令。
- HTTP 命令与历史查询，WebSocket 实时事件分发。

即使未来加入 P2P，P2P 也不能单独决定任务最终状态。

### 4.2 本机 Runtime

本机 Runtime 拥有真实执行边界，负责：

- 注册、心跳、能力声明和任务领取。
- 启动、监控、取消与回收真实 Agent CLI 进程。
- 管理本地工作区、产物和需要用户授权的敏感操作。
- 通过 Provider Adapter 把不同 Agent 的流式输出归一化为平台事件。

桌面应用不直接承担长期 daemon 职责；独立 Runtime 在生命周期契约确定后再创建。

### 4.3 传输协议

- HTTP：命令提交、配置修改、历史与审计查询。
- WebSocket：执行日志、状态变化、权限请求和人工补充指令等实时事件。
- P2P：仅在隐私、大文件或高吞吐场景有证据时加入，必须可授权、可撤销、可恢复。

## 5. 后续包的创建条件

| 候选包                     | 创建条件                                | 第一条必须通过的真实行为                   |
| -------------------------- | --------------------------------------- | ------------------------------------------ |
| `@agent-collab/domain`     | 团队、成员、Agent、任务模型完成独立规划 | 非法状态迁移被拒绝，并产生稳定领域事件     |
| `@agent-collab/runtime`    | daemon 生命周期与控制面协议确定         | 真实进程完成注册、心跳、领取和状态上报     |
| `@agent-collab/provider-*` | 首发 Provider 确定                      | 启动真实 CLI，流式返回、取消与错误均可观察 |
| `@agent-collab/web`        | HTTP 与 WebSocket 契约稳定              | 浏览器登录后读取与桌面一致的任务事实       |
| `@agent-collab/p2p`        | 中心转发无法满足的具体场景成立          | 授权节点建立可撤销直连，断线不破坏中心事实 |

在这些条件出现前，不创建空包、占位接口或固定成功实现。

## 6. 演进路线

| 阶段                    | 状态       | 交付范围                                                                  | 前置依赖                  |
| ----------------------- | ---------- | ------------------------------------------------------------------------- | ------------------------- |
| P0 仓库骨架             | 当前已实现 | 四包、工具链、Trellis、真实 smoke、架构文档                               | 无                        |
| P1 协作领域与身份       | 后续       | 团队、成员、Agent、任务模型，认证、RBAC、审计基础                         | P0；生产存储决策          |
| P2 本机 Runtime         | 后续       | daemon 注册、心跳、能力声明、claim/lease、进程生命周期                    | P1 的身份与任务契约       |
| P3 Provider 与实时 HITL | 后续       | 首发 Provider、WebSocket 事件、权限请求、补充指令、暂停、取消、重试、验收 | P2；实时事件模型          |
| P4 多 Agent 编排        | 后续       | Squad、Leader/Worker、拆分与汇总、并发、幂等、失败恢复                    | P3 单 Agent 生命周期稳定  |
| P5 自动化与 Skill       | 后续       | Cron、Webhook Bot、Skill 打包、版本、安装、来源追踪与共享                 | P4；权限与审计稳定        |
| P6 Web、P2P 与生产化    | 后续       | Web 控制台、可选直连、断线恢复、可观测性、安全加固与扩容                  | P3 稳定契约；真实跨端需求 |

### 6.1 横向能力要求

从 P1 起，每个阶段都必须同时处理：

- 权限最小化、密钥隔离和敏感操作人工确认。
- 事件可追踪、任务可恢复、命令幂等和失败显式暴露。
- 日志、指标、链路、Agent 成本与产物来源可观察。
- 版本化契约与兼容策略，避免桌面、Runtime 和 Web 各自解释同一字段。

## 7. 测试边界

- 契约：合法与非法输入都由 Zod 测试覆盖。
- 服务：Hono 进程内请求之外，还要有真实监听端口 smoke。
- 数据库：使用真实临时 SQLite 文件验证目录、外键与迁移幂等。
- CLI：同时验证纯 IO 边界、构建产物和真实 bin 退出码。
- 桌面：单元测试不能替代 package 后的真实 Electron IPC E2E。
- 外部能力：未来 Provider 与 Runtime 测试必须运行真实进程；不能用模拟成功作为验收结论。

## 8. 架构不变量

1. 中心控制面持有团队任务事实；本机 Runtime 持有执行权限。
2. 所有跨边界数据先有运行时契约，再有消费者。
3. 未实现能力不出现在帮助、端点或可点击入口中。
4. 失败保持可见，不以静默降级换取表面通过。
5. 每个新包由第一条真实公共行为触发，而不是由路线图名称触发。
