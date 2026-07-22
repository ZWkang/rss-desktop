# OPML 订阅迁移闭环

## 1. Scope / Trigger

- 触发条件：变更 Folder/Feed 契约、OPML parser/serializer、Folder/Feed SQLite 结构、OPML HTTP 路由、Electron 原生文件操作、IPC/action 或来源区文件夹 UI。
- OPML 只迁移订阅与文件夹归属，不迁移文章、阅读状态、媒体缓存、设置或 AI 数据。
- 这是 `contracts -> server -> authenticated loopback -> Electron main -> IPC -> Renderer` 的跨层闭环。Renderer 不拥有文件路径、OPML 原文、sidecar 端口或 token。

## 2. Signatures

- HTTP：`POST /api/opml/preview`、`POST /api/opml/import`、`GET /api/opml/export`、`GET|POST /api/folders`、`PATCH|DELETE /api/folders/:folderId`、`PATCH /api/feeds/:feedId/folder`。
- Desktop IPC：`opml.selectImportFile`、`opml.confirmImport({ sessionId })`、`opml.cancelImport({ sessionId })`、`opml.exportToFile`；Folder 编辑走 `folder.listFolders/createFolder/renameFolder/moveFolder/deleteFolder/moveFeedToFolder`。
- SQLite：`folders(id, parent_id, name, path_key, created_at_ms)`；`path_key` 是完整文件夹路径的 JSON 编码并全局唯一；`feeds.folder_id` 可空并外键指向 `folders.id`。Feed 至多属于一个文件夹。
- 文件边界：main process 使用原生 open/save dialog；导出统一使用目标同目录 `open('wx') -> write -> sync -> close -> rename`。失败只清理已确认由本次创建的临时文件，永不删除目标，并显式保留 close/cleanup 错误。

## 3. Contracts

- Folder、Folder mutation、`Feed.folderId`、OPML preview/import/export、HTTP action result 和 IPC result 的唯一 schema/type 来源是 `@agent-collab/contracts`。
- mutation request 分别为 `{ parentId, name }`、`{ folderId, name }`、`{ folderId, parentId }`、`{ folderId }`、`{ feedId, folderId }`；`parentId/folderId = null` 明确表示根级。名称非空、不得带首尾空白，未知字段被拒绝。
- OPML request 形状严格为 `{ document: string }`。`document` 必须非空，按 UTF-8 字节不超过共享常量 `OPML_MAX_DOCUMENT_BYTES`（5 MiB）；server 与 desktop 不得复制该数值。
- preview item 状态为 `candidate | duplicate | invalid`；“candidate”只表示本地尚无同 URL，不承诺网络订阅成功。
- import item 状态为 `created | duplicate | failed`。同一次导入中，规范化 URL 的首次出现独占网络尝试与文件夹位置；后续项一律为 duplicate。若首次尝试失败，后续 duplicate 的 `feedId` 为 `null`，恢复必须发起新的导入请求。
- 已存在 Feed 的重复导入保持原 `folderId`，不得借 OPML 静默移动来源。只有实际创建 Feed 时才在同一事务内创建或复用其文件夹路径。
- preview/import 通过 `folderPaths` 显式携带文档中的全部非根 Folder outline，包括没有 Feed 的空叶子和只有子 Folder 的中间节点；`summary.folderCount` 与该数组长度一致。folder-only 文档允许 `items=[]` 并可确认导入，真正的空 body 仍返回 `OPML_NO_SUBSCRIPTIONS`。
- 确认导入先在一个 SQLite transaction 内批量 get-or-create 全部 `folderPaths`，然后才逐项处理 Feed。Folder 批量失败整批回滚；Feed 抓取失败不能删除已确认的空 Folder 层级。导出遍历完整 Folder 图，按路径确定排序后再附加 Feed，确保空 Folder 可往返。
- serializer 必须把属性中的 tab、LF、CR 编码为数字字符引用以保持 round-trip，并且不得生成超过共享导入上限的文件；超限导出显式失败，不能写出本项目自己拒绝回读的 OPML。
- IPC 选择结果只返回 `fileName`、`sessionId` 和 preview；保存结果只返回 `fileName`。路径和 OPML 原文不得进入 Renderer 契约。

## 4. Validation & Error Matrix

