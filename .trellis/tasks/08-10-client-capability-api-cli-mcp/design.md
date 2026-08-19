# 客户端能力 API、CLI 与 MCP 接入设计

## 1. 设计职责

本文件规定首版 Agent 能力闭环的共享架构、跨进程契约、生命周期、配置事务、协议兼容、日志、安全边界和子任务依赖。父任务只负责冻结这些跨交付约束与最终集成门，不作为宽泛实现目标；每个实际交付仍需在对应子任务中完成独立 grill、测试切片和实现检查。

首版只验证以下真实闭环：

```text
list unread metadata/content-on-demand
  → mark one Entry read
  → list again and verify removal/count change
  → mark the same Entry unread
  → list again and verify restoration/count recovery
```

## 2. 总体架构

```text
External MCP client                         agent-collab CLI
        │                                  (official MCP client)
        └──────── Streamable HTTP ───────────────┘
                              │
                              ▼
                 @agent-collab/mcp sidecar
          modern 2026-07-28 + legacy 2025 stateless
          Host/Origin validation · 3 tools · JSON logs
                              │
                 authenticated loopback HTTP
                              │
                              ▼
                 existing @agent-collab/server
            route → service → repository → SQLite

Electron main
  ├─ starts existing business sidecar and keeps LOCAL_API_TOKEN private
  ├─ starts/stops the MCP sidecar after business sidecar ready
  ├─ owns MCP config store and lifecycle state machine
  ├─ exposes typed MCP settings/status IPC only
  └─ pipes MCP stdout/stderr into the existing desktop process logs

Renderer
  ├─ Settings > Advanced > MCP service control plane
  └─ fixed sidebar MCP status entry → Advanced/MCP settings
```

不新增第二套公共 REST Agent API。“公共能力/API”指稳定的能力 schema、registry、执行语义、MCP tools 与 CLI 映射。MVP 唯一对外网络入口是 `http://127.0.0.1:<port>/mcp`。

## 3. 包与进程职责

| 所有者 | 职责 |
| --- | --- |
| `@agent-collab/contracts` | 统一拥有 MCP 配置、状态、失败和 sidecar 事件 schema，以及 Agent 能力请求、结果、错误 schema、稳定 registry 元数据和风险等级 |
| `@agent-collab/server` | 保留现有经过认证的 Reading/Content HTTP API、服务状态迁移、事务、计数与正文事实；不依赖 MCP |
| 新增 `@agent-collab/mcp` | 拥有官方 MCP SDK server 入口、tool 注册、协议错误映射、结构化日志与 sidecar 生命周期；进程内调用 CLI command core，不拥有业务 client/Reading handler |
| Electron main | 拥有最后成功配置文件、MCP 进程生命周期、业务 sidecar 连接交接、退出顺序与类型化 IPC 协调器 |
| Desktop Renderer | 拥有配置候选 UI、真实状态轮询、左栏呈现和导航；不得接收内部 token、数据库路径或子进程环境变量 |
| `@agent-collab/cli` | 拥有唯一 command registry/core、内部业务 client/Reading handlers、命令解析、endpoint 解析、官方 MCP client、人类/JSON 格式化与进程退出码；binary 不接触业务 token |
| 产品 Skill | 只组合三个已发布 tool/命令，并通过真实回读验证每次写入 |

`@agent-collab/mcp` 可以依赖 CLI 的无顶层 IO command-core subpath、contracts 与官方 MCP/Hono 包，但不得导入 server repository、server 私有模块、Desktop IPC 或 Renderer action。CLI 不得依赖 workspace MCP package；用户 binary 只使用官方 MCP client。Server 与 Desktop 也不得导入 MCP 私有实现。

## 4. 共享契约与 registry

### 4.1 MCP 配置与生命周期

Contracts 新增与下列结构等价的严格、带版本 schema：

```ts
type McpServiceConfigV1 = {
  version: 1;
  enabled: boolean;
  port: number; // integer 1024..65535
};

type McpServiceStatus =
  | { status: 'disabled' }
  | { status: 'starting' }
  | { status: 'restarting' }
  | { status: 'ready'; endpoint: string }
  | { status: 'failed'; error: McpServiceError }
  | { status: 'interrupted'; error: McpServiceError };

type McpServiceError = {
  code: string;
  stage: 'configuration' | 'resolve-executable' | 'spawn' | 'dependency' | 'listen' | 'startup' | 'runtime' | 'shutdown' | 'persist';
  message: string;
  exitCode: number | null;
};
```

