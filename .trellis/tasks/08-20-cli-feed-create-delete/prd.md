# CLI 增加与删除信源

## Goal

让用户和 Agent 通过 `agent-collab feed add <url>` 与 `agent-collab feed delete <feed-id>` 操作正在运行的桌面应用。两条命令必须沿用现有 CLI → MCP → CLI command core → 认证业务 API → Server/SQLite 链路，提供严格机器输出、稳定错误、真实副作用和可诊断失败，不绕过公共契约或直接读写数据库。

本任务同时补齐删除信源所缺失的真实业务能力；不得只增加 CLI 表面命令、模拟删除成功或把数据库约束错误直接泄露给用户。

## Background

- `POST /api/feeds`、`createFeedRequestSchema`、FeedService 与 FeedRepository 已经形成真实新增链路：规范化 URL、逐跳地址校验、抓取和解析 Feed、写入 Feed/Entry/reading/revision/search 事实，并对重复订阅返回带 `existingFeedId` 的 `FEED_ALREADY_EXISTS`。
- 当前 Server、Desktop 和公共 Agent registry 都没有删除 Feed 的 API、service/repository 方法或公共契约；CLI 目前只发布三个 Reading 命令。
- 用户 CLI 必须作为官方 MCP client 调用桌面管理的 endpoint；`@agent-collab/cli` command core 是业务语义唯一 owner，MCP 只做协议适配。新增能力因此会同时出现在公共 registry、MCP `tools/list` 和 CLI help 中。
- `entries.feed_id` 对 `feeds.id` 使用 `ON DELETE CASCADE`，reading state、position、revision、content、tag assignment 和多项派生事实继续级联；但近重复 group snapshot 对 Entry/Revision 存在 `ON DELETE RESTRICT`，不能假定一条裸 `DELETE FROM feeds` 在所有真实数据库状态下都能成功。
- 父任务只为可逆 Reading 写入冻结了免确认规则。删除信源属于高影响写入，必须在本任务单独定义预览/确认、幂等和审计边界。
- 外部 Feed mutation 目前没有 Feed 领域事件与 Renderer 静默协调；本任务只保证 CLI/MCP 与持久化事实，Desktop 实时同步明确留在范围外，不能把 Reading 事件误当作 Feed 事件。

## Requirements

- R1：公共能力新增稳定的 `feed.create` 与 `feed.delete` 身份、tool 名、输入/输出 schema、风险与 MCP annotations；CLI、MCP 和业务 handler 不得各自维护平行语义。既有三个 Reading 能力的名称、顺序、schema 和行为保持兼容。
- R2：CLI 命令固定为 `agent-collab feed add <url>` 与 `agent-collab feed delete <feed-id>`，继续支持前置或命令末尾 `--json`、全局 `--endpoint` 优先级和既有 `0/1/2/3/4` 退出码。删除命令不带确认参数时只返回预览；提交时必须同时传 `--confirm <feed-id>` 与 `--expected-entry-count <count>`。未知、缺失、重复、错位或半套确认参数不得进入提交执行。
- R3：`feed add` 调用现有真实创建业务边界。成功返回契约化 Feed 元数据、抓取状态和新增条目统计；非法 URL、受限地址/重定向、重复订阅、上游失败和解析失败保留现有稳定业务错误，不转换成通用成功或空结果。
- R4：Feed 删除必须先在 Server/Repository 建立真实事务能力，再由 CLI command core 通过认证 loopback HTTP 调用。CLI/MCP 不导入 Server 私有实现、不直接读写 SQLite，也不使用 Desktop IPC 或 Renderer action。
- R5：删除目标不存在、确认信息无效、数据库引用冲突和事务失败必须显式失败且零部分删除；不得吞掉 SQLite 外键错误或把失败报告为已删除。
- R6：删除必须处理 Feed 下全部拥有事实与跨域派生引用，并以真实 SQLite 覆盖 entries、reading、positions、revisions、content、tags、search、rules/decisions、duplicate features/groups 等状态，保证事务提交后不存在悬挂引用。
- R7：新增属于会访问外部网络并写入本地数据的能力；删除属于破坏性写入。MCP annotations 必须如实设置 `readOnlyHint`、`destructiveHint`、`idempotentHint` 与 `openWorldHint`，不能继续把所有工具写死为非破坏、幂等、闭世界。
- R8：CLI/MCP structured output、human output 和 Server response 必须从同一已校验结果派生。普通日志不得记录完整 URL query、Feed 标题/正文、目标 ID、请求体、响应体、内部 token、端口或数据库路径。
- R9：本任务不新增通用 Feed 管理命令、刷新、列表、OPML、Folder 放置或批量删除，也不为尚未实现的能力创建占位 tool/help 文案。
- R10：父任务 R27 的三工具限制是首个 Reading 切片门禁；本任务完成后由当前子任务的明确能力清单取代该旧限制，只增加经本任务验收的 Feed 能力。
- R11：删除语义固定为永久删除目标 Feed，以及它拥有的全部文章、阅读状态、正文、修订和派生数据；不保留“已停止订阅但仍可阅读”的软删除状态。删除前必须返回目标 Feed 的公开身份与受影响文章数量，并要求调用方确认同一个 Feed ID；确认不匹配、目标事实已经变化或缺少确认时零副作用失败。
- R12：删除事务必须保持状态幂等：同一确认只允许完成一次；网络重试或重复提交不能误删后来复用同一用户输入产生的其他 Feed。具体幂等键和预览事实绑定方式由 `design.md` 冻结，并在真实 HTTP/SQLite 测试中验证。
- R13：删除提交以同一业务请求的 `x-request-id` 作为幂等键，并持久化只含 Feed ID、删除文章数和删除时间的最小回执；同一请求重放返回原结果，复用请求 ID 删除另一 Feed 显式冲突。新的请求删除已不存在 Feed 返回 `FEED_NOT_FOUND`，不得用通用“已删除”掩盖错误目标。

