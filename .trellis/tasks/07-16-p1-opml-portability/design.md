# P1 OPML 导入导出技术设计

## 1. 范围与结果

本任务在现有打包 Electron → oRPC IPC → 认证 loopback HTTP → Bun sidecar → SQLite 链路上增加 OPML 迁移能力，不新增包，也不让 Renderer 直接访问文件系统、数据库或本地服务端点。

最终链路：

```text
导入：
Renderer 请求选择文件
  → Electron main 原生 open dialog
  → main 读取有界 UTF-8 文本并保存为单个待确认会话
  → POST /api/opml/preview
  → OPML 解析 + URL 规范化 + 本地重复比对（无网络、无写入）
  → Renderer 展示预览
  → 用户确认 session id
  → main 使用内存中的同一份文档调用 POST /api/opml/import
  → 逐项复用 FeedService.createFeed
  → 文件夹 + Feed + Entries 原子写入
  → 逐项结果与汇总

导出：
Renderer 请求导出
  → main 调用 GET /api/opml/export
  → server 从 SQLite 生成确定性 OPML
  → main 原生 save dialog
  → 相邻临时文件 + rename 原子保存
  → Renderer 收到 saved / canceled / error
```

## 2. 包与进程职责

### `@agent-collab/contracts`

- 拥有 Folder、OPML preview/import/export、HTTP action result 和 IPC 可见结果的 Zod schema。
- `Feed` 增加 `folderId: string | null`，让来源与文件夹关系跨 HTTP/IPC 保持单一解释。
- 不包含 Electron 文件路径、SQLite 行名或 server parser 类型。

### `@agent-collab/server`

- 拥有 OPML 文档解析、序列化、预检、逐项导入、文件夹持久化和 HTTP 路由。
- 复用 `FeedService.createFeed` 完成真实安全抓取、解析、去重和 Feed/Entry 创建。
- SQL 只进入 `src/db/` repository；route 只解析契约和映射错误。

### `@agent-collab/desktop`

- main process 拥有原生 open/save dialog、文件读取、原子写入和单个待确认导入会话。
- IPC handler 通过 `LocalServiceManager.request` 调用 sidecar；Renderer 不知道路径、端口、token 或 OPML 原文。
- Renderer 只展示预览、导入结果、导出结果和只读文件夹树。

## 3. 运行时契约

### 3.1 Folder

```ts
type Folder = {
  id: string;
  parentId: string | null;
  name: string;
  createdAtMs: number;
};
```

Folder 列表返回扁平、稳定排序的数据；Renderer 按 `parentId` 组树。`Feed.folderId` 指向一个 Folder 或 null。

### 3.2 HTTP

- `POST /api/opml/preview`，请求 `{ document: string }`。
- `POST /api/opml/import`，请求 `{ document: string }`。
- `GET /api/opml/export`，返回 `{ document: string, suggestedFileName: string }`。
- `GET /api/folders`，返回 `{ folders: Folder[] }`。

预检 item：

```ts
type OpmlPreviewItem = {
  index: number;
  title: string | null;
  xmlUrl: string | null;
  siteUrl: string | null;
  folderPath: string[];
  status: 'candidate' | 'duplicate' | 'invalid';
  existingFeedId: string | null;
  error: { code: string; message: string } | null;
};
```

预检汇总明确命名为 `candidateCount`，UI 文案使用“预计新增”，不把它写成成功数量。

导入 item：

```ts
type OpmlImportItem = {
  index: number;
  normalizedUrl: string | null;
  folderPath: string[];
  status: 'created' | 'duplicate' | 'failed';
  feedId: string | null;
  error: { code: string; message: string } | null;
};
```

导入汇总为 `createdCount / duplicateCount / failedCount`。HTTP envelope 继续携带本次 request id；逐项错误不伪造独立 request id。

### 3.3 Desktop IPC

