# P3 正式收尾与蓝图校准设计

## 1. Evidence precedence

阶段状态按以下顺序判定：

1. 当前 `main` 可到达的实现提交；
2. 当前代码挂载、真实测试与打包行为；
3. 已确认的产品决定，例如设置管理入口暂不展示；
4. Trellis task metadata、蓝图和架构文档。

低优先级文档不能反过来自证能力存在或不存在。若当前验证失败，P3 不能仅靠修改状态完成归档。

## 2. Status semantics

- P3 路线状态写“已完成”。
- 当前状态与信息管理能力地图列出六项已实现能力。
- 保存搜索、标签和规则等设置管理入口暂不展示作为独立产品状态说明；这不撤销底层能力、迁移、契约或测试。
- P4 写成“下一阶段”且尚未实现，只保留摘要与要点、概念解释、翻译和文章问答。
- P5 保持后续，不改写范围。

## 3. Document update matrix

| File | Sections | Required correction |
| --- | --- | --- |
| `BLUEPRINT.md` | 产品定义当前状态 | P0-P3 已完成，P4 下一阶段；说明部分 P3 设置入口隐藏 |
| `BLUEPRINT.md` | 信息管理与降噪 | 六项 P3 能力改成已实现事实，不混入隐藏 UI |
| `BLUEPRINT.md` | AI 阅读辅助 | 保持路线图语气，移除主题或标签建议 |
| `BLUEPRINT.md` | 演进路线 | P3=`已完成`，P4=`下一阶段`，P5=`后续` |
| `ARCHITECTURE.md` | 当前状态与拓扑 | 更新 P2/P3 已实现职责，AI 保持未实现 |
| `ARCHITECTURE.md` | 数据流与包演进 | 将 P2/P3 待办改为当前链路，P4 仍为可选未来链路 |
| `ARCHITECTURE.md` | 阶段表与验证 | P3 已完成，P4 下一阶段；删除“AI 以外的已实现能力尚未实现”类陈述 |

根 `design.md` 是用户拥有的只读设计源，不在本任务修改。

## 4. Trellis closeout mapping

| Task | Completion commit |
| --- | --- |
| `07-23-p3-revision-tracking` | `fcbd34b` |
| `07-23-p3-web-content-extraction` | `ccdfb70` |
| `07-23-p3-tags-organization` | `d0409c6` |
| `07-23-p3-advanced-search` | `eb9a068` |
| `07-23-p3-saved-search-rules` | `3a14edd` |
| `07-23-p3-near-duplicate-clustering` | `524eefe` |
| `07-23-p3-information-management` | `90881d6` |

归档顺序为六个子任务后父任务。每个任务先把 PRD/implement 验收条目映射到当前测试证据；只有确有证据的条目才勾选。task metadata 使用官方 Trellis 脚本更新和归档，不手工伪造 completed 状态。

## 5. Validation and failure handling

- 先运行六项能力的最窄 contracts/server/desktop 测试，再运行全仓检查。
- Desktop 可见能力使用真实打包应用验证；若当前 P3 E2E 已覆盖六项集成行为，复用真实用例，不增加假页面或测试专用产品入口。
- `bun run check`、package、packaged E2E、residue 和 diff 任一失败都阻止归档。
- 已知与本任务无关的工作区改动不带入任务 worktree或提交；若目标文件发生并发修改，停止并重新校准基线。

## 6. Rollback

本任务只修改 Markdown 和 Trellis task metadata/归档位置。文档措辞或归档映射错误时回滚对应提交，不修改或删除 P3 产品数据、迁移和业务实现。
