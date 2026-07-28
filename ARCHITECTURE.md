# RSS 阅读器架构

## 1. 目标与当前状态

本仓库的产品方向是本地优先的 RSS 阅读与信息整理工作台。目标架构围绕 Feed 获取、内容标准化、文章存储、阅读状态、搜索和可选 AI 派生内容展开。

**P0 至 P3 已经完成，P4 AI 阅读辅助是尚未实现的下一阶段。** Electron 主进程自动管理随包 Bun runtime 与服务入口，Renderer 经 IPC 调用本地 HTTP 服务；当前链路已经覆盖可靠订阅、阅读工作台、网页正文提取、进阶检索、标签、保存搜索与规则、修订追踪和近重复聚合。保存搜索、标签和规则等设置页管理入口当前暂不展示，但对应 contracts、HTTP、IPC、SQLite 与测试仍然存在；首页全局搜索和其他 P3 生产入口保持挂载。

架构遵循三条原则：

1. 只为真实行为建立代码边界，不提前创建空包。
2. 原始来源、用户状态和 AI 派生数据保持可区分。
3. 路线图说明未来依赖，但不作为当前实现证明。

产品范围和阶段定义见 [BLUEPRINT.md](./BLUEPRINT.md)。

## 2. 当前仓库拓扑

```text
@agent-collab/contracts
        ▲          ▲
        │          │
@agent-collab/server   @agent-collab/desktop

@agent-collab/cli      当前保持独立
```

| 包          | 当前拥有的事实                                                                                                                                                              | 尚未承载的路线图职责                               |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `contracts` | Feed/Entry、Discovery、Folder/OPML、阅读状态与位置、基础/进阶检索、网页正文、标签、保存搜索与规则、修订、近重复、媒体、HTTP/IPC 结果、稳定错误和本地服务生命周期 schema     | P4 单篇 AI 阅读结果与模型调用契约                  |
| `server`    | HTTP 生命周期、安全获取、订阅/OPML/调度/条件请求/诊断、SQLite migration `001..015`、阅读事实、正文提取、基础/进阶检索、标签、保存搜索与规则、修订、近重复以及媒体代理/缓存  | P4 单篇 AI 阅读任务与派生记录                      |
| `desktop`   | Electron 生命周期、隔离桥、sidecar、订阅/OPML、三栏阅读、阅读状态与位置、文件夹编辑、全局进阶检索、网页正文、标签、规则、修订和近重复边界；部分 P3 设置管理入口当前暂不展示 | P4 单篇摘要、解释、翻译和文章问答界面              |
| `cli`       | 帮助、版本、参数错误、输出和退出码                                                                                                                                          | 尚无 OPML 或其他业务命令；真实命令需求出现后再接入 |

依赖方向只有应用包指向 `contracts`。应用包之间不直接导入私有模块；跨进程交互必须先有公开运行时契约和明确传输层。

包名、二进制名和桌面 `productName` 仍保留现有 `Agent Collab` 工程标识。代码级重命名需要独立迁移任务，不与产品能力演进混在一起。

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
  → Feed action → local-service client → loopback HTTP
```

安全基线：

- `contextIsolation: true`
- `nodeIntegration: false`
- `sandbox: true`
- 外部链接只能由主进程调用系统浏览器
- 打包后的不透明文件 origin 有显式校验，不使用通配 origin

除 Feed、OPML 与媒体外，当前 IPC 还承载阅读状态/位置/备份恢复、基础与进阶检索、网页正文、标签、保存搜索与规则、修订历史和近重复聚合。Renderer 只接收共享契约解析后的业务数据，不知道服务端口、每次启动的访问凭据、数据库路径、OPML 文件路径、模型资源路径或源文档。

### 3.2 HTTP 服务

```text
HTTP 请求
  → request ID / context
  → 结构化请求日志
  → Hono route
  → 共享响应契约
  → JSON 成功结果或显式错误
```

当前除服务索引、API 索引、健康检查和结构化 404 外，还提供：

- Feed discovery、Feed/Entry、Folder、OPML、Media 与阅读数据备份恢复路由；
- 阅读状态、计数、批量/范围命令、正文/时间线位置和基础搜索路由；
- 网页正文 `GET/POST`、修订列表/详情、标签与 Feed 默认标签路由；
- 进阶检索 query/status/rebuild、保存搜索、规则预览/应用/审计，以及近重复 list/status/rebuild 路由。

这些本地业务路由由每次应用启动生成的 bearer token 保护；P4 AI 路由不存在。

### 3.3 SQLite 迁移

```text
DATABASE_PATH
  → 创建父目录并打开真实 SQLite
  → 开启 foreign_keys
  → 创建 schema_migrations
  → 在事务中幂等记录迁移