- `opml.selectImportFile()` → `canceled | selected`；selected 包含随机 session id、文件名和 preview，不包含路径或 document。
- `opml.confirmImport({ sessionId })` → 导入结果；session 不匹配时显式失败。
- `opml.cancelImport({ sessionId })` → 清除对应 pending session；重复或过期 id 显式失败。
- `opml.exportToFile()` → `canceled | saved`；saved 只返回文件名，不返回完整路径。
- `opml.listFolders()` → 已解析 Folder 列表。

main process 同时只持有一个 `PendingOpmlImport`。选择新文件显式替换旧 pending；确认成功或取消后清除。请求级失败保留 pending，允许用户明确重试，不设置任意超时或静默丢弃。

## 4. OPML 文档边界

- 新增 server 直接依赖 `fast-xml-parser@5.10.0`，不依赖 feedsmith 的传递依赖。
- 解析前以具名检查拒绝大小超过 `OPML_MAX_DOCUMENT_BYTES = 5 * 1024 * 1024` 的输入，以及大小写不敏感的 `<!DOCTYPE` / `<!ENTITY`。
- parser 禁止自定义实体处理，保留 attributes，关闭数值/布尔自动转换；OPML 字段始终按字符串读取。
- 只接受根 `opml`、有效 `body` 和 outline 树。没有有效订阅的合法空 OPML 可用于导出回读；导入预检将其显示为 0 项而不是伪造数据。
- Feed outline 以非空 `xmlUrl` 为准；`text/title`、`htmlUrl` 可选。无 `xmlUrl` 的 outline 作为文件夹节点。
- 嵌套路径使用清理后的非空名称；名称只做首尾空白归一化，不改写用户大小写或内容。
- 同一文档内规范化 URL 重复时，首次出现拥有候选位置，后续项标记 duplicate；数据库已有 URL 同样标记 duplicate。
- preview 只比较请求 URL。若不同请求 URL 最终重定向到已存在 canonical URL，preview 仍可能显示 candidate，最终 import 以 FeedService 的 duplicate 结果为准。

## 5. SQLite 与事务

新增向前迁移：

```sql
CREATE TABLE folders (
  id TEXT PRIMARY KEY,
  parent_id TEXT REFERENCES folders(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  path_key TEXT NOT NULL UNIQUE,
  created_at_ms INTEGER NOT NULL
);

ALTER TABLE feeds
  ADD COLUMN folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL;
```

- `path_key` 使用文件夹段数组的确定性 JSON 编码，避免斜杠等分隔符碰撞；它是内部唯一键，不跨契约暴露。
- 一个 Feed 最多属于一个文件夹；根级 Feed 的 `folder_id` 为 null。
- `FeedRepository.createFeed` 接受可选 `folderPath`。远程抓取和解析完成后，repository 在同一 SQLite transaction 中按路径 get-or-create Folder、插入 Feed 和 Entries。
- 任何 folder/feed/entry 写入失败都回滚该订阅；失败项不会留下空文件夹。
- 重复订阅不进入创建 transaction，不移动既有 Feed，也不创建导入文件中的新 Folder。
- P1 不提供删除或编辑 Folder，因此 `ON DELETE` 只建立数据完整性边界，不创建未使用命令。

导出按完整 folder path、Feed title、Feed URL、Feed id 稳定排序；不承诺保留原 OPML outline 顺序。空文件夹不会长期保存，也不会出现在导出中。

## 6. 预检与导入服务

### 6.1 Preview

1. 契约验证 document 大小。
2. 解析完整 OPML；文档级错误直接失败。
3. 规范化每个 item URL。
4. 对文档内和数据库执行重复检查。
5. 返回 folder/subscription/candidate/duplicate/invalid 数量及逐项详情。

该路径不得调用 fetcher、FeedService.createFeed 或任何写 repository。集成测试用真实 fixture server 请求计数断言为零，并比较 SQLite 前后快照。

### 6.2 Import

