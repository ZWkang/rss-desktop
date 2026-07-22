# 文件夹编辑与 OPML 技术设计

## 1. Existing schema strategy

复用 `folders(id,parent_id,name,path_key,created_at_ms)` 与 `feeds.folder_id`，不重写 `003_opml_folders`。新增 migration 只增加同级查询/来源归属所需索引；`path_key = JSON.stringify(name path)` 继续是跨层不公开的唯一派生键。

每次 create/rename/move 先加载完整 folder tree，验证父引用、环、同级同名和目标冲突，再在一个 transaction 内写入。移动/改名需要重新计算自身及全部后代 path_key：先把受影响行改为 transaction 内不可见的临时唯一 key，再按从父到子的顺序写入最终 key，避免 UNIQUE 中间冲突。任何一步失败整笔回滚。

## 2. Public interface under test

contracts 新增：

- create folder `{ parentId, name }`、rename `{ folderId, name }`、move `{ folderId, parentId }`。
- move feed `{ feedId, folderId }`，`folderId=null` 表示根级。
- delete folder result；非空错误包含 `directFeedCount`、`directChildFolderCount`。
- folder reading scope 正式加入 `ReadingScope`，沿用 reading page/count/preview scope command/result。
- OPML preview/import 数据增加确定性的 `folderPaths` 或等价 Folder outline 结构，足以表达无 Feed 的空层级。

HTTP 层在 `/api/folders` 暴露 POST、PATCH、DELETE，在 `/api/feeds/:feedId/folder` 暴露移动；desktop 通过 opml/folder IPC/actions 访问，不把 SQL/tree 算法放入 main/Renderer。

## 3. Recursive reading scope

ReadingRepository 使用 recursive CTE 从指定 folder id 得到自身与后代 ids，再 JOIN feeds/entries/states。page、unread count 和 mark-all-read preview/commit 调用同一个内部 `resolveFolderFeedScope` SQL 片段或 repository primitive，禁止三套递归定义漂移。

folder 阅读流排除归档并按 Entry 入库时间稳定分页。不存在 folder 显式返回 NOT_FOUND；合法空 folder 返回空页与 0 count。

## 4. OPML empty-folder round trip

扩展现有 parse result，让每个无 `xmlUrl` 的 folder outline 都产出规范化 path，包含空叶子与只有子目录的父节点。preview 返回 folderPaths 并保持零网络、零写入。confirm import 先在事务中 get-or-create 全部 folderPaths，再逐项复用现有 FeedService；因此即使某个 Feed 抓取失败，用户确认过的文件夹层级仍是明确持久化结果，不伪装成 Feed 成功。

export 同时读取完整 folders 与 feeds，按 folder path、Feed title/url/id 稳定构树；无 Feed 节点也序列化。production parser 对 export 回读后 folderPaths 与 feed placements 等价。

## 5. Desktop interaction

树节点包含独立 disclosure button 与 scope button。菜单提供新建子文件夹、改名、移动、删除；来源菜单提供移动到 folder/root。Dialog 提交期间禁用重复提交，失败保持打开并展示 request id；成功重读 folders/feeds/counts，随后按真实 id 保持当前选择，不存在时清空到收件箱并说明原因。

## 6. Mock boundaries

- tree validation/repository/recursive scope/OPML persistence：真实 SQLite，不 mock recursive CTE 或 transaction。
- OPML 网络：preview 使用受控 fixture request count 断言为零；import 才允许本地 fixture fetch。
- route/IPC/action：只 mock相邻 I/O，响应经 contracts。
- UI：mock folder/opml/reading actions；不 mock tree builder 的输入完整性检查。

## 7. Rollback

不删除任何 folder 或重写旧 migration。应用回滚可继续按 P1 只读方式显示非空/空 folders；新增树索引无行为副作用。
