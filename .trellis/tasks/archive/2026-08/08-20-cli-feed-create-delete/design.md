# CLI 增加与删除信源：技术设计

## 1. 边界与所有权

本任务新增两个公共原子能力：

| Capability ID | MCP tool | CLI | Owner |
| --- | --- | --- | --- |
| `feed.create` | `feed_create` | `agent-collab feed add <url>` | contracts 定义；CLI command core 执行 |
| `feed.delete` | `feed_delete` | `agent-collab feed delete <feed-id>` | contracts 定义；CLI command core 执行 |

数据流保持：用户 binary → 官方 MCP client → Desktop 管理的 MCP sidecar → CLI-owned command executor → Bearer loopback business API → FeedService/FeedRepository → SQLite。

- Contracts 拥有 capability descriptor、严格输入/结果、Server HTTP 契约和错误 code。
- Server 拥有 Feed 抓取、删除预检、删除事务、派生数据清理与最小幂等回执。
- CLI 拥有 argv、human/JSON 输出、Feed handlers 和业务错误映射。
- MCP 只按公共 descriptor 注册 tool、投影 annotations、调用 CLI executor；不新增 Feed switch 或 repository 逻辑。
- Desktop UI 与 Feed 领域事件不变；下一次真实重读才能看到外部 mutation。

## 2. 公共契约

### 2.1 Capability descriptors

descriptor 增加显式 MCP annotations，而不是继续由两值 risk 猜测：

```ts
type AgentCapabilityAnnotations = {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
};
```

- Reading list：`true / false / true / false`
- mark read/unread：`false / false / true / false`
- Feed create：`false / false / true / true`
- Feed delete：`false / true / true / false`

`risk` 扩展为 `network-write` 与 `destructive-write`，用于产品说明；协议直接消费 annotations，避免以后继续错误推导。

### 2.2 Feed create agent contract

```ts
type AgentCreateFeedInput = { url: string };

type AgentCreateFeedSuccess = {
  success: true;
  data: {
    feedId: string;
    url: string;
    title: string;
    format: 'rss' | 'atom' | 'json-feed';
    entryCount: number;
    status: 'updated' | 'unchanged';
    insertedEntryCount: number;
    ruleEvaluationStatus: 'not-needed' | 'pending' | 'failed-to-enqueue';
  };
};
```

结果从现有 `CreateFeedResponse` 投影，不返回正文或 parser 原始 payload。

### 2.3 Feed delete agent contract

```ts
type AgentDeleteFeedInput =
  | { mode: 'preview'; feedId: string }
  | {
      mode: 'commit';
      feedId: string;
      confirmFeedId: string;
      expectedEntryCount: number;
    };

type AgentDeleteFeedSuccess =
  | {
      success: true;
      data: {
        mode: 'preview';
        feed: { id: string; title: string; url: string };
        entryCount: number;
      };
    }
  | {
      success: true;
      data: {
        mode: 'deleted';
        feedId: string;
        deletedEntryCount: number;
        deletedAtMs: number;
      };
    };
```

CLI 语法：

- `feed delete <id>` → preview，零写入。
- `feed delete <id> --confirm <id> --expected-entry-count <N>` → commit。
- `--confirm` 与 `--expected-entry-count` 必须成对出现；确认 ID 必须与目标 ID 精确一致。

### 2.4 Server HTTP contract

- `GET /api/feeds/:feedId/delete-preview`
  - success：`{ feed: { id, title, url }, entryCount }`
  - missing：`404 FEED_NOT_FOUND`
- `DELETE /api/feeds/:feedId`
  - body：`{ confirmFeedId, expectedEntryCount }`
  - request header：现有 `x-request-id`，同时作为 deletion idempotency key
  - success：`{ feedId, deletedEntryCount, deletedAtMs }`
  - errors：
    - `400 INVALID_REQUEST`
    - `404 FEED_NOT_FOUND`
    - `409 FEED_DELETE_CONFIRMATION_MISMATCH`
    - `409 FEED_DELETE_PREVIEW_STALE`
    - `409 FEED_DELETE_IDEMPOTENCY_CONFLICT`

