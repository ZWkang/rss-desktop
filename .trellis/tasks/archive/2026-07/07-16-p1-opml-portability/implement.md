# P1 OPML 导入导出实施计划

## 1. 开始前保护边界

- [x] 确认当前实施目标是本子任务，状态仍为 planning 时不得写产品代码。
- [x] 读取 `.trellis/spec/shared/index.md`、contracts/server/desktop 目标规范与跨层/复用指南。
- [x] 记录根 `design.md` SHA-256，必须保持 `9dc8f1c5115a1a79d104699732136872e1e97ed1a894ae89da62cda37913e3b4`；本任务不编辑该文件。
- [x] 确认条件请求、调度、网页发现任务的工作区状态，避免重叠修改 Feed schema/service 时覆盖并发改动。
- [x] 运行 contracts、server、desktop 最窄基线测试和 `git diff --check`。

## 2. 行为切片 A：Contracts

### Red

- [x] 为 Folder、Feed.folderId、OPML document request、preview item/summary、import item/summary、export document、HTTP action result 和 desktop IPC result 写合法/非法解析测试。
- [x] 覆盖计数非负、枚举、nullable 字段、URL、session id、空/超限 document 和不一致结果。

### Green / Refactor

- [x] 在 `@agent-collab/contracts` 增加唯一 schema/type 来源，不创建 server/desktop 平行接口。
- [x] 更新现有 Feed fixtures，使既有来源明确使用 `folderId: null`。
- [x] 运行 contracts test/typecheck，并用 `rg` 检查所有 Feed 生产者/消费者。

## 3. 行为切片 B：OPML parser 与 serializer

### Red

- [x] 新建纯 parser tests：OPML 2.0、嵌套 folder、根级 feed、title/text、htmlUrl/xmlUrl、特殊字符、同文档重复和空 body。
- [x] 写非法测试：超过 5 MiB、DOCTYPE、ENTITY、畸形 XML、错误根、缺少 body、非法/非 HTTP(S) xmlUrl。
- [x] 写 serializer tests：确定排序、XML 转义、空订阅、嵌套树和 parse → serialize → parse 等价。

### Green / Refactor

- [x] 将 `fast-xml-parser@5.10.0` 和严格 XML validator 声明为 server 直接依赖。
- [x] 实现共享 `OPML_MAX_DOCUMENT_BYTES`、预扫描安全检查、严格 XML validator、parser、normalizer 和 serializer；不执行网络。
- [x] 运行 parser 最窄测试，确认没有传递依赖导入或实体处理回退。

## 4. 行为切片 C：Folder migration 与 repository

### Red

- [x] 为新 migration 写真实临时 SQLite 测试：旧库升级、重复 initialize、外键、folderId=null 和重开。
- [x] 为 FolderRepository 写嵌套路径、JSON path key、同路径复用、同名不同父级、稳定列表和非法层级测试。
- [x] 为 FeedRepository 原子创建写成功、folder 失败、feed 冲突、entry 失败和事务回滚测试。

### Green / Refactor

- [x] 新增向前 migration：folders + feeds.folder_id；不改写既有 migration ID。
- [x] 实现 FolderRepository 和 FeedRepository 可选 folderPath 事务。
- [x] 更新 Feed row/select/bindings 与 list/get/create 路径，保证所有响应通过共享 schema。
- [x] 运行 db/client、folder repository、feed repository 全部测试。

## 5. 行为切片 D：Preview、Import 与 Export service

### Red

- [x] preview 测试覆盖 candidate/duplicate/invalid、同文件重复、数据库重复、0 项和稳定汇总。
- [x] 用真实 HTTP fixture 请求计数和 SQLite 快照断言 preview 无网络、无写入。
- [x] import 测试覆盖 created/duplicate/failed 混合结果、顺序执行、canonical redirect duplicate、未知错误上抛和再次导入恢复。
- [x] export 测试覆盖根级/嵌套来源、确定排序、空库和 round-trip。

### Green / Refactor

- [x] 建立 OpmlService；preview 只用 parser/repository，import 逐项复用 FeedService，export 只用 repository/serializer。
- [x] 给 FeedService.createFeed 增加内部可选 folderPath，不改变现有 HTTP create request。
- [x] 只把已知 FeedService/OPML item 错误放入逐项结果；未知错误保持失败暴露。
- [x] 运行 service 与 Feed 回归测试。

## 6. 行为切片 E：HTTP 路由

### Red

- [x] 为 `POST /api/opml/preview`、`POST /api/opml/import`、`GET /api/opml/export`、`GET /api/folders` 写成功、无效 JSON、契约错误、领域错误和 request id 测试。
- [x] 更新 API/service index endpoint 断言。

### Green / Refactor

