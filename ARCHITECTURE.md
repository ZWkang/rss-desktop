# RSS 阅读器架构

## 1. 目标与当前状态

本仓库的产品方向是本地优先的 RSS 阅读与信息整理工作台。目标架构围绕 Feed 获取、内容标准化、文章存储、阅读状态、搜索和可选 AI 派生内容展开。

**P1 可靠订阅已经完成，P2 阅读工作台正在进行中（部分已实现）。** Electron 主进程自动管理随包 Bun runtime 与服务入口，Renderer 经 IPC 调用本地 HTTP 服务；服务已接通直接订阅、网页 Feed 发现、OPML、RSS/Atom/JSON Feed 解析、统一 30 分钟运行期调度、条件请求、诊断、去重与 SQLite 持久化。桌面端已经具备三栏浏览、正文安全展示、远程图片代理/缓存、只读文件夹和来源管理；阅读状态、收藏、稍后读、归档、批量操作、阅读位置恢复、文件夹编辑、基础搜索和 AI 能力尚未实现。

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

| 包          | 当前拥有的事实                                                                                                       | 尚未承载的路线图职责                                                             |
| ----------- | -------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `contracts` | Feed、Entry、Discovery、Folder/OPML、刷新与诊断、媒体、HTTP/IPC 结果、稳定错误和本地服务生命周期 schema              | 阅读状态、搜索和 AI 派生数据契约                                                 |
| `server`    | HTTP 生命周期、安全获取、网页发现、OPML、30 分钟调度、条件请求、格式解析、诊断、去重、SQLite 查询和媒体代理/缓存     | 阅读状态、网页正文提取、全文搜索和 AI 派生数据                                   |
| `desktop`   | Electron 生命周期、隔离桥、sidecar、网站/Feed 添加、OPML 文件协调、三栏阅读、只读文件夹、来源诊断与正文/媒体安全链路 | 阅读状态、收藏、稍后读、归档、批量操作、位置恢复、文件夹编辑、基础搜索和设置界面 |
| `cli`       | 帮助、版本、参数错误、输出和退出码                                                                                   | 尚无 OPML 或其他业务命令；真实命令需求出现后再接入                               |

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

Feed IPC 当前承载本地服务状态、网页发现、创建订阅、手动刷新、来源列表/详情与单来源/全来源条目分页；OPML IPC 只传递短期会话 ID、文件名、预检/导入结果与文件夹列表，媒体 IPC 只传递缓存状态和清理结果。Renderer 不知道服务端口、每次启动的访问凭据、数据库路径、OPML 文件路径或源文档。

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

- `POST /api/feed-discovery`
- `POST/GET /api/feeds`、`POST /api/feeds/:feedId/refresh`、`GET /api/feeds/:feedId`、`GET /api/feeds/:feedId/entries`
- `GET /api/entries`、`GET /api/folders`
- `GET /api/media`、`GET/DELETE /api/media/cache`
- `POST /api/opml/preview`、`POST /api/opml/import`、`GET /api/opml/export`

这些本地业务路由由每次应用启动生成的 bearer token 保护；搜索与阅读状态路由不存在。

### 3.3 SQLite 迁移

```text
DATABASE_PATH
  → 创建父目录并打开真实 SQLite
  → 开启 foreign_keys
  → 创建 schema_migrations
  → 在事务中幂等记录迁移
```

当前迁移已建立 `feeds`、`entries` 与 `folders`。规范化 Feed URL、`(feed_id, source_key)` 和文件夹完整路径分别保持唯一；`feeds.folder_id` 可空，Feed 与首次条目/新建文件夹在同一事务中写入。Feed 私有列持久化 ETag、Last-Modified 验证器且不对外暴露；公共诊断列持久化并通过 Feed 契约暴露最近检查/成功时间、最近 HTTP 状态、连续失败次数与最近错误。阅读状态、全文搜索和 AI 派生数据表尚未建立。

## 4. 当前与目标逻辑数据流

P1 数据流已经全部接通；P2 已接通三栏浏览、正文清洗与媒体代理，但用户阅读状态和搜索仍是后续能力：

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

P2 待完成：read state / collection / later / archive / batch / basic search
P3 待实现：web-page full-text extraction / revision tracking / full-text search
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
- 相同文章的修订追踪与跨来源近重复聚合属于 P3；实现时必须保留每个原始来源，不能以聚合删除事实记录。

### 5.4 存储与查询

- 当前分开保存 Feed 元数据、标准化 Entry、私有 HTTP 验证器、公开抓取诊断和 OPML 文件夹。
- 阅读状态与搜索尚未建表；进入 P2 时，阅读状态必须作为用户事实独立持久化，不能由抓取刷新或 AI 处理隐式修改。
- 搜索先保证标题、作者、来源和正文的确定性查询，再在 P3 加入网页正文、保存搜索和规则。
- 数据迁移保持稳定 ID、事务边界和幂等行为。

