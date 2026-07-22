# 文件夹编辑与 OPML TDD 实施计划

## 1. Preflight

- [x] 用户已授权并行启动；已读取 foundation 基线，并确认 collections/batch 对共享 reading 热区的所有权。
- [x] 读取 OPML shared spec 和跨层 specs，运行 folder/opml/reading 基线。

## 2. Slice A：Folder contracts 与事务写入

### Red
- [x] contracts 覆盖 create/rename/move/delete/move-feed 合法与非法数据。
- [x] repository 覆盖根/子创建、同级重名、子树 rename/move、循环、临时 key 回滚和重启。
### Green / Refactor
- [x] 扩展 FolderRepository/Service；树验证与 path 重算只有一个实现。

## 3. Slice B：安全删除与 Feed 移动

### Red
- [x] 覆盖空删除、直接 Feed、直接 child、两者同时存在、missing folder/feed、root move。
### Green / Refactor
- [x] 返回真实阻塞计数；所有 mutation 在 transaction 内执行。

## 4. Slice C：递归阅读范围

### Red
- [x] page/count/mark-all preview/commit 以相同多层 fixture 覆盖直接、后代、空 folder 和归档排除。
### Green / Refactor
- [x] 将 recursive CTE primitive 接入 ReadingRepository 与 `ReadingScope.folder`。

## 5. Slice D：空文件夹 OPML 往返

### Red
- [x] parser/preview 覆盖空叶子、只有 child 的 folder、重复路径、特殊字符和零写入。
- [x] import/export 覆盖确认创建、Feed 失败仍保留确认层级、确定性 round trip。
### Green / Refactor
- [x] 扩展 OPML document/service/contracts，不放宽既有 DTD/entity/size/file-session 边界。

## 6. Slice E：HTTP/IPC/UI

### Red
- [x] route/action 测试领域错误、request id 和共享 schema。
- [x] UI 覆盖 disclosure 与选择独立、菜单/Dialog、失败不搬树、成功重读、递归列表和计数。
### Green / Refactor
- [x] 接通 mutations 与树交互；不添加拖拽或批量移动。

## 7. Verification

- [x] contracts/server/desktop 各自 typecheck + test:run。
- [x] OPML production parser round-trip 与 preview 零请求/零写入集成测试。
- [x] `bun run check`
- [x] `git diff --check`
- [x] `trellis-check` 与 folder/OPML spec 更新完成。