1. 重新解析 main 内存中与 preview 相同的 document，避免信任 Renderer 回传结构。
2. 按原文稳定顺序逐项执行，避免一次批量导入制造无界网络并发。
3. invalid 直接记录 failed；本地重复或 FeedService duplicate 记录 duplicate。
4. candidate 调用 `FeedService.createFeed(request, { folderPath })`。
5. 单项错误记录稳定 code/message 后继续下一项；未知内部错误继续抛出，不能吞成普通 failed。
6. 返回最终逐项结果与汇总；最终结果而非 preview 是事实来源。

再次导入同一文件是恢复路径：已成功项变为 duplicate，先前失败项重新执行真实订阅。

## 7. Electron 文件与会话边界

- open dialog 只接受单个 `.opml` / `.xml` 文件；扩展名只用于选择器，内容仍由契约和 parser 验证。
- main 读取 Buffer 后先按字节上限检查，再以 UTF-8 解码；读取错误原样进入可见 IPC 错误。
- pending session 保存 `{ id, fileName, document }`，不保存到磁盘、日志或 Renderer。
- preview dialog 关闭时调用 cancel；importing 状态禁止关闭，避免用户误以为网络操作已取消。
- export 先从 server 获得 document，再显示 save dialog。用户确认后写入同目录随机临时文件并 rename 到目标；写入、rename 或清理失败都显式抛出。
- 保存成功 toast 只显示文件名；取消不显示成功，失败保留可见错误。

## 8. UI 行为

- 来源管理模式增加真实“导入 OPML”“导出 OPML”动作，不建立设置页。
- 导入 Dialog 状态：选择中 → preview → importing → result；preview 展示文件夹数、订阅数、预计新增、已存在、无效项和逐项问题。
- result 展示 created/duplicate/failed 汇总及失败项；重新选择同一文件可安全重试。
- Sidebar 的 Sources 区域展示只读嵌套 Folder；选择 Folder 后，中栏只显示该 Folder 直接拥有的来源。P1 不递归合并子文件夹来源，避免隐式筛选语义；子文件夹分别可选。
- 不出现新建、改名、删除、拖拽、移动或排序 Folder 的按钮。
- 导入成功后重新查询 folders/feeds，保持当前选择；被删除或不存在的选择回退到“全部来源”。

## 9. 错误与兼容

稳定领域错误至少覆盖：

- `OPML_DOCUMENT_TOO_LARGE`
- `OPML_INVALID_DOCUMENT`
- `OPML_NO_SUBSCRIPTIONS`（仅当确认导入空文档时使用；preview 可返回 0）
- `OPML_IMPORT_SESSION_NOT_FOUND`
- `OPML_FILE_READ_FAILED`
- `OPML_FILE_WRITE_FAILED`

现有 Feed 错误继续用于逐项结果。既有数据库通过新 migration 幂等升级，`folder_id` 默认为 null；直接订阅、刷新、entries、媒体和打包 sidecar 路径保持兼容。

## 10. 测试与回滚

- Contracts parser/serializer unit：覆盖所有合法结果、枚举、计数一致性、关键非法结构、嵌套、特殊字符、空文档、DTD/entity、重复 URL、5 MiB 边界和确定性回读。
- Server integration：使用真实临时 SQLite 覆盖 migration、层级、唯一 path、原子 create、回滚、重开和既有 Feed `folderId=null`；使用受控本地 HTTP fixture 证明 preview 零上游请求/零写入，确认 import 后产生真实请求，并覆盖混合结果、确定性 export 和错误 request id。
- Desktop coordinator/action/UI unit：注入 Electron dialog、filesystem 和 local-service 边界，覆盖 session 替换、取消、重试、原子保存、错误传播、Renderer 无路径/原文泄漏，以及 preview/result/只读文件夹 UI。
- 现有通用打包应用测试只覆盖启动与 sidecar smoke，不属于 OPML 验收范围；本任务不新增专用打包测试流程。产品运行时仍使用真实原生 open/save dialog。

回滚应用代码时保留 folders 表与 nullable folder_id 不影响既有 Feed；不得通过回写 migration 删除用户数据。根 `design.md` 保持只读，规划时 SHA-256 为 `9dc8f1c5115a1a79d104699732136872e1e97ed1a894ae89da62cda37913e3b4`。
