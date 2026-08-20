# 修复 main 差异代码审查问题

## Goal

修复 `main...HEAD` 双轴代码审查确认的 7 个问题，使 MCP、业务事件与主题边界重新满足已归档 PRD 和当前代码规范，同时保持公共协议与产品范围不扩张。

## Background

- MCP service error 当前只约束 `MCP_PORT_IN_USE/listen` 与 `MCP_INVALID_CONFIG/configuration`，其他 code/stage 矛盾组合仍可通过。
- 业务事件复用了允许 CR/LF 的 `agentRequestIdSchema`，不满足事件 identity 合同。
- `feed-summary` 当前被投影为 `contentAvailable: true`，违背 MCP PRD“不得用 summary 伪装正文”。
- MCP 三个 tool registration 分支重复同一注册骨架，属于已确认的 P3 Duplicated Code。
- Theme action 直接信任 IPC boolean，truthy 非 boolean 会错误切换主题。
- SSE parser 对相同 payload 的重复业务事件也抛错，导致 manager 中断并终止 sidecar。
- LocalServiceManager 的 ready、health、SSE ready 没有消费同一个 startup deadline，health 也没有超时信号。

## Requirements

- R1：`mcpServiceErrorSchema` 必须以 schema 表达每个 error code 允许的 stage；所有矛盾组合拒绝，现有合法 producer/consumer 保持兼容。
- R2：业务事件的 `requestId` 必须 trim 后非空且拒绝 CR/LF；通用 Agent request id 语义不因本任务全局收窄。
- R3：MCP `includeContent: true` 遇到 `feed-summary` 时必须返回正文不可用，不能返回 summary 文本；真实 feed text/html、web snapshot 与 none 行为不变。
- R4：MCP capability 注册必须由一个类型化 binding 拥有 input schema、output schema 和 executor 差异，公共 registry、tool 名称、modern/legacy 协议和结果格式不变。
- R5：Theme action 必须运行时解析每个 IPC boolean，包括 apply、toggle 和持久化失败补偿；非法值显式失败且不写 localStorage 或 DOM。
- R6：SSE parser 必须忽略 eventId、sequence、payload 全部相同的重复业务事件；相同 ID 但 payload 不同、相同 sequence 不同 ID、重复 ready 仍显式失败。
- R7：sidecar-ready、health、SSE-ready 必须消费同一个单调 startup deadline。health 和 SSE 请求到期必须 abort；总启动耗时不得重新获得完整 timeout 预算。

## Acceptance Criteria

- [x] AC1：每个 MCP service error code 的合法 stage 通过，非法 code/stage 组合逐表拒绝。
- [x] AC2：两类业务事件 requestId 含 CR 或 LF 时 contracts parse 失败，正常 requestId 保持通过。
- [x] AC3：只有 feed summary 的 Entry 返回 `contentAvailable: false` 且不泄露 summary；真实正文投影回归通过。
- [x] AC4：三个 MCP tools 在现代和 legacy 协议下继续 discover/list/call 成功，注册实现不再复制三段骨架。
- [x] AC5：Theme IPC 返回非 boolean 时 action reject；存储、`.dark` 与 `color-scheme` 保持最后确认状态。
- [x] AC6：完全相同的重复业务事件产出空增量且不改变 sequence；冲突 duplicate 与重复 ready 仍失败。
- [x] AC7：health hang 或 ready/SSE 分段延迟时在同一 startup deadline 内失败并清理精确 sidecar；正常启动不回归。
- [x] AC8：相关包聚焦测试/typecheck、`bun run check`、residue 与 `git diff --check` 通过。

## Out of Scope

- MCP Settings、CLI、Skill、配置持久化和 Electron MCP sidecar 生命周期等父级路线图能力。
- 自动重连、heartbeat、事件持久表、历史事件重放或放宽 SSE 严格解析。
- 新主题模式、视觉重设计或外观偏好的其他功能。
- 新增 Agent tools 或改变现有公共 tool 名称、输入、输出和风险元数据。
