# P1 OPML 导入导出

## Goal

让用户可以通过 OPML 把订阅及其文件夹结构迁入或迁出本地应用。导入必须逐项执行真实订阅，不覆盖已有来源；导出必须生成可再次导入的标准 OPML。文件选择与保存由 Electron 主进程控制，OPML 解析、订阅数据和文件夹语义由服务端拥有。

本任务可以独立于后台调度和网页发现实施，但最终必须复用现有 Feed 创建、去重、诊断和 SQLite 边界。

## Confirmed Facts

- 当前数据库只有 `feeds` 和 `entries`，没有文件夹表或 Feed 文件夹关系。
- 当前同一规范化 Feed URL 重复创建会返回 `FEED_ALREADY_EXISTS`，不会覆盖既有订阅。
- 当前 Electron Renderer 运行在 sandbox/context isolation 下，只通过 oRPC IPC 调用主进程；没有文件打开、保存或任意文件系统 IPC。
- OPML 只承担订阅和文件夹迁移，不是文章、阅读状态、媒体缓存或 AI 数据的完整备份格式。
- 导入每个来源都可能触发真实网络抓取，因此合法 OPML 也可能得到新增、重复和失败混合结果。
- 用户已确认 P1 在左侧来源区展示导入后的只读文件夹层级，并支持按文件夹查看来源；新建、重命名、拖拽和移动留到 P2。
- 用户已确认选择 OPML 文件后必须先展示本地预检预览，用户再次确认后才开始真实网络订阅；取消预览不发网络请求、不写数据库。

## Requirements

### R1 OPML 解析与安全

- 支持 OPML 2.0 的订阅 outline、`xmlUrl`、`htmlUrl`、标题和嵌套文件夹结构。
- 输入大小有明确上限；拒绝 DTD/DOCTYPE、外部实体、非法 XML 和缺少 body。合法空 body 可以预检为 0 项，但确认导入必须明确拒绝，不能报告成功。
- 规范化并验证每个 Feed URL；非法项进入逐项失败结果，不能让整个合法文档伪装成成功。
- 解析器不执行网络访问；真实订阅由现有 FeedService 完成。

### R2 最小文件夹模型

- SQLite 增加可表示嵌套 OPML 文件夹的最小模型，并让一个 Feed 至多归属一个文件夹。
- 稳定 ID、父子关系、同级名称冲突和删除行为必须明确且可测试。
- P1 在左侧来源区展示只读文件夹层级，并支持选择文件夹查看其来源；重命名、拖拽和复杂整理留到 P2。
- 没有文件夹的订阅保持根级，不创建虚构默认文件夹。

### R3 导入语义

- 先完整解析和验证 OPML 结构，再开始逐项订阅；文档级失败不写数据库。
- 预检阶段只读取、解析、规范化并与本地订阅比较，不抓取候选 Feed；预览明确展示文件夹数、订阅数、预计新增、已存在和无效项。
- “预计新增”只表示本地尚不存在的合法候选，不得在真实抓取前宣称订阅一定成功。
- 用户确认预览后才逐项调用现有 createFeed 行为；取消预览不创建文件夹、Feed 或 Entry，也不产生上游请求。
- 每个订阅复用现有 createFeed 行为和错误边界，结果明确为 `created | duplicate | failed`。
- 重复订阅保持现有 Feed 和文件夹归属不变；P1 不用导入文件静默移动用户已有来源。
- 单项抓取失败不回滚其他成功订阅；汇总返回新增、重复、失败数量和每项结果。
- 只有成功创建且实际引用的文件夹进入长期数据，避免失败导入留下空垃圾结构。

### R4 导出语义

- 导出当前全部订阅及文件夹层级，使用规范化 Feed URL，并保留可用的站点 URL、标题和格式信息。
- 导出结果是确定性的 UTF-8 OPML 2.0；特殊字符正确转义，可由本项目重新导入。
- 若全部订阅生成的 OPML 超过共享导入上限，导出必须显式失败，不能写出本项目自己拒绝回读的文件。
- 没有订阅时仍生成合法空 OPML，不能用固定示例来源填充。

### R5 Electron 文件边界

