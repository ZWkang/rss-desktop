# P1 可靠订阅阶段收口设计

## 目标

本父任务不重复实现四个子任务，只把蓝图、架构、README、包级说明和真实验证证据对齐到当前状态：

- P1 可靠订阅：完成。
- P2 阅读工作台：部分能力已经真实实现，但阶段未完成。
- P3 及以后：保持路线图，不创建占位能力。

根 `design.md` 和 `demos/reader-home.html` 只作为既有视觉输入，本任务保持只读。

## P1 能力追踪表

| 蓝图用户结果 | 当前实现证据 | Trellis 切片 | 公开接口 | 验证方式 |
| --- | --- | --- | --- | --- |
| RSS/Atom/JSON Feed 订阅 | Feed parser/service/repository | 既有订阅闭环 | `POST /api/feeds` / `feed.createFeed` | parser/service/route + packaged E2E |
| 网站 URL 发现 Feed | discovery document/service/route/Dialog | `p1-feed-discovery` | `POST /api/feed-discovery` / `feed.discoverFeed` | 真实 HTTP fixture + component + packaged E2E |
| OPML 导入导出与文件夹 | OPML document/service/routes/file coordinator | `p1-opml-portability` | `/api/opml/*` / Desktop OPML IPC | contracts parser/serializer unit + Server 真实 SQLite/受控 HTTP integration + Desktop coordinator/action/UI unit |
| 手动刷新 | FeedService single-flight + refresh route | 既有订阅闭环 | `POST /api/feeds/:feedId/refresh` | service/route/component + packaged E2E |
| 应用运行期间自动刷新 | Feed scheduler + async startServer lifecycle | `p1-background-refresh-scheduler` | Server 私有 scheduler | 真实 HTTP+SQLite process test |
| HTTP 条件请求 | private validators + 304 三态 | `p1-conditional-fetch-diagnostics` | refresh result `updated/unchanged/not-modified` | fetcher/repository/service/route/component |
| 抓取诊断 | HTTP status、连续失败、last error | `p1-conditional-fetch-diagnostics` | public Feed diagnostics | contracts/SQLite/Desktop tests |
| 去重与重启恢复 | SQLite unique identity + migrations | 既有订阅闭环及四子任务 | Feed/Entry/Folder 查询 | temp SQLite reopen + packaged restart |

WebSub 不属于 P1 完成门，只是未来降低延迟的调度优化。摘要 Feed 的网页正文提取属于 P3 全文能力，不属于可靠订阅完成门。

## P2 部分已实现状态

以下能力已有真实运行时，但不足以把 P2 标记为完成：

- 三栏来源、条目列表和正文阅读布局。
- 全来源/单来源文章分页与选中阅读。
- 文章 HTML 清洗、安全外链和远程图片代理/缓存。
- OPML 导入文件夹的只读层级和按文件夹查看来源。
- 来源管理、抓取诊断和需要处理视图。

P2 仍缺阅读状态、未读、收藏、稍后读、归档、批量操作、阅读位置恢复、文件夹编辑和基础搜索。文档必须写成“P2 部分已实现”，不能写成“P2 已完成”，也不能继续说文章列表/正文完全未实现。

## UI demo 边界

- 来源：`demos/reader-home.html` 最初是静态结构 fixture，后续真实三栏任务采纳了其中的信息架构。
- 允许影响：窗口骨架、三栏比例、密度、选择层级和视觉关系。
- 禁止影响：不能自行新增 contracts 字段、阅读状态、搜索、AI、不可用按钮或阶段完成结论。
- source of truth：产品阶段看 `BLUEPRINT.md`，工程事实看真实代码/测试与 `ARCHITECTURE.md`，编码约束看 `.trellis/spec/`。

## 文档更新矩阵

### BLUEPRINT.md

- 顶部当前状态改为 P1 已完成。
- P1 路线表写明发现、OPML、30 分钟运行期调度、条件请求与诊断均完成。
- P2 状态写“进行中（部分已实现）”，列出已有和缺失，不扩大完成门。
- WebSub 留作后续优化；正文提取保持 P3。

### ARCHITECTURE.md

- 当前状态、包职责、HTTP/IPC/SQLite、逻辑数据流、演进条件和路线表按真实实现更新。
- 明确 Server 已拥有 discovery、OPML、scheduler、conditional fetch；Desktop 已拥有三栏阅读、正文安全链路和只读文件夹。
- 未实现项只保留阅读状态、搜索、P3/P4/P5 等真实路线图。

### README.md

- 当前边界与产品路线更新为 P1 已完成、P2 部分已实现。
- 包职责和 endpoint 列表更新为真实接口，包括 discovery、entries、folders、media、OPML。
- 不把 CLI 描述成拥有 OPML 命令。

### package READMEs

- Contracts：增加 discovery、Folder/OPML、media、调度/诊断相关契约事实。
- Server：列出 discovery、OPML、30 分钟调度、条件请求、诊断、媒体和当前缺失。
- Desktop：列出网站/Feed 添加、OPML、三栏阅读、媒体、只读文件夹和当前缺失。
- CLI：保持当前只有 help/version/error，不因服务有 OPML 就宣称 CLI 已接通。

## 最终集成证据

同一收口轮次必须拥有以下真实证据：

| 边界 | 真实证据 |
| --- | --- |
| Packaged Electron | discovery → subscribe → deduplicate → manual refresh → full restart，真实 `app.asar` 与直接公开 Feed（无测试隧道） |
| Conditions / diagnostics | 真实 HTTP fixture + SQLite，ETag/Last-Modified、304、200、失败状态转换与重开 |
| Automatic scheduler | 短注入周期 + 真实 HTTP + SQLite，自动刷新、重启补刷、关闭后零请求 |
| OPML | contracts parser/serializer unit、Server 真实临时 SQLite/受控 HTTP integration、Desktop file coordinator/action/UI unit |
| Quality gate | Contracts/Server/Desktop/CLI tests、package、E2E、lint、typecheck、format、residue、diff check |

现有 packaged E2E 只作为 discovery、subscribe、deduplicate、manual refresh 和 full restart 的边界，不替代条件请求、调度或 OPML 各自的最窄真实测试。OPML 不要求专用文件对话框 E2E，也不引入 System Events、SSH 或公网隧道。

这里的“跨切片集成验收”指同一父任务收口轮次汇总上述真实证据，不添加测试模式、模拟成功分支或新的外部自动化基础设施。

## 完成条件

1. 四个子任务均 archived，父任务显示 4/4。
2. 上述七份当前叙事文档互相一致。
3. P1/P2/路线图边界可从文档和真实实现双向核对。
4. 全仓质量门与 packaged E2E 已在本轮通过。
5. 父任务完成、提交、归档，当前任务指针为空，工作区干净。
