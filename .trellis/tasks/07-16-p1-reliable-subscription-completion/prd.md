# 完成 P1 可靠订阅阶段

## Goal

以 `BLUEPRINT.md` 的 P1「可靠订阅」定义为产品边界，用已归档子任务、真实代码和测试证据完成父任务叙事收口：P1 标记为已完成，P2 标记为进行中（部分已实现），后续能力继续保持路线图。UI demo 只提供视觉参考，不得替代产品需求、运行时契约或阶段门。

## Confirmed Facts

- `BLUEPRINT.md` 是产品阶段的 source of truth；本次收口将 P1 更新为已完成、P2 更新为进行中（部分已实现）。
- 四个 P1 子任务均已完成并归档：条件请求与诊断、后台刷新调度、网页 Feed 发现、OPML 导入导出。
- 真实 Contracts/Server/Desktop 实现已接通直接订阅、网页公开声明发现、OPML、RSS/Atom/JSON Feed、手动刷新、运行期间统一 30 分钟自动刷新、条件请求、三态刷新结果、诊断、去重和 SQLite 重启恢复。
- Discovery 的公开链路是 `POST /api/feed-discovery` / `feed.discoverFeed`；只解析直接 Feed 或 HTML `<link rel="alternate">`，最终创建仍复用安全订阅边界。
- OPML 的公开链路是严格 parser/serializer、`/api/opml/*`、Folder/Feed SQLite、Electron file coordinator、IPC/action 与只读文件夹 UI；Renderer 不接触文件路径或 OPML 原文。
- 自动刷新只在应用运行期间生效，生产周期唯一为 `1_800_000ms`；调度器复用 FeedService 条件抓取、诊断与 single-flight，不增加设置页或第二套刷新实现。
- 条件抓取已持久化 ETag/Last-Modified；私有 HTTP 验证器不对外暴露，公开 Feed 诊断包括最近检查/成功时间、最近 HTTP 状态、连续失败次数与最近错误；刷新结果明确区分 `updated | unchanged | not-modified`。
- `demos/reader-home.html` 最初是 P2 三栏阅读工作台的静态结构 fixture，后续任务只采纳其信息架构；它不冻结 contracts/server/desktop 契约。
- 当前已实现的 P2 行为包括三栏来源/条目/正文、单来源与全来源分页、正文清洗、安全外链、远程图片代理/缓存、只读文件夹、来源管理和需要处理视图；阅读状态、收藏、稍后读、归档、批量操作、阅读位置恢复、文件夹编辑与基础搜索尚未实现。
- 用户已确认 P1 完成门不包含 WebSub 和摘要 Feed 正文提取：WebSub 延后为调度优化，摘要 Feed 正文提取随 P3 全文能力设计。
- 用户已确认 OPML 验收止于 contracts parser/serializer unit、Server 真实临时 SQLite/受控 HTTP integration、Desktop file coordinator/action/UI unit；不要求专用文件对话框 E2E、System Events、SSH 或公网隧道。
- 现有 packaged Electron E2E 的业务边界是 discovery → subscribe → deduplicate → manual refresh → full restart；它不承担 OPML 专项验收，也不扩大为尚未存在的自动化链路。

## Requirements

### R1 单向需求追踪

- 每个已完成切片必须能追踪到 `BLUEPRINT.md` 中一个明确的 P1 用户结果或横向质量门。
- 任务文档必须区分：蓝图目标、当前已实现、当前任务新增、后续阶段能力。
- demo、截图、外部模型输出和 `design.md` 只能作为带来源的输入；它们不能自行新增产品阶段、数据字段或运行时能力。
- 读取或切换 Trellis 当前任务时必须携带当前 Codex 会话身份；若命令只得到 session fallback，则不得把结果当作本线程的权威任务指针。

### R2 P1 切片归档

- 网页 Feed 自动发现、OPML 导入导出、后台调度和 HTTP 条件请求已经分别形成可独立验收并已归档的行为切片。
- 父任务只汇总这些切片的真实依赖与证据，不重复实现或扩大其验收边界。

### R3 验证证据门

- 每个行为切片保留用户可观察行为、被测公开接口、允许注入/模拟的边界和必须使用真实实现的集成边界。
- 失败、无更新、重复输入、重启恢复和迁移错误必须显式可见；不得使用模拟成功、静默降级或吞错。

### R4 UI 与阶段边界

- 本任务默认不继续扩展 P2 三栏阅读能力，也不以视觉重设计代替 P1 完成度。
- P1 新增 UI 只承载对应 P1 真实行为和诊断；不得从 demo 复制未接通按钮、状态或字段。
- 当前已落地的部分 P2 行为必须在规划中被明确归类，不能继续处于“代码已有、蓝图仍称未实现”的模糊状态。

### R5 P1 集成收口

- 四个已归档子任务分别保留最窄真实验证：Discovery 使用受控 HTTP、Server route 与 Desktop unit；条件请求使用受控 HTTP 与真实 SQLite；调度使用短注入周期、真实 HTTP/SQLite 和生命周期测试；OPML 使用 contracts parser/serializer unit、Server 真实 SQLite/受控 HTTP integration 与 Desktop file coordinator/action/UI unit。
- OPML 不新增专用文件对话框 E2E，不依赖 System Events、SSH 或公网隧道。
- 父任务复验现有 packaged Electron E2E，但其业务边界只包括 discovery、subscribe、deduplicate、manual refresh 和 full restart；不得把它写成 OPML 或后台调度专项 E2E。
- `BLUEPRINT.md`、`ARCHITECTURE.md`、`README.md` 和相关包级说明必须同步当前实现，但不得把部分 P2 行为描述为 P2 已完成。
- 父任务不重复实现子任务功能，只执行叙事核对、本轮全仓质量门、现有 packaged E2E 复验以及提交/归档。

## Acceptance Criteria

- [x] 建立 P1 能力追踪表：蓝图条目 → 当前实现证据 → 本任务切片 → 公开接口 → 验证方式。
- [x] 对网页发现、OPML、调度、条件请求分别记录可观察行为、公开接口和真实/注入边界。
- [x] 明确当前三栏阅读实现为 P2 进行中（部分已实现），并列出仍缺能力。
- [x] UI demo 的来源、适用阶段、允许影响和禁止影响在任务设计中有明确记录。
- [x] 父任务 `design.md` 与 `implement.md` 已完成并对齐用户最终决定。
- [x] WebSub 和摘要 Feed 网页正文提取明确保持在 P1 完成门之外。
- [x] OPML 验收边界明确止于 contracts/server/Desktop 三层 unit/integration，不新增专用文件对话框 E2E 或外部自动化依赖。
- [x] PRD convergence pass 完成，无重复事实、临时脑暴段落或已解决的开放问题。
- [x] 根文档与全部包级说明完成合并核对，准确区分 P1 完成、P2 部分已实现与后续路线图。
- [x] 本轮 `bun run check`、Desktop package/E2E 与 `git diff --check` 全部通过；packaged E2E 只按现有业务边界计入。
- [ ] 父任务变更提交并归档，当前任务指针清空，工作区干净。

## Out of Scope

- 在本轮规划结论前继续重做首页视觉。
- 仅为贴合 demo 而新增 P2 阅读状态、收藏、搜索、文件夹、标签或 AI 能力。
- 因为外部模型参与过设计而直接推翻现有 UI；是否保留应由产品结构、真实行为和可验证性决定。
- WebSub 和应用关闭后的常驻后台服务。
- 摘要 Feed 网页正文提取、全文搜索和文章修订追踪。
- OPML 专用文件对话框 E2E，以及为此引入 System Events、SSH 或公网隧道。