- Renderer 只能请求“选择 OPML 并导入”或“选择保存位置并导出”，不能提交任意文件路径让主进程读写。
- Electron 主进程使用原生 open/save dialog，在用户确认后读取或写入所选文件；取消操作返回明确 canceled，不显示成功或错误。
- OPML 原文通过运行时契约和已认证 sidecar 通道传递；文件路径不进入服务端领域模型或日志。
- 文件读取、写入、服务调用任一步失败都显式呈现，不能报告部分文件已经成功保存。

## Observable Behavior Slices

| 切片 | 公开界面 | 输入或动作 | 可观察结果 | Mock 边界 |
| --- | --- | --- | --- | --- |
| 解析/序列化 | OPML parser/serializer | 嵌套、特殊字符、非法 XML、DTD | 稳定树结构或明确错误；导出可回读 | 纯函数不 mock |
| 文件夹持久化 | FolderRepository / FeedRepository | 嵌套文件夹、根级 Feed、重开 SQLite | 层级和 Feed 归属稳定恢复 | 不 mock SQLite |
| 导入预检 | `POST /api/opml/preview` | OPML 原文 + 当前数据库 | 返回文件夹、预计新增、重复、无效项；不请求上游、不写库 | repository 使用真实 SQLite；断言 fixture server 请求数为零 |
| 批量导入 | `POST /api/opml/import` | 包含成功、重复、非法和抓取失败项的 OPML | 逐项结果与汇总准确；成功项持久化 | service 可 mock单项创建；集成使用真实 FeedService/HTTP fixture |
| 导出 | `GET /api/opml/export` | 当前数据库状态 | 确定性 OPML，可重新导入得到等价订阅树 | 不 mock repository/serializer |
| 桌面文件操作 | IPC import/export action | 选择、取消、读写失败、保存成功 | 只访问用户选择文件；取消无副作用；失败显式 | unit 注入 Electron dialog、filesystem 和 local-service 边界 |

## Testing Contract

- Contracts parser/serializer unit tests 覆盖运行时契约、严格解析、确定性序列化和 round-trip。
- Server integration tests 使用真实临时 SQLite 与受控本地 HTTP fixture，证明 preview 的上游请求数为零，确认 import 后产生真实请求；另以同一条 public route test 使用真实 FeedService 组合验证嵌套 import 的正上游请求、关闭并重开同一数据库文件、`Feed.folderId` 层级恢复及 export/production parser 等价回读。
- Desktop coordinator/action/UI unit tests 注入 Electron dialog、filesystem 与 local-service 边界，覆盖文件会话、错误传播和可见状态。
- 现有通用打包应用测试只作为启动与 sidecar smoke，不属于 OPML 验收覆盖；本任务不新增专用打包测试流程。

## Acceptance Criteria

- [x] 合法嵌套 OPML 可以导入新增订阅和文件夹，重启后层级保持一致。
- [x] 左侧来源区按真实嵌套层级展示导入文件夹，选择文件夹只显示其来源；界面没有编辑文件夹的占位入口。
- [x] 文档级非法输入完全不写数据库；逐项失败不会回滚其他成功项。
- [x] 选择文件后先显示准确预览；预检和取消确认都不会产生上游请求或数据库写入。
- [x] 预览将本地不存在的合法 URL 标为“预计新增”，不会提前宣称真实订阅成功。
- [x] 重复 URL 不创建重复 Feed，也不覆盖现有 Feed 的文件夹归属。
- [x] 导入结果逐项区分 created、duplicate、failed，并提供准确汇总。
- [x] 导出生成确定性、合法、UTF-8 OPML 2.0，并能由本项目重新导入为等价结构。
- [x] Renderer 无任意路径读写能力；原生 dialog 取消、读取失败和写入失败具有真实结果。
- [x] 空订阅导出合法空 OPML，不包含示例或模拟来源。
- [x] contracts parser/serializer unit、server 真实 SQLite/受控本地 HTTP integration 与 desktop coordinator/action/UI unit tests 通过。
- [x] `bun run check` 与 `git diff --check` 通过。

## Out of Scope

- 文章、阅读状态、标签、媒体缓存、设置和 AI 数据备份。
- 文件夹新建、重命名、拖拽、排序和批量移动 UI。
- 导入时覆盖或删除既有订阅。
- 通过 CLI 或远程 API 读写用户任意文件路径。
- 云端同步和账户迁移。