| 条件 | 结果 |
| --- | --- |
| JSON、请求形状或空 document 非法 | `400 INVALID_REQUEST` |
| UTF-8 document 超过 5 MiB | `413 OPML_DOCUMENT_TOO_LARGE` |
| 当前全部订阅序列化后超过 5 MiB | `422 OPML_EXPORT_TOO_LARGE`，不打开保存对话框、不写文件 |
| DOCTYPE/ENTITY、非良构 XML、非法 XML 1.0 字符、错误根或缺少 body | `422` 且返回明确 `OPML_*` 错误 |
| 合法空 body 预检 | 返回 0 项 preview，不访问网络、不写数据库 |
| 合法空 body 且无 Folder 确认导入 | `422 OPML_NO_SUBSCRIPTIONS`，不能报告成功 |
| 只有显式 Folder、没有订阅 | preview 零网络/零写入；确认成功创建完整 Folder 图 |
| Folder/Feed mutation 请求非法 | `400 INVALID_REQUEST`，包含 request id |
| Folder、父 Folder 或 Feed 不存在 | `404 FOLDER_NOT_FOUND` / `FOLDER_PARENT_NOT_FOUND` / `FEED_NOT_FOUND` |
| 同级重名或移动成环 | `409 FOLDER_NAME_CONFLICT` / `FOLDER_MOVE_CYCLE` |
| 删除非空 Folder | `409 FOLDER_NOT_EMPTY`，包含直接 Feed 与直接 child Folder 的真实计数 |
| 非 HTTP(S)、带凭据或不可规范化的 `xmlUrl` | 单项 `invalid` / `failed`，不让合法文档整体伪装成功 |
| 同文档或数据库重复 URL | 单项 `duplicate`；数据库已有项携带真实 Feed ID |
| 已知 Feed 抓取/解析错误 | 单项 `failed`，其他项继续；未知异常继续上抛并终止请求 |
| Folder 缺失父级、重复 ID 或环 | repository、export 和 Renderer 边界显式失败，不截断路径或隐藏节点 |
| 原生 dialog 取消 | 明确 `canceled`，无成功 toast、网络或数据库副作用 |
| 文件读取、写入、rename 或 cleanup 失败 | 显式 IPC 错误；消息不得泄露完整文件路径 |
| session 不存在、已替换或确认并发 | 显式 `OPML_IMPORT_SESSION_NOT_FOUND` 或进行中的同一 Promise；不得重复导入 |

解析必须先用严格 XML 1.0 parser 验证完整文档，再做结构提取；关闭 boolean attributes，并在解析前拒绝 DTD/实体声明。serializer 生成后也必须通过严格 XML 验证，不能输出项目自身宽松解析器才接受的文档。

## 5. Good / Base / Bad Cases

- Good：选择嵌套 OPML 后先看到准确 preview；确认后一次事务持久化所有显式 Folder，再逐项真实订阅；重启仍恢复层级，导出文件由 server parser 回读得到等价订阅树。
- Base：根级 Feed、空文件夹、只有中间 Folder、folder-only 文档、特殊 XML 字符、重复 URL 和真正空文档均有确定结果；点击 Folder 名称读取自身与所有后代的递归文章流，disclosure 只控制展开。
- Bad：boolean attribute、未知实体、XML 1.0 控制字符、超限多字节文档、损坏 Folder 图、失效 session、读取/rename/cleanup 失败都必须显式失败。

## 6. Tests Required

- Contracts 与 parser/serializer unit：覆盖 Folder 图完整性、mutation request/error、`folderPaths` 去重与计数一致性、5 MiB UTF-8 边界、IPC 路径/原文隔离，以及 OPML 2.0、空 Folder、folder-only、嵌套与根级来源、确定排序、round-trip、DTD/ENTITY、非法字符和导入/导出超限。
- Server integration：使用真实临时 SQLite 和受控本地 HTTP fixture；断言 preview 不产生任何上游请求或数据库写入，folderPaths 批量创建单事务回滚，确认 import 后产生真实请求，并覆盖迁移、重开、Folder mutation 约束、混合结果、同轮重复、下一轮恢复和未知错误上抛。至少一条 public route test 必须使用真实 FeedService 和受控 fixture，在同一流程中完成嵌套 OPML import、断言正上游请求、关闭并重开同一文件数据库、验证 `Feed.folderId` 层级，以及 export 后由 production parser 回读等价树。
- Desktop unit：注入 Electron dialog、filesystem 和 local-service 边界，覆盖取消/读写失败、UTF-8 字节上限、pending session 替换/重试/并发、原子导出、错误路径脱敏、folder action/IPC 契约解析，以及 Renderer 的 preview/confirm/result、Folder CRUD/移动、安全删除、disclosure 与递归选择状态机。
- 现有通用打包应用测试只覆盖启动与 sidecar smoke，不属于 OPML 验收范围；本任务不新增专用打包测试流程。
- 收尾：运行最窄 OPML tests、相关 typecheck、保留文件的 formatter check 和 `git diff --check`。

## 7. Wrong vs Correct

### Wrong

```ts
// Renderer 传入任意路径，主进程据此读写。
await ipc.client.opml.confirmImport({ path: '/tmp/input.opml' });

// 首项失败后，同轮重复项换一个文件夹再次联网。
if (!created) await createFeed(duplicate.url, duplicate.folderPath);
```

### Correct

```ts
// Renderer 只确认 main process 已持有的短期会话。
await ipc.client.opml.confirmImport({ sessionId });

// 首次规范化 URL 拥有本轮唯一网络尝试；后续项稳定标记为 duplicate。
if (resolved.has(url)) return duplicateResult(resolved.get(url) ?? null);

// 所有显式 Folder 路径先在一个事务中完成，再开始逐项 Feed 导入。
folderRepository.getOrCreateFolderPaths(parsed.folderPaths);
```