```

当前 migration `001..015` 已建立 Feed/Entry/Folder、抓取诊断、阅读状态与集合、文件夹编辑、阅读位置、基础搜索投影、修订、网页正文、标签、进阶检索 generation、保存搜索与规则，以及近重复聚合。原始 Entry、用户阅读事实和 P3 派生数据保持独立；P4 AI 派生数据表尚未建立。

## 4. 当前与目标逻辑数据流

P0 至 P3 数据流已经接通：

```text
Feed URL / Website URL / OPML
              │
              ▼
 Discovery / preview / user confirmation
              │
              ▼
  Subscription + SQLite folder assignment
              │
              ▼
 Manual refresh / 30-minute runtime scheduler
              │
              ▼
 Conditional HTTP fetch ─────→ persisted diagnostics
              │
              ▼
 RSS / Atom / JSON Feed parser
              │
              ▼
 Normalize identity / content / dates
              │
              ▼
 Deduplicate → SQLite Feed / Entry archive
              │
              ▼
 Three-pane reader → sanitizer → media proxy/cache
              │
              ├─→ read state / collection / later / archive / batch / positions
              │
              └─→ revision + web content + tags + advanced search
                         + saved searches/rules + duplicate groups

当前界面边界：全局检索、正文、修订与近重复保持挂载；
保存搜索、标签和规则等设置页管理入口暂不展示，但底层能力保留。
后续调度优化：WebSub trigger（轮询仍是基础能力）

可选 P4 单篇阅读链路：
Stored article revision → on-demand AI reading job → summary / explanation / translation / Q&A