## Observable Behavior Slices

| Slice | Public interface | Action | Expected result | Real boundary / mock boundary |
| --- | --- | --- | --- | --- |
| CLI 新增 | `agent-collab feed add <url> [--json]` | 对受控公开 Feed fixture 执行新增 | CLI 经真实 MCP/command core/HTTP 创建 Feed 与 Entries，stdout 返回严格结果并退出 0；重复提交退出 4 并返回 `FEED_ALREADY_EXISTS` | 真实 CLI 子进程、MCP HTTP、业务 HTTP 与临时 SQLite；只 mock/fixture 外部 Feed HTTP，不 mock 写入成功 |
| 新增失败 | 同上 | 非法 URL、受限重定向、损坏 Feed 或上游失败 | stderr/JSON 返回稳定错误与非零退出，SQLite 零新增 | 真实地址策略、parser 和 transaction；受控 HTTP fixture |
| 删除预检与确认 | `agent-collab feed delete <feed-id> ...` | 对包含 Entries 与派生数据的 Feed 发起删除 | 未满足最终确认契约时不删除并返回可诊断结果；满足后只删除准确目标 | 真实临时 SQLite；不 mock repository |
| 删除完整性 | Feed delete command core / HTTP | 删除含 reading、revision、content、tag、search、rule/duplicate 派生事实的 Feed | 单事务成功，Feed 与拥有事实消失，无悬挂引用；其他 Feed 数据保持不变 | 真实完整 schema 与外键开启的 SQLite；不通过关闭 foreign keys 绕过 |
| 删除失败原子性 | Feed delete command core / HTTP | 目标缺失、确认失效或事务故障 | 返回稳定错误，Feed 及所有事实保持原样 | 真实 transaction；仅在故障注入点制造失败，不 mock 成功 |
| MCP 对齐 | modern/legacy `tools/list` / `tools/call` | 发现并调用新增与删除 tool | 两个协议时代得到同一顺序/schema/annotations/result；CLI 与直接 MCP 调用语义一致 | 官方 MCP clients、真实 adapter；业务下游使用真实 fixture |
| CLI 参数门 | `runCli` / 构建后二进制 | 缺 URL/ID、未知 flag、错位或重复 `--json`/`--endpoint`、删除只提供半套确认参数 | 退出 2，零 executor 调用；完全不带确认参数时按契约返回 preview | parser/IO 单测与真实 binary；executor 仅作为“不得调用” spy |

## Acceptance Criteria

- [ ] 公共 registry、CLI registry、MCP `tools/list` 和 help 只增加本任务确认的 Feed 能力，既有 Reading 三命令保持兼容。
- [ ] `feed add` 穿过真实 CLI → MCP → command core → 业务 API → SQLite 完成新增；重复、网络、安全和解析错误保持稳定且零伪造成功。
- [ ] 删除语义、预览/确认、幂等与审计边界已经冻结并由公开契约表达；无确认时只返回 preview，半套或错误确认参数零副作用失败。
- [ ] 删除在完整真实 schema 下原子处理目标 Feed 的全部拥有事实和 duplicate/search/rule 等派生引用；其他 Feed 不受影响，失败时零部分删除。
- [ ] 新增/删除的 MCP annotations、日志与输出如实反映网络和破坏性风险，不泄露 URL query、用户内容、内部连接材料或路径。
- [ ] Contracts、Server、CLI、MCP 最窄测试与类型检查通过；真实 CLI/MCP E2E 通过。
- [ ] `bun run check`、`bun run check:residue` 与 `git diff --check` 通过。

## Out of Scope

- Desktop 新增/删除按钮或来源管理视觉改造。
- CLI/MCP mutation 后的 Desktop 来源列表实时事件与静默刷新；本任务只保证持久化事实，Desktop 在下一次真实重读时看到结果。
- Feed 列表、详情、刷新、Folder 移动、OPML 导入导出和批量 Feed 操作的 CLI/MCP 化。
- 软删除、云端恢复、废纸篓、跨设备同步和长期业务审计 UI。
- 为规避真实外键/派生事实问题而关闭 foreign keys、直接删 SQLite 文件或静默跳过关联数据。