状态由 schema 而非 UI 文案定义。稳定错误码至少包括 `MCP_INVALID_CONFIG`、`MCP_PORT_IN_USE`、`MCP_SIDECAR_MISSING`、`MCP_DEPENDENCY_UNAVAILABLE`、`MCP_STARTUP_TIMEOUT`、`MCP_RUNTIME_INTERRUPTED`、`MCP_STOP_TIMEOUT`、`MCP_CONFIG_READ_FAILED` 与 `MCP_CONFIG_WRITE_FAILED`。

MCP sidecar 使用独立的 ready/failure 事件，不复用业务 `sidecarReadyEventSchema`。ready 事件将 host 固定为 `127.0.0.1`，并报告配置端口、pid、服务名称/版本和事件协议版本。监听冲突时，进程退出前必须输出带 `MCP_PORT_IN_USE` 的类型化失败事件。

### 4.2 Agent 能力 registry

Registry 以确定顺序只包含三个 descriptor：

| 能力 ID | MCP tool | CLI 命令 | 风险 |
| --- | --- | --- | --- |
| `reading.list_unread_entries` | `reading_list_unread_entries` | `reading list-unread` | `read` |
| `reading.mark_entry_read` | `reading_mark_entry_read` | `reading mark-read <entry-id>` | `reversible-write` |
| `reading.mark_entry_unread` | `reading_mark_entry_unread` | `reading mark-unread <entry-id>` | `reversible-write` |

每个 descriptor 引用共享 Zod 输入/输出 schema，并拥有自己的说明与风险等级。MCP tool 注册、CLI help 与 Skill 映射必须从该 registry 或紧邻的类型化映射派生，不得维护互相独立的清单。

### 4.3 未读查询投影

输入：

```ts
{
  limit?: number;          // existing 1..100 contract, default 50
  cursor?: string;
  includeContent?: boolean; // default false
}
```

默认结果只从现有 `ReadingEntry` 投影以下字段：

- Entry id、feed/source id、标题、作者和发布时间；
- 闭环验证所需的已确认阅读状态；
- 分页 `nextCursor`；
- 当前五类 Reading counts。

即使现有 ReadingEntry 包含 summary、feed HTML 与 feed text，默认投影也必须明确排除这些字段。

当 `includeContent: true` 时，每项增加一个可辨识联合类型的正文结果：

```ts
type AgentEntryContent =
  | { contentAvailable: false; source: 'none' }
  | {
      contentAvailable: true;
      source: 'web-snapshot' | 'feed-html' | 'feed-text' | 'feed-summary';
      contentHtml: string | null;
      contentText: string | null;
    };
```

执行器读取现有正文详情 endpoint，绝不调用正文抽取 endpoint。`source: none` 必须保持不可用，不得把 summary 提升为其他来源；查询过程不产生网络抓取或正文快照写入。

### 4.4 写入结果

两个写入 tool 都只接受严格的 `{ entryId: string }`。适配器调用现有单 Entry command endpoint，并使用该 tool 固定拥有的 command。成功结果返回业务响应中已确认的 `EntryReadingState` 与当前 counts。重复调用同一 tool 必须保留现有 repository 的幂等语义（已读使用 `COALESCE`，未读写入 `NULL`），不得虚构业务响应没有提供的 `affected` 值。

### 4.5 错误信封

Tool 成功与失败均暴露共享、严格的结构化结果。`INVALID_REQUEST`、`ENTRY_NOT_FOUND` 等业务错误码保持稳定。适配器从公共错误与日志消息中移除目标 id、文章数据、内部 URL、路径和内部 token。MCP 失败设置 `isError: true`，并在 `structuredContent` 中包含机器可读错误信封；文本内容只是同一已校验结果的紧凑呈现，不是第二套语义格式。

## 5. MCP sidecar 设计

### 5.1 运行时配置

MCP 进程只接收 Electron 传入的以下严格子进程环境变量：

- 固定 host `127.0.0.1`；
- 已配置的 MCP 端口；
- 现有业务 sidecar base URL；
- 现有内部 `LOCAL_API_TOKEN`；
- production 模式与服务版本。

内部 URL/token 不得进入 argv、ready 事件、Renderer IPC、MCP tool 结果或日志。配置缺失或非法时，进程必须输出类型化失败事件并退出，不提供开发服务 fallback。

### 5.2 协议服务

使用官方 TypeScript SDK v2 包（`@modelcontextprotocol/server`、`@modelcontextprotocol/hono` 或等价 Web Standard 适配器）。同一个 handler 支持：

- 现代 `2026-07-28` `server/discover` 与逐请求 tool 调用；
- 无状态 legacy `2025-11-25` initialize/tools 兼容；
- 不提供 legacy HTTP+SSE endpoint、stdio gateway、resources、prompts、sampling、roots、logging 协议子系统或 session store。

