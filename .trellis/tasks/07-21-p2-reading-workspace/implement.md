# P2 阅读工作台父任务实施协调计划

## 1. 启动门

- [x] 用户复核父任务与六个子任务的 PRD/design/implement，并明确确认共同理解。
- [x] 用户另行明确授权启动第一个子任务；父任务本身不运行 `task.py start`。
- [x] 所有任务在授权前保持 `planning`，未写产品实现代码。

## 2. 并行实施波次

1. 基线流：`07-22-p2-reading-state-foundation` 完成纵向实现，主会话复验全量质量门。
2. 第一波并行：`07-22-p2-reading-collections-batch`、`07-22-p2-folder-editing-opml`、`07-22-p2-reading-position-restore` 分别推进状态、文件夹、位置所有权内的 TDD 切片。
3. 槽位接续：`07-22-p2-basic-search` 在任一实现槽释放后启动；先完成搜索投影与 server 纵向切片，再接入最终 ReadingEntry/UI。
4. 格式稳定后：`07-22-p2-reading-data-portability` 可先完成纯 contract/serializer，恢复事务与文件协调等待 state/position/folder 集成检查点。
5. 父任务跨子任务验收。

每个子任务开始前读取当时最新 spec 和工作树，不得回退其他并行流改动。共享 contracts、schema、路由/IPC 聚合和 `FeedWorkspace` 按 design.md 的所有权协调；依赖未稳定的接线明确延后，不创建占位接口。

## 3. 父任务可观察验收切片

### Slice A：旧库升级与状态独立

- Public interface：SQLite initialize、reading entry list、Feed refresh。
- 观察：旧 Entry 全部已读；新 Entry 未读；刷新既有 Entry 后状态、收藏、位置不变。
- Mock boundary：无数据库 mock，使用真实临时文件 SQLite；上游 Feed 仅使用受控本地 fixture server。

### Slice B：三栏阅读闭环

- Public interface：Renderer reading actions 与 `FeedWorkspace` 可访问操作。
- 观察：进入范围不自动选中；点击打开并尝试已读；失败不阻断正文；成功后中栏/右栏/计数一致。
- Mock boundary：组件测试只 mock Renderer action；action/IPC/HTTP 各层另有真实 contract 测试。

### Slice C：状态、批量与递归范围

- Public interface：state mutation、batch mutation、mark-scope-read、folder scope page/count。
- 观察：状态组合、排序、过滤、实际影响数、递归文件夹范围完全符合 PRD。
- Mock boundary：repository/service 测试用真实 SQLite，不 mock SQL；UI 只 mock action 返回的服务端确认结果。

### Slice D：位置、搜索与迁移

- Public interface：position save/get、search page、reading export/preview/restore。
- 观察：重启后通过 Entry 锚点恢复；搜索跨归档；备份按稳定身份匹配、预检零写入、恢复事务幂等。
- Mock boundary：Electron 文件测试注入 dialog/fs；server 测试用真实 SQLite；不 mock parser、匹配或 transaction。

### Slice E：OPML 与 P1 回归

- Public interface：OPML preview/import/export、订阅/刷新、正文安全链。
- 观察：空文件夹确定性往返；P1 三栏、分页、清洗、外链、媒体代理和诊断没有回归。
- Mock boundary：网络仅用本地 fixture；不使用公网测试隧道、SSH 或 System Events。

## 4. 子任务收口协议

每个子任务必须：

- 先按 implement.md 的 Red → Green → Refactor 切片执行。
- 运行 contracts/server/desktop 最窄验证、`bun run check`、`git diff --check`。
- 使用 `trellis-check` 复核 manifest 中 spec、跨层数据流、错误暴露和测试边界。
- 把稳定成立的新约束写回 `.trellis/spec/`，完成后独立归档；并行流在集成检查点消费最新 spec。

## 5. 父任务最终完成门

- [x] 六个子任务均 completed/archived，并行所有权、集成检查点和提交可追踪。
- [x] Parent PRD R7–R27 的每项行为均有至少一个跨层或用户可见测试证据。
- [x] P3/P4 能力没有占位接口、空索引、模型调用或不可用控件。
- [x] `bun run check` 与 `git diff --check` 通过。
- [x] 根 `design.md` 未修改；无静默降级、模拟成功或吞错。

## 6. 最终集成证据

父任务在干净 `HEAD=e22404c` 上完成独立 `trellis-check`，未使用工作区中另行保留的未提交改动：

| Child | Work commit | Archive commit |
| --- | --- | --- |
| `07-22-p2-reading-state-foundation` | `6f821af` | `3dd495f` |
| `07-22-p2-folder-editing-opml` | `6f821af` | `3dd495f` |
| `07-22-p2-reading-collections-batch` | `f2848b8` | `d1e5fac` |
| `07-22-p2-reading-position-restore` | `4fd587e` | `8117671` |
| `07-22-p2-basic-search` | `865518d` | `7f53977` |
| `07-22-p2-reading-data-portability` | `95ca6b7` | `398edce` |

- R7–R27 已逐项映射到 contracts、真实 SQLite repository/service/route、Renderer action/组件或 packaged Electron 测试；旧库升级、阅读状态/批量、递归 Folder、位置恢复、跨归档搜索、OPML 空文件夹和阅读数据事务恢复均有公共边界证据。
- P1 订阅、刷新、分页、HTML 清洗、安全外链、媒体代理/缓存、诊断与完整重启回归通过。
- `bun run check`：Contracts 64、Server 260、Desktop 136、CLI 5、Root 9，共 474 项通过。
- desktop package 通过，packaged Electron E2E 2/2 通过，`git diff --check` 通过，无遗留 Electron/sidecar 进程。
- 根 `design.md` 的 blob 与基线一致；生产源码未发现 P3/P4 FTS、分词、向量、embedding、模型调用或不可用入口。