### 5.5 阅读界面

- Renderer 只消费经过契约解析的数据，不直接访问数据库或抓取外部 Feed。
- 当前外部 HTML 在阅读视图前完成清理，远程链接走安全外链，远程图片经 `agent-collab-media` 协议和认证 sidecar 代理/缓存。
- 未读、收藏、稍后读、归档、批量操作和基础搜索仍待 P2 接通；它们必须由明确规则产生，并返回真实影响数量和错误。

### 5.6 AI 阅读与个人情报派生内容

- AI 处理从已经存储的文章读取输入，不成为抓取与阅读的同步前置依赖。
- P4 单篇阅读结果绑定一篇文章的明确修订，保存模型、提示版本、生成时间、成本和状态。
- P5 聚类、时间线、简报和告警绑定完整来源集合、关注配置、时间窗口和触发原因。
- 模型失败只影响对应派生任务，原文和阅读功能保持可用；界面必须显示真实失败，而不是伪造摘要。
- AI 不自动修改原始文章、订阅关系、阅读状态或用户标签。

## 6. 现有包的演进条件

优先在现有四包内建立第一条真实 RSS 行为，不按路线图名称拆包：

| 位置        | 当前边界                                                                           | 下一条职责的进入条件                                   |
| ----------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `contracts` | Feed/Entry、Discovery、Folder/OPML、调度常量、刷新诊断、媒体与本地服务契约已落地   | 阅读状态或搜索数据第一次真实跨边界                     |
| `server`    | P1 发现/订阅/OPML/调度/条件请求/诊断/持久化已落地，已有正文存储与媒体代理          | 阅读状态、基础搜索或 P3 网页正文提取形成真实行为       |
| `desktop`   | 网站/Feed 添加、OPML、只读文件夹、来源诊断、三栏阅读、正文清洗与媒体安全链路已落地 | 阅读状态、收藏、稍后读、批量操作或基础搜索真实接通     |
| `cli`       | 保持帮助、版本和错误出口，不因 HTTP/IPC 已有 OPML 就宣称 CLI 命令                  | 出现明确导入、导出或诊断需求，且命令失败返回非零退出码 |

只有当某一职责拥有独立生命周期、公共边界和测试需求时，才另行规划新包。

## 7. 演进路线

| 阶段              | 状态                 | 交付范围                                                                                                                          | 前置依赖                               |
| ----------------- | -------------------- | --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| P0 工程骨架       | 已完成               | 四包、工具链、Trellis、HTTP/SQLite/IPC 基础和真实 smoke                                                                           | 无                                     |
| P1 可靠订阅       | 已完成               | 直接/网站发现、OPML、三种 Feed 格式、手动刷新、30 分钟运行期调度、条件请求、诊断、标准化、去重和持久化                            | P0；抓取生命周期与文章身份设计         |
| P2 阅读工作台     | 进行中（部分已实现） | 已有三栏文章浏览、只读文件夹、正文/媒体安全链路与来源管理；待补阅读状态、收藏、稍后读、归档、批量操作、位置恢复、文件夹编辑和搜索 | P1 稳定文章模型                        |
| P3 高级信息管理   | 后续                 | 网页正文提取与全文搜索、标签、规则、保存搜索、历史归档、更新差异和重复聚合                                                        | P2 稳定阅读闭环                        |
| P4 AI 阅读辅助    | 后续                 | 按需摘要、要点、解释、翻译、文章问答、主题建议和派生记录                                                                          | P3；派生数据、来源与模型成本边界       |
| P5 个人情报工作流 | 后续                 | 关注主题、跨来源聚类、时间线、简报、告警和来源发现建议                                                                            | P4；可解释筛选、聚类和调度行为完成验证 |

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
- 数据库：使用真实临时 SQLite 文件验证外键、迁移、去重、文件夹、抓取状态转换和重开恢复；阅读状态尚不存在，不能写成已验证。
- CLI：同时验证纯 IO 边界、构建产物和真实 bin 退出码；当前没有 OPML 命令。
- 打包桌面：现有真实 `app.asar` E2E 的业务边界是 discovery → subscribe → deduplicate → manual refresh → full restart，并同时验证随包 sidecar、三栏布局与正文可见；它不承担 OPML 专项验收。
- AI：尚未实现；进入对应阶段后再测试输入、派生记录和失败传播。

## 9. 架构不变量

1. 原始文章和用户阅读状态是事实，AI 输出是可替换的派生数据。
2. 所有跨边界数据先有运行时契约，再有消费者。
3. 未实现能力不出现在帮助、端点或可点击入口中。
4. 失败保持可见，不以静默降级换取表面通过。
5. 新包由第一条真实公共行为触发，而不是由路线图名称触发。