Tool 清单顺序确定。三个 tool 具有严格输入/输出 schema，不保存隐藏的逐客户端状态。

### 5.3 Host 与 Origin 校验

只绑定 `127.0.0.1`，并使用 SDK 的 localhost Host/Origin 防护：

- 接受合法 loopback Host；
- 接受原生客户端不携带 Origin；
- 接受存在、可解析且为 loopback 的 Origin；
- malformed、opaque `null` 或非 loopback Origin 返回 403；
- 配置解析直接拒绝绑定 `0.0.0.0`、`::` 或 LAN 地址。

端口不是认证机制。UI、CLI help 和连接信息必须说明：以同一本地用户运行的其他进程可以调用该服务。

### 5.4 业务 API 调用

CLI command core 使用单一内部 HTTP client；MCP sidecar 只通过依赖注入调用 CLI handler。该 client 满足：

- 只向业务 sidecar 注入现有 Bearer token；
- 使用 `@agent-collab/contracts` 校验每个响应；
- 保留 request id，用于公共错误与日志关联；
- 明确拒绝非 JSON 或 malformed 成功响应；
- 从不直接访问 SQLite，也不导入 repository；
- 调用失败后绝不返回伪造的缓存或空成功结果。

未读列表会发起一次真实未读分页请求和一次真实 counts 请求。请求正文时，还会对每个返回 Entry 发起真实、只读的正文详情请求。正文详情错误不得静默转换成“无正文”；tool 必须返回已校验的失败。只有真实的 `effectiveContent.source === 'none'` 才映射为 `contentAvailable: false`。

## 6. Electron 生命周期与配置

### 6.1 启动顺序

```text
app ready
  → construct business LocalServiceManager and MCP manager
  → create window so starting states are visible
  → await business sidecar ready
  → load last-success MCP config (or explicit first-run default)
  → if disabled: publish disabled
  → if enabled: spawn MCP sidecar with internal business connection
  → parse typed ready/failure event
  → ready only after the MCP listener has bound 127.0.0.1:<port>
```

持久化配置损坏或不可读时必须进入明确的配置失败，不得 fallback 到默认值。首次运行缺少配置文件时，使用已声明的默认值 `{ version: 1, enabled: true, port: 49051 }`。

### 6.2 私有业务连接交接

扩展仅限 main 进程使用的 LocalServiceManager 边界，使 Electron 能在业务服务 ready 后取得子进程连接快照。该方法与类型始终留在 Desktop main 代码内，不加入 Renderer IPC 或公共 contracts。快照中的 base URL 与现有 token 只用于启动 MCP 子进程。

### 6.3 状态机与竞态控制

Manager 串行化生命周期操作，并为每个子进程关联单调递增的 generation。只有事件仍属于当前 generation 时，exit/ready 事件才能更新状态。apply/quit 期间的预期停止不得发布 `interrupted`；旧进程迟到的 exit 也不得覆盖新进程的 `ready`。

```text
boot enabled:  starting → ready | failed
boot disabled: disabled
manual apply from enabled: restarting → ready | failed
manual start from disabled: starting → ready | failed
manual disable: stopping internally → disabled (no public stopping state in MVP)
unexpected ready-child exit: ready → interrupted
interrupted: stays interrupted until explicit apply/restart
quit: expected stop, no restart
```

进程崩溃后不自动重启，也不设置隐藏的重试次数或退避循环。

### 6.4 事务式配置提交

在 Electron `userData` 下持久化严格、带版本的配置，写入流程使用临时文件写入、同步、关闭与重命名。配置存储只拥有最后一次成功配置。

提交算法：

1. 改变进程前先解析候选配置。
2. 端口非法时返回 `MCP_INVALID_CONFIG`，保留当前进程与已保存配置。
3. 候选配置为启用时，将旧子进程作为预期停止关闭，再启动候选进程并等待类型化 ready。
4. 只有进入 ready 后，才原子持久化候选配置并返回已保存 snapshot。
5. 启动失败时保持 `failed`，在当前设置页会话中保留 Renderer 候选值，不恢复旧服务，也不覆盖最后成功配置文件。
6. 应用后续启动时加载最后成功配置文件。
7. 停用时先成功停止 sidecar，再原子持久化 `enabled: false` 并发布 `disabled`。

如果候选服务进入 `ready` 后配置持久化失败，Electron 必须停止该候选 sidecar，进入 `failed` 并报告 `MCP_CONFIG_WRITE_FAILED`；不得自动恢复旧服务，不得覆盖最后成功配置，也不得把仍在运行但未持久化的候选服务报告为成功。当前设置页保留候选值，应用下次启动仍只加载最后成功配置。