- [x] 注册 opml/folders routes，通过共享 schema 解析输入与输出。
- [x] 复用现有 error response；补齐明确 OPML 状态映射，不在 route 写 parser/SQL。
- [x] 运行 server route、app、server smoke 和 typecheck。

## 7. 行为切片 F：Electron 文件协调与 IPC

### Red

- [x] 为 pending import coordinator 写选择、替换、session 不匹配、取消、请求失败保留、成功清理测试。
- [x] 为 open/save dialog 写 canceled、读取失败、超限、UTF-8、写入失败、rename 失败和清理失败测试。
- [x] 为 `ipc.opml` handlers/actions 写 contract 解析、sidecar path、错误传播和不返回完整路径/document 断言。

### Green / Refactor

- [x] 在 main process 建立 OpmlFileCoordinator，注入 dialog/fs/localService 便于边界测试。
- [x] 将 coordinator 放入 IPC context，注册 opml router/actions；Renderer 不导入 Electron/Node。
- [x] 实现相邻临时文件 + rename 保存，取消不显示成功，失败不吞错。
- [x] 运行 desktop main/IPC/action 最窄测试。

## 8. 行为切片 G：Preview、结果与只读文件夹 UI

### Red

- [x] 为来源管理入口写导入/导出可访问按钮、服务未就绪、选择取消和错误状态测试。
- [x] 为 preview Dialog 写计数、逐项 invalid/duplicate、取消零副作用、确认锁定和 importing 禁止关闭测试。
- [x] 为 result 写 created/duplicate/failed 汇总、失败项和重新选择文件恢复测试。
- [x] 为 Folder tree 写嵌套、选择直接来源、空 folder 不出现、Feed.folderId=null 和无编辑按钮测试。

### Green / Refactor

- [x] 在现有来源管理模式挂载导入/导出动作，不新增设置页或 Dashboard card。
- [x] 实现 preview/import/result 状态机；成功/info 使用短暂 toast，partial/error 保持可见。
- [x] 加载 folders 与 feeds，构建只读树并按直接 folderId 筛选来源。
- [x] 导入完成后重新查询真实 folders/feeds，保持或明确回退 selection。
- [x] 运行 FeedWorkspace 全部 unit tests 和可访问性语义检查。

## 9. 测试与验证边界

- [x] `bun run --cwd packages/contracts typecheck && bun run --cwd packages/contracts test:run`
- [x] `bun run --cwd packages/server typecheck && bun run --cwd packages/server test:run`
- [x] `bun run --cwd packages/desktop typecheck && bun run --cwd packages/desktop test:run`
- [x] Contracts parser/serializer unit tests 覆盖共享契约、严格解析、确定性序列化和 round-trip。
- [x] Server integration tests 使用真实临时 SQLite 与受控本地 HTTP fixture，证明 preview 不产生上游请求，确认 import 后产生真实请求。
- [x] Public route durability test 使用真实 FeedService 和受控本地 HTTP fixture，在同一流程中覆盖嵌套 OPML import 的正上游请求、关闭并重开文件型 SQLite、`Feed.folderId` 层级恢复，以及 export 后由 production parser 回读等价树。
- [x] Desktop coordinator/action/UI unit tests 注入 Electron dialog、filesystem 与 local-service 边界，覆盖文件会话、错误传播和可见状态。
- [x] 删除专用打包测试 harness、其 unit tests/config，以及仅由该 harness 使用的 server verifier/config 和 package scripts。

> OPML 完成边界止于上述 unit/integration tests。现有通用打包应用测试只覆盖启动与 sidecar smoke，不属于 OPML 验收覆盖，也不在本轮运行。

## 10. 收口

- [x] 对 `prd.md` 执行 convergence pass，确认无 TBD、无已解决开放问题、无重复事实丢失。
- [x] 用 `trellis-check` 检查 spec compliance、跨层数据流、复用、测试与残留。
- [x] 将最终成立的 OPML、Folder、Electron 文件边界和验证规则写入 `.trellis/spec/`；不编辑根 `design.md`。
- [x] `bun run check`
- [x] `git diff --check`
- [x] 复核 `design.md` hash 未变化；暂存区只包含本任务文件与 `routes/feeds.test.ts` 的 OPML hunks，其他并行改动继续留在工作区；没有模拟成功、静默降级、任意文件路径 IPC 或未接通按钮。

## 11. 回滚点

- Contracts/parser 可在 migration 前独立回滚。
- Migration 一旦进入真实用户库只向前保留；回滚应用代码不得删除 folders 或 folder_id 数据。
- HTTP/IPC/UI 可以独立移除，但不能把 Renderer 直读文件、直连 sidecar 或示例 OPML 作为临时替代。
- 导入中任何未知异常保持失败并停止请求；不得以跳过损坏状态换取表面完成。