Agent tool error code 保留这些可行动的 Feed 错误；未知业务错误仍映射为 `BUSINESS_API_ERROR`。普通错误文本不包含 URL、标题、响应 body 或数据库细节。

## 3. 删除事务

新增 schema migration：

```sql
CREATE TABLE feed_deletion_receipts (
  request_id TEXT PRIMARY KEY,
  feed_id TEXT NOT NULL,
  deleted_entry_count INTEGER NOT NULL CHECK (deleted_entry_count >= 0),
  deleted_at_ms INTEGER NOT NULL CHECK (deleted_at_ms >= 0)
);
```

回执只承担最小幂等与审计关联，不保存 Feed URL、标题、正文或派生内容。

`FeedRepository.deleteFeed()` 在一个 SQLite transaction 内执行：

1. 按 request ID 查询 receipt：同 Feed 返回原结果；不同 Feed 返回 idempotency conflict。
2. 读取目标 Feed 与当前 Entry count；缺失或 count 与预览不一致时失败。
3. 收集目标 Entry IDs 与 Revision IDs。
4. 删除 `reading_scope_positions` 中目标 Feed scope；Entry 正文位置继续随 Entry 级联，其他 Feed/global/folder scope 不变。
5. 删除这些 IDs 在 `entry_search_lexical_fts`、`entry_search_index_documents`、`entry_search_embedding_chunks` 中的无外键副本。
6. 删除目标 Revision 的 `entry_duplicate_feature_bands`。
7. 通过 `input_manifest_json.features[].entryId` 以及 `duplicate_groups` / `duplicate_group_members` 的真实引用找出包含目标 Entry/Revision 的 generations；若命中 active/last-failure pointer，先清空对应 pointer；无论是否存在 group 命中，都把 duplicate state 标记 dirty；删除命中的 generation，由外键级联清理 group/member。正在 staging 且尚无 manifest 的旧构建会因当前 Revision 事实已变化而在完成校验时显式失败。
8. 删除 Feed；现有外键级联清理 Entries 及其 reading/content/revision/tag/rule/search 主事实，现有 advanced-search delete trigger 正常运行。
9. 写入 receipt 并返回稳定结果。

不关闭 foreign keys，不通过 `PRAGMA` 绕过约束。任何一步失败回滚全部动作。

## 4. 创建链路

`feed.create` handler：

1. 用严格 agent input schema 校验 URL。
2. 通过 CLI business client `POST /api/feeds`，携带原 request ID。
3. 用现有 `createFeedResponseSchema` 验证业务成功响应。
4. 投影成 Agent success result；现有地址/抓取/解析/重复错误映射到稳定 Agent error。

不复制 URL normalization、fetch、parser 或 repository 创建逻辑。

## 5. CLI 与 MCP

- `parseCommand` 从硬编码 `reading` 根命令改为识别 registry 支持的 `reading | feed`；`--json` 仍只允许全局前置或完整命令末尾。
- help 继续从 `CLI_COMMAND_REGISTRY` 生成，新增两条真实用法。
- human preview 输出 Feed 标题、URL、文章数和精确确认命令；JSON 原样输出已校验 preview result。
- MCP protocol 直接使用 descriptor annotations；modern/legacy 的 tools 顺序与 schema 一致。
- 日志只含 request ID、capability/tool、outcome/error code、duration 和 caller/protocol，不含 URL、Feed ID 或 payload。

## 6. 并发与兼容

- refresh 与 delete 并发时，delete transaction 以当前 count 校验并提交；迟到 refresh 只能在已删除 Feed 上显式失败，不能重建 Feed。
- 同 request ID 的传输重试返回同一 receipt；新 request ID 对已删除 Feed 返回 not found。
- 新增能力追加在现有 Reading 三工具之后，不改变既有 tool 名、schema、顺序或 CLI 退出码。
- Desktop 缓存不做乐观更新，也不新增假 Feed event。

## 7. 回滚

- 删除能力未通过完整 schema 外键测试时，不发布 descriptor/help/tool。
- migration 是只增表，可保留空表回滚源码；不得尝试自动恢复已确认删除的 Feed 数据。
- 新增路径复用既有业务 API，回滚只需移除 Agent/CLI/MCP 映射，不影响 Desktop 创建 Feed。