### 6.5 退出顺序

Electron `before-quit` 执行一次协调关闭：先停止 MCP sidecar，避免新的 tool 请求进入业务 API；再停止业务 sidecar；最后退出。超时或失败必须记录日志并明确退出，不得有意留下子进程。

## 7. Settings、左栏与 IPC

新增 `mcp` IPC 分组，提供与下列语义等价的严格 action：

- `getSnapshot()` → 最后成功配置、计算后的 endpoint 与真实生命周期状态；
- `applyConfig(candidate)` → 等待停止、启动、持久化并返回已校验结果；
- 如果提交同一候选配置已经覆盖重启，则 `restart()` 不新增另一套公共语义。

Settings action 再次解析 IPC 结果。Renderer 永远看不到内部 token 或进程路径。

Settings“高级”分区用一个 MCP 服务卡片替换当前占位内容：

- 启用开关；
- 状态与最近错误；
- 当前已保存 endpoint；
- 可编辑端口；
- 持续展示的无认证风险提示；
- 一个“保存并重启 MCP 服务”按钮；
- apply 请求进行期间的禁用/pending 状态；
- 启动失败后仍显示候选值，只有成功后才显示“已保存”。

使用类型化 Settings route search，例如 `section=advanced&panel=mcp`。普通齿轮入口可继续打开默认 Settings 分区；点击独立的 MCP 左栏状态入口时，直接打开高级 MCP 面板。

主界面左栏独立于现有业务状态轮询 MCP snapshot。固定底部区域变成紧凑的两行结构：可点击的 MCP 状态行位于现有头像/数据库/业务状态/设置行上方。它不替换 `ServiceStatusBadge`，也不使用 MCP 状态阻断 RSS UI。

状态文案固定如下：

| 状态 | 文案 |
| --- | --- |
| `disabled` | 未启用 |
| `starting` | 启动中 |
| `ready` | 已就绪 |
| `restarting` | 重启中 |
| `failed` | 启动失败 |
| `interrupted` | 服务中断 |

“已就绪”只表示监听器 ready，绝不表示“已有客户端连接”。

## 8. CLI 设计

### 8.1 连接

CLI 依赖官方 `@modelcontextprotocol/client` v2 包。Endpoint 优先级如下：

```text
--endpoint
  > AGENT_COLLAB_MCP_URL
  > http://127.0.0.1:49051/mcp
```

CLI 使用 `versionNegotiation: { mode: 'auto' }`，不自行实现 JSON-RPC 或 fallback。CLI 不提供 token option/env/config，不扫描端口，也不启动隐藏服务。

### 8.2 命令

```text
agent-collab reading list-unread [--limit N] [--cursor CURSOR] [--include-content] [--json]
agent-collab reading mark-read <entry-id> [--json]
agent-collab reading mark-unread <entry-id> [--json]
```

面向 Agent 的 Skill 示例始终使用 `--json`。未提供 `--json` 时，可从同一个已解析结果渲染简洁的人类可读输出。Help 只包含已实现命令与 localhost 无认证警告。

### 8.3 退出码

使用一组数量有限、已记录且稳定的退出码：

| 退出码 | 含义 |
| --- | --- |
| `0` | 已校验的 tool 成功结果 |
| `2` | CLI 用法或输入校验失败 |
| `3` | endpoint 不可用、MCP 已停用、协商失败或协议失败 |
| `4` | MCP tool 返回已校验的业务失败 |
| `1` | 非预期 CLI 内部失败 |

JSON 成功结果写入 stdout。JSON/人类可读错误携带稳定错误码并写入 stderr，不含原始 payload/path。可测试核心返回退出码，不直接调用 `process.exit()`。

## 9. 结构化日志

MCP sidecar 每行写入一个 JSON 事件：info/warn 写入 stdout，error 写入 stderr。生命周期/tool 事件必须包含：

- `timestamp`、`level`、`scope`、`event`；
- 请求范围内的 `requestId`；
- `callerKind: cli | mcp`，只依据官方 CLI 自报的客户端身份与其他客户端进行区分；
- capability/tool id；
- 已知时记录协议时代；
- 结果或稳定错误码；
- 毫秒级耗时；
- 生命周期失败时的子进程退出码、signal 与 stage。

绝不记录原始请求/响应 body、tool 参数、Entry id/标题/正文、URL、数据库/配置路径、内部 token 或子进程环境变量。错误日志使用稳定错误码与脱敏的操作消息，不序列化任意 Error 对象。

