# P3 收尾证据

## 1. 当前漂移

- `BLUEPRINT.md` 当前状态仍写 P3 尚未启动，信息管理能力地图仍写六项能力尚未实现，路线表仍把 P3 标为后续。
- `ARCHITECTURE.md` 仍把阅读状态、搜索、网页正文提取、修订和 P3 包职责写成未来能力。
- `.trellis/tasks/07-23-p3-information-management` 及六个子任务仍为 `in_progress`，没有完成时间或提交字段。
- 设置阅读页的信息管理入口在 `8b5f0a4` 中暂时停止挂载；首页全局搜索和 P3 底层 contracts、server、desktop、SQLite 能力没有删除。

## 2. main 历史中的实现提交

以下提交均已验证为 `main` 的祖先：

| Capability | Main commit | Evidence summary |
| --- | --- | --- |
| 文章修订追踪 | `fcbd34b` | 修订身份、迁移、Feed change-set、差异、HTTP/IPC、Dialog 基座 |
| 网页正文提取 | `ccdfb70` | 受控抓取、Readability、正文快照、有效正文、HTTP/IPC |
| 标签与批量整理 | `d0409c6` | 标签、Feed 默认标签、批量整理、contracts/server/desktop |
| 进阶检索 | `eb9a068` | 中文词法、固定本地向量、融合检索、索引状态与唯一搜索入口 |
| 保存搜索与规则 | `3a14edd` | 保存查询、规则、预览/应用、历史与可解释决策 |
| 近重复文章聚合 | `524eefe` | 确定性特征、候选/评分、世代切换、全部来源与 Desktop 视图 |
| P3 总集成 | `90881d6` | 六项能力的最终集成与共享热区接线 |
| Main 合并记录 | `fefeb67` | P3 高级信息管理进入主分支的聚合提交 |

相关中间集成提交包括 `cb205a7`、`47ee18d`、`ac5f06a`、`facb84d`，用于父任务共享 UI、正文/标签/搜索与规则接线。正式 task commit 字段优先记录各子任务独立实现提交，父任务记录 `90881d6`；最终归档前再次验证 commit 仍可从目标基线到达。

## 3. 代码与测试所有者

| Capability | Contracts | Server | Desktop |
| --- | --- | --- | --- |
| 网页正文提取 | `content-contracts.test.ts` 与 content schema | `content/**`、content repository/routes/integration tests | content actions/IPC、ArticlePane 正文状态与提取行为 tests |
| 进阶检索 | `advanced-search-contracts.test.ts` | `advanced-search/**`、search routes、migration/index/query tests | reading search action/IPC、全局搜索与结果直开 tests |
| 标签与整理 | `tag-contracts.test.ts` | tag repository/service/routes 与迁移 tests | tag actions/IPC、picker/batch/manager tests |
| 保存搜索与规则 | `saved-search-rule-contracts.test.ts` | saved-search/rule repository/service/routes/evaluation tests | saved-search/rule actions/IPC/components tests |
| 修订追踪 | `revision-contracts.test.ts` | revision semantic/materializer/diff/repository/routes tests | revision actions/IPC/Dialog 与 ArticleTopbar tests |
| 近重复聚合 | `duplicate-group-contracts.test.ts` | duplicate feature/repository/service/routes tests | duplicate actions/IPC/view 与 FeedWorkspace tests |

收尾实现必须运行当前基线的真实质量门，不能仅凭旧任务 PRD 的未勾选复选框宣称完成。若当前测试揭示产品缺陷，停止归档并返回实现修复；不得通过只改 task metadata 绕过失败。

## 4. 文档校准边界

- `BLUEPRINT.md`：P3 状态统一改为已完成；P4 改为下一阶段且尚未实现；移除 P4 主题或标签建议；单独说明部分 P3 设置管理入口暂不展示。
- `ARCHITECTURE.md`：更新当前阶段、包职责、数据流、演进条件、路线表和测试说明；保留 AI 未实现事实。
- `README.md` 当前只描述阶段顺序，没有发现需要把 P4 写成当前能力的漂移；除非实现核验发现直接冲突，否则保持不动。
- 本任务不得修改根 `design.md`，也不得借文档校准重新挂载隐藏 UI。
