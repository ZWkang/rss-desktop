# `@agent-collab/contracts` 规范

## 职责

这个包是 HTTP 与 IPC 跨边界数据的契约源。当前入口是 `packages/contracts/src/index.ts`。

## 本地模式

- schema 使用可组合的 Zod 定义，并导出稳定名称，例如 `healthResponseSchema`、`appMetadataSchema`。
- TypeScript 类型直接由 schema 推导，例如 `type AppMetadata = z.infer<typeof appMetadataSchema>`。
- 枚举值、非空字符串、整数范围等约束在 schema 中表达，不留给消费者自行猜测。
- 契约只描述已经接通的数据。当前 Feed、Entry、可编辑 Folder、阅读状态与集合、七类阅读范围分页、五入口计数、单篇/显式批量命令、范围全部已读、正文/时间线位置、anchor window、本地基础搜索、阅读数据 version 1 备份恢复、OPML 显式文件夹路径、刷新结果、媒体缓存状态、稳定错误、本地服务生命周期、version 1 Reading 业务事件流，以及三个 Reading 与两个 Feed Agent/MCP 能力已跨越 HTTP/IPC/MCP/SSE；AI 模型只有在真实跨边界时才加入。
- Agent/MCP 能力由 `agent-mcp-contracts.ts` 与 contracts 根入口共同拥有：配置、六态生命周期、独立 sidecar 事件、稳定错误、确定顺序 registry、显式 MCP annotations、严格 tool 输入/结果和正文投影必须保持单一来源。CLI command core 只绑定 argv/handler 并引用这些 schema；MCP adapter 与 UI 不得复制名称、风险或同形 schema。
- MCP service error 必须在 `mcpServiceErrorSchema` 中按 code 判别并穷举允许 stage；新增 code 时，编译期穷举测试必须迫使维护者同步补齐映射，不能只为个别 code 写运行期分支。
- `businessEventStreamFrameSchema` 统一拥有 `stream.ready`、`reading.entries-changed` 与 `reading.scope-changed`；事件 ID、sequence、request ID、command/result ownership 与最终状态必须严格一致。完整跨层约束见[本地业务事件与桌面静默同步闭环](../shared/business-event-sync.md)。
- Folder 写入统一使用 `createFolderRequestSchema`、`renameFolderRequestSchema`、`moveFolderRequestSchema`、`deleteFolderRequestSchema`、`moveFeedToFolderRequestSchema`。非空删除错误必须保留 `directFeedCount` 与 `directChildFolderCount`，不能退化为只有 message 的通用错误。
- `entryReadingStateSchema` 与 `readingDataEntryStateSchema` 的 read/starred/saved-for-later/archived 均使用 nullable timestamp 作为唯一事实，并要求对应 boolean 与 timestamp 是否非空完全一致。四组状态彼此独立；portable 文档必须接受归档后显式形成的 unread 或 saved-for-later 组合。
- `readingScopeSchema` 当前为 `inbox | unread | feed(feedId) | folder(folderId) | favorite | later | archive`；`readingScopeCommandScopeSchema` 只允许前四种范围。单篇与显式批量 command 支持 `mark-read | mark-unread | star | unstar | save-for-later | remove-from-later | archive | unarchive`；跨分页范围命令仍只接受 `mark-read`。
- 显式批量请求的 `entryIds` 必须非空且唯一，不添加任意条数上限。响应 `items` 的 Entry ID 也必须唯一，`affectedCount <= items.length`；Desktop action 还要验证响应 ID 集合与请求精确相同，不能让畸形 success 更新未选择的条目。
- `entryReadingPositionSchema` 的 `progress` 为有限 `0..1`；`readingScopePositionSchema` 使用完整七类 `readingScopeSchema`；`readingAnchorWindowSchema` 的 available 分支必须包含自己的 anchor，unavailable 分支必须保留请求 anchor。canonical scope key 对 feed/folder 必须包含 ID。
- Position 响应结构合法不代表属于当前请求。Desktop action 必须额外校验 Entry ID、完整 scope、保存 anchor ID 与 window anchor ID；同一 Entry/canonical scope 的保存还要串行执行，不能让旧响应覆盖新位置。
- `searchEntriesQuerySchema` 只拥有 trim 后非空 query、`1..100` limit 和可选 cursor；响应复用 `ReadingEntry[] + nextCursor`。Search 不是 `readingScopeSchema` 的成员，不得被位置、范围命令或批量选择契约接受，也不预留 FTS/分词/向量字段。
- OPML preview/import 的 `folderPaths` 是去重后的显式非根路径集合，`summary.folderCount` 必须与其长度一致；folder-only 文档允许 `items=[]`，但真正没有文件夹也没有订阅的文档不能伪装成成功导入。
- 阅读数据文档以规范化 Feed URL + sourceKey、Folder path 和 portable scope 表达稳定身份，不得包含本地 UUID。strict version 1 schema 在生产 Feed URL normalization 后再次拒绝重复 identity/scope；serializer 使用 code-unit 稳定排序、固定字段顺序和尾换行，不依赖系统 locale。preview summary 必须与 changed/unchanged/unmatched items 精确一致。

## 测试

`packages/contracts/src/contracts.test.ts` 是参考：每个重要 schema 同时覆盖合法输入和关键非法输入。新增跨边界字段时，先更新契约测试，再更新生产者和消费者。

## 避免

- 不在服务端或桌面端复制一份同形接口。
- 不把数据库内部行结构直接暴露为公共契约。
- 不用 `z.unknown()` 长期替代已知的业务结构；只有真正开放的容器层可以保留未知数据。