Electron 在启动期间解析 ready/failure 事件，随后将剩余 stdout/stderr 转发到自身进程流。本任务不引入审计表、日志查看器或长期保留契约。

## 10. 测试策略与 mock 边界

| 切片 | 真实边界 | 允许替代 |
| --- | --- | --- |
| contracts/registry | 真实 Zod 解析与确定顺序的 registry | 无 |
| MCP modern/legacy | 真实 loopback HTTP 与官方 SDK client/server | 只允许受控客户端身份 |
| Reading 闭环 | 真实 Hono 业务 API、认证请求与临时 SQLite | 受控 fixture 数据；不 mock repository |
| includeContent | 真实 content repository/详情 endpoint | 受控的已持久化 feed/snapshot 事实；由于抽取不得发生，不允许 fetch/extraction mock |
| MCP 日志 | 真实 sidecar stdout/stderr | 可捕获 stream；不得用 logger fake 声称事件已写入 |
| manager 生命周期 | 真实子进程、ready/failure 行、PID 与 socket | 专用可执行 fixture 可以强制退出阶段，但不得返回伪造的业务成功 |
| 配置事务 | 真实临时配置文件、真实占用/空闲端口与重新打开 | 只替换为临时目录 |
| CLI | 构建后的 CLI binary 连接真实 MCP endpoint | parser 单元测试可注入 IO |
| Desktop 可见流程 | 打包后的 Electron `app.asar`、真实 MCP 子进程、真实设置/左栏状态 | 受控数据目录与 loopback fixture |
| Skill | 真实 CLI/MCP 闭环与最终回读验证 | 成功路径不允许替代；文档示例不作为执行证据 |

必需负向测试包括：非法端口、端口占用、错误 Host/Origin、malformed MCP 输入、Entry 不存在、非法 cursor、业务 sidecar 不可用、malformed 内部 HTTP 成功响应、正文不可用、正文详情失败、无隐式抽取、重复 mark-read/unread 幂等、旧子进程迟到退出、崩溃后不自动重启、配置持久化失败和退出清理。

## 11. 兼容、迁移与回滚

- 配置文件是新增且带版本的，不需要 SQLite migration。
- 文件不存在表示使用已声明的首次运行默认值。现有内容非法时明确失败，只能通过显式提交合法配置替换。
- MCP 为 disabled/failed 时，不改变业务 sidecar、Reading 数据或现有 Desktop 功能。
- 移除 MCP 子进程或回滚 Desktop 编排后，现有业务 sidecar 与数据库契约保持不变，不需要反向迁移用户数据。
- 官方 SDK v2 同时服务现代与 2025 无状态 legacy 客户端，明确不提供旧 HTTP+SSE 与 stdio。
- 根目录用户维护的 `design.md` 保持不变。

## 12. 计划子任务与依赖

| 子任务 | 负责范围 | 显式依赖 |
| --- | --- | --- |
| 1. 公共 Agent 契约与 MCP tool 核心 | contracts、registry、新 MCP 包、投影、官方协议、内部 HTTP 适配器、日志、真实闭环协议测试 | 无；所有其他子任务的基础 |
| 2. Desktop MCP sidecar 生命周期与配置 | build/package resources、LocalService 连接交接、MCP manager、最后成功配置存储、IPC、退出顺序 | 依赖子任务 1 的 contracts、事件与已构建 MCP 入口 |
| 3. CLI command core、binary 与 MCP adapter 重构 | CLI-owned command registry/business handlers、官方 MCP client、endpoint/三个命令/输出/退出码；MCP 进程内调用 CLI handler并删除重复 executor | 依赖子任务 1 的稳定 schema/协议与子任务 6 的事件回归；不依赖 MCP lifecycle UI |
| 4. MCP Settings 与左栏状态 | Advanced 卡片、route search、轮询/action、两行 footer 状态/导航、可见失败状态 | 依赖子任务 2 的 IPC、生命周期与配置契约 |
| 5. Agent Skill 与集成闭环 | 可复用 Skill 指令、CLI/MCP 映射、完整打包验证与最终集成检查 | 依赖子任务 1–4 与子任务 6 的桌面一致性闭环 |
| 6. 本地业务事件与桌面静默同步 | versioned Reading 领域事件、认证业务 SSE、Electron main 私有订阅、固定 IPC 与 Renderer 静默事实协调 | 依赖子任务 1 的真实认证业务 API、request id 与 MCP 写入闭环；不依赖 MCP lifecycle UI |

每个子任务启动前，必须在自己的 PRD/implement 文件中重复说明依赖；仅靠任务树位置不算依赖声明。
