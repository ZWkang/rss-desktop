# 规划与实现 P3 高级信息管理

## Goal

定义 P3 高级信息管理完成门，协调六个独立子任务并执行最终集成验收。

## Requirements

- R1：P3 拆分为六个可独立规划、实现、验证和归档的子任务；父任务拥有完成门、依赖、共享热区与最终集成验收。
- R2：网页正文、搜索投影、标签/规则、修订和聚合均为派生或用户数据，不覆盖原始 Feed Entry。
- R3：外部网页、SQLite、HTTP、IPC 和 Renderer 边界失败显式暴露，不新增静默降级、模拟成功或占位能力。
- R4：Wave 1 由文章修订任务先稳定 `EntryChangeSet`、revision identity 与 migration `010`；Wave 2 为网页正文提取与标签；Wave 3 为进阶检索；Wave 4 为保存搜索与规则、近重复聚合。
- R5：依赖任务可以提前完成研究与规划，但不得在上游契约未稳定时创建平行 schema、临时迁移或假接线。
- R6：不把 P4 单篇 AI、P5 跨来源情报工作流或无 RSS 网站监测混入 P3。

## Child Task Map

| Child | Deliverable | Dependency |
| --- | --- | --- |
| `07-23-p3-revision-tracking` | Entry change-set、修订识别、版本保存与差异查看 | 无，第一前置任务 |
| `07-23-p3-web-content-extraction` | 安全网页正文提取、派生正文持久化与失败诊断 | 消费稳定 revision identity |
| `07-23-p3-tags-organization` | 标签、Feed 默认标签与显式批量整理 | 消费稳定 Entry change-set |
| `07-23-p3-advanced-search` | 词法/分词/向量/相关度融合检索 | 消费修订、正文与标签模型 |
| `07-23-p3-saved-search-rules` | 组合过滤、保存搜索、保留/排除规则与可解释动作 | 消费稳定的查询与标签语义 |
| `07-23-p3-near-duplicate-clustering` | 重复/近重复聚合与全部来源保留 | 消费 revision/content；最后集成 |

## Acceptance Criteria

- [x] 六个子任务均拥有独立 PRD、design、implement、worktree、分支和可观察验收。
- [x] 每个子任务先加载 `trellis-start`，完成规划门后独立 `task.py start`，不共享未提交实现。
- [x] 依赖顺序、SQLite migration、contracts、route/IPC 聚合和 Desktop 热区所有权有明确集成检查点。
- [x] P3 完成后，历史正文能稳定找回，标签/保存搜索/规则可解释，修订与聚合可回到全部原始来源。
- [x] P1/P2 回归、全仓质量门、desktop package 与 packaged Electron E2E 通过。

## Out of Scope

- P4 单篇 AI 和 P5 个人情报工作流。
- 跨设备同步、多人协作、无 RSS 网站监测和 Newsletter 专用接入。
- 为未确定的模型、SQLite 扩展或平台能力创建占位实现。