可选 P5 个人情报链路：
Stored articles + watch configuration → auditable intelligence workflow → cluster / timeline / digest / alert
```

当前部署形态已经由真实打包验证确定：Electron 主进程以独立子进程管理应用 resources 中保留官方签名的 Bun runtime 与 bundle 后服务入口，数据写入 Electron `userData`。开发与打包模式只在资源定位上不同，使用相同生命周期和契约。

## 5. 当前边界与后续演进

### 5.1 来源发现与订阅

- 当前输入可以是 Feed URL、网站 URL 或 OPML 文件。
- 网站发现只解析公开声明的 RSS、Atom 或 JSON Feed 地址；不猜测常见路径，最终订阅重新执行完整安全抓取。
- OPML 先在无网络、无写入的 preview 中显示候选，再由用户确认逐项真实订阅；导入文件夹在桌面来源区只读展示。
- OPML 是订阅迁移格式，不承担文章、阅读状态、媒体缓存、设置或 AI 结果的完整备份。

### 5.2 抓取与诊断

- 当前调度器依据持久化的 `lastCheckedAtMs`，在应用运行期间按统一 30 分钟周期选择到期 Feed，并复用手动刷新相同的 single-flight 状态机。
- 当前条件请求私有持有 ETag/Last-Modified，公开诊断保留最近检查/成功时间、HTTP 状态、连续失败次数和明确错误。
- 网络错误、HTTP 错误和 Feed 解析失败分别建模，不能统一吞成“暂无更新”。
- WebSub 可以缩短支持来源的更新延迟，但只是后续调度优化；轮询仍是基础能力。

### 5.3 标准化、去重与修订

- 当前解析器保留来源格式差异并输出统一文章形状，以来源稳定 ID 或确定性回退键生成 `source_key`，由 `(feed_id, source_key)` 去重。
- 已实现同一 Entry 的修订追踪和跨来源近重复聚合；聚合保留全部原始来源与每个成员独立的阅读事实，不以聚合删除事实记录。

### 5.4 存储与查询

- 当前分开保存 Feed 元数据、标准化 Entry、私有 HTTP 验证器、公开抓取诊断和 OPML 文件夹。
- 阅读状态、集合、位置与基础搜索已经独立持久化，抓取刷新不会隐式修改用户事实。
- P3 已在基础搜索之上接入 revision-bound 网页正文、标签、进阶检索、保存搜索与可解释规则。
- 数据迁移保持稳定 ID、事务边界和幂等行为。

### 5.5 阅读界面

- Renderer 只消费经过契约解析的数据，不直接访问数据库或抓取外部 Feed。
- 当前外部 HTML 在阅读视图前完成清理，远程链接走安全外链，远程图片经 `agent-collab-media` 协议和认证 sidecar 代理/缓存。
- 未读、收藏、稍后读、归档、批量操作、位置恢复和搜索均已接通，并返回真实影响数量或明确错误。
- 保存搜索、标签和规则等设置页管理入口当前暂不展示；这不改变其 action/IPC/HTTP/SQLite 已实现状态。

### 5.6 AI 阅读与个人情报派生内容

- AI 处理从已经存储的文章读取输入，不成为抓取与阅读的同步前置依赖。
- P4 单篇阅读结果绑定一篇文章的明确修订，保存模型、提示版本、生成时间、成本和状态。
- P5 聚类、时间线、简报和告警绑定完整来源集合、关注配置、时间窗口和触发原因。
- 模型失败只影响对应派生任务，原文和阅读功能保持可用；界面必须显示真实失败，而不是伪造摘要。
- AI 不自动修改原始文章、订阅关系、阅读状态或用户标签。

## 6. 现有包的演进条件

P0 至 P3 继续保留在现有四包内，不按路线图名称拆包：

| 位置        | 当前边界                                                                               | 下一条职责的进入条件                                   |
| ----------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `contracts` | P0-P3 的订阅、阅读事实、正文、检索、标签/规则、修订与聚合契约已落地                    | P4 单篇 AI 输入、输出和失败第一次真实跨边界            |
| `server`    | P0-P3 的订阅、阅读、SQLite、正文提取、检索、标签/规则、修订与聚合已落地                | P4 模型调用与派生记录形成真实行为                      |
| `desktop`   | P0-P3 的订阅、阅读与信息管理 action/IPC/component 已落地；部分 P3 设置管理入口暂不展示 | P4 单篇摘要、解释、翻译或问答真实接通                  |
| `cli`       | 保持帮助、版本和错误出口，不因 HTTP/IPC 已有业务能力就宣称 CLI 命令                    | 出现明确导入、导出或诊断需求，且命令失败返回非零退出码 |

只有当某一职责拥有独立生命周期、公共边界和测试需求时，才另行规划新包。

## 7. 演进路线

| 阶段              | 状态                 | 交付范围                                                                                                    | 前置依赖                               |
| ----------------- | -------------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| P0 工程骨架       | 已完成               | 四包、工具链、Trellis、HTTP/SQLite/IPC 基础和真实 smoke                                                     | 无                                     |
| P1 可靠订阅       | 已完成               | 直接/网站发现、OPML、三种 Feed 格式、手动刷新、30 分钟运行期调度、条件请求、诊断、标准化、去重和持久化      | P0；抓取生命周期与文章身份设计         |
| P2 阅读工作台     | 已完成               | 三栏文章浏览、正文/媒体安全链路、阅读状态与集合、批量操作、位置恢复、文件夹编辑、基础搜索和阅读数据备份恢复 | P1 稳定文章模型                        |
| P3 高级信息管理   | 已完成               | 网页正文提取与进阶检索、标签、规则、保存搜索、修订差异和近重复聚合                                          | P2 稳定阅读闭环                        |
| P4 AI 阅读辅助    | 下一阶段（尚未实现） | 按需摘要与要点、概念解释、翻译和文章问答                                                                    | P3；派生数据、来源与模型成本边界       |
| P5 个人情报工作流 | 后续                 | 关注主题、跨来源聚类、时间线、简报、告警和来源发现建议                                                      | P4；可解释筛选、聚类和调度行为完成验证 |

P5 只要求单一、可审计的处理工作流，不引入多 Agent 编排、自主外部动作或团队控制面。

### 7.1 横向质量门

从 P1 起，每个阶段都必须同时处理：

- 抓取、解析、存储和模型失败显式暴露。
- 原始来源、用户状态和派生数据可追踪。
- 数据迁移、命令和批量操作幂等或提供明确冲突结果。
- 持久数据出现时同步设计备份、恢复和导出，不把可靠性延后到最终阶段。
- 通过真实订阅量和文章量建立性能基线，再决定缓存、离线或可选同步方案。
- 外部 HTML、订阅 URL、远程媒体和模型输入保持不可信边界。
- 日志和指标不得记录文章私密内容、模型密钥或不必要的用户数据。
- 版本化契约避免桌面、服务和 CLI 各自解释同一字段。

## 8. 测试边界

- 契约：合法与非法输入都由 Zod 测试覆盖。
- Feed：使用真实格式样本覆盖 RSS、Atom、JSON Feed、命名空间、日期和缺失字段。
- Discovery / conditions / scheduler：使用受控真实 HTTP server 和临时 SQLite 验证重定向、安全策略、条件头、`304`、single-flight、自动刷新、重启补刷和关闭边界。
- OPML：验收止于 contracts parser/serializer unit、Server 真实临时 SQLite/受控 HTTP integration，以及 Desktop file coordinator/action/UI unit；不要求专用文件对话框 E2E、System Events、SSH 或公网隧道。
- 数据库：使用真实临时 SQLite 文件验证 migration `001..015`、外键、迁移幂等、抓取状态、阅读事实、正文、检索 generation、标签/规则、修订、聚合和重开恢复。
- CLI：同时验证纯 IO 边界、构建产物和真实 bin 退出码；当前没有 OPML 命令。
- 打包桌面：真实 `app.asar` E2E 覆盖 discovery → subscribe → deduplicate → manual refresh → full restart，并验证随包 sidecar、三栏布局、全局检索直开、修订历史和近重复成员独立阅读事实；它不承担 OPML 专项验收。
- AI：尚未实现；进入对应阶段后再测试输入、派生记录和失败传播。

## 9. 架构不变量

1. 原始文章和用户阅读状态是事实，AI 输出是可替换的派生数据。
2. 所有跨边界数据先有运行时契约，再有消费者。
3. 未实现能力不出现在帮助、端点或可点击入口中。
4. 失败保持可见，不以静默降级换取表面通过。
5. 新包由第一条真实公共行为触发，而不是由路线图名称触发。
