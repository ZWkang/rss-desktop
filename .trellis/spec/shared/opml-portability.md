# OPML 订阅迁移闭环

## 1. Scope / Trigger

- 触发条件：变更 Folder/Feed 契约、OPML parser/serializer、Folder/Feed SQLite 结构、OPML HTTP 路由、Electron 原生文件操作、IPC/action 或来源区文件夹 UI。
- OPML 只迁移订阅与文件夹归属，不迁移文章、阅读状态、媒体缓存、设置或 AI 数据。
- 这是 `contracts -> server -> authenticated loopback -> Electron main -> IPC -> Renderer` 的跨层闭环。Renderer 不拥有文件路径、OPML 原文、sidecar 端口或 token。

## 2. Signatures

- HTTP：`POST /api/opml/preview`、`POST /api/opml/import`、`GET /api/opml/export`、`GET /api/folders`。
- Desktop IPC：`opml.selectImportFile`、`opml.confirmImport({ sessionId })`、`opml.cancelImport({ sessionId })`、`opml.exportToFile`、`opml.listFolders`。
- SQLite：`folders(id, parent_id, name, path_key, created_at_ms)`；`path_key` 是完整文件夹路径的 JSON 编码并全局唯一；`feeds.folder_id` 可空并外键指向 `folders.id`。Feed 至多属于一个文件夹。
- 文件边界：main process 使用原生 open/save dialog；导出先写目标同目录的独占临时文件，再以 rename 原子替换目标。

## 3. Contracts

- Folder、`Feed.folderId`、OPML preview/import/export、HTTP action result 和 IPC result 的唯一 schema/type 来源是 `@agent-collab/contracts`。
- OPML request 形状严格为 `{ document: string }`。`document` 必须非空，按 UTF-8 字节不超过共享常量 `OPML_MAX_DOCUMENT_BYTES`（5 MiB）；server 与 desktop 不得复制该数值。
- preview item 状态为 `candidate | duplicate | invalid`；“candidate”只表示本地尚无同 URL，不承诺网络订阅成功。
- import item 状态为 `created | duplicate | failed`。同一次导入中，规范化 URL 的首次出现独占网络尝试与文件夹位置；后续项一律为 duplicate。若首次尝试失败，后续 duplicate 的 `feedId` 为 `null`，恢复必须发起新的导入请求。
- 已存在 Feed 的重复导入保持原 `folderId`，不得借 OPML 静默移动来源。只有实际创建 Feed 时才在同一事务内创建或复用其文件夹路径。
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
| 合法空 body 确认导入 | `422 OPML_NO_SUBSCRIPTIONS`，不能报告成功 |
| 非 HTTP(S)、带凭据或不可规范化的 `xmlUrl` | 单项 `invalid` / `failed`，不让合法文档整体伪装成功 |
| 同文档或数据库重复 URL | 单项 `duplicate`；数据库已有项携带真实 Feed ID |
| 已知 Feed 抓取/解析错误 | 单项 `failed`，其他项继续；未知异常继续上抛并终止请求 |
| Folder 缺失父级、重复 ID 或环 | repository、export 和 Renderer 边界显式失败，不截断路径或隐藏节点 |
| 原生 dialog 取消 | 明确 `canceled`，无成功 toast、网络或数据库副作用 |
| 文件读取、写入、rename 或 cleanup 失败 | 显式 IPC 错误；消息不得泄露完整文件路径 |
| session 不存在、已替换或确认并发 | 显式 `OPML_IMPORT_SESSION_NOT_FOUND` 或进行中的同一 Promise；不得重复导入 |

解析必须先用严格 XML 1.0 parser 验证完整文档，再做结构提取；关闭 boolean attributes，并在解析前拒绝 DTD/实体声明。serializer 生成后也必须通过严格 XML 验证，不能输出项目自身宽松解析器才接受的文档。

## 5. Good / Base / Bad Cases

- Good：选择嵌套 OPML 后先看到准确 preview；确认后逐项真实订阅，重启仍恢复层级；导出文件由 server parser 回读得到等价订阅树。
- Base：根级 Feed、空文件夹、特殊 XML 字符、重复 URL 和合法空订阅均有确定结果；文件夹筛选只显示直接属于该文件夹的 Feed，不递归混入子目录。
- Bad：boolean attribute、未知实体、XML 1.0 控制字符、超限多字节文档、损坏 Folder 图、失效 session、读取/rename/cleanup 失败都必须显式失败。

## 6. Tests Required

- Contracts 与 parser/serializer unit：覆盖 Folder 图完整性、5 MiB UTF-8 边界、状态与计数一致性、IPC 路径/原文隔离，以及 OPML 2.0、嵌套与根级来源、确定排序、round-trip、DTD/ENTITY、非法字符和导入/导出超限。
- Server integration：使用真实临时 SQLite 和受控本地 HTTP fixture；断言 preview 不产生任何上游请求或数据库写入，确认 import 后产生真实请求，并覆盖迁移、重开、事务回滚、混合结果、同轮重复、下一轮恢复和未知错误上抛。至少一条 public route test 必须使用真实 FeedService 和受控 fixture，在同一流程中完成嵌套 OPML import、断言正上游请求、关闭并重开同一文件数据库、验证 `Feed.folderId` 层级，以及 export 后由 production parser 回读等价树。
- Desktop unit：注入 Electron dialog、filesystem 和 local-service 边界，覆盖取消/读写失败、UTF-8 字节上限、pending session 替换/重试/并发、原子导出、错误路径脱敏、action/IPC 契约解析，以及 Renderer 的 preview/confirm/result 状态机和只读文件夹筛选。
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
```
