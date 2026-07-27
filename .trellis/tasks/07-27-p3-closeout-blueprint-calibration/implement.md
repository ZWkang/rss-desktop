# P3 正式收尾与蓝图校准实施计划

## 1. Start gate

- [ ] 用户审阅并确认 PRD、status semantics、commit mapping 和文档矩阵。
- [ ] 为本子任务创建独立 worktree 与 `feat/p3-closeout-blueprint-calibration` 分支。
- [ ] 在该 worktree 重新加载 Trellis 当前任务，运行 `task.py start`。
- [ ] 主 checkout 的其他未提交改动不进入本任务 worktree或提交。

## 2. Evidence audit

- [ ] 验证研究文件中的八个提交均可从目标 `main` 到达。
- [ ] 对六项能力逐项定位 contracts、server、desktop 生产实现与测试。
- [ ] 核对 P3 父任务与六个子任务的 PRD/implement 验收条目，不凭未勾选状态否定已验证实现，也不无证据批量勾选。
- [ ] 记录设置管理入口隐藏与底层能力保留的真实挂载证据。

## 3. Focused validation

- [ ] Contracts：content、advanced search、tag、saved-search/rule、revision、duplicate-group 契约测试。
- [ ] Server：六项能力的 repository/service/route/integration 测试与 typecheck。
- [ ] Desktop：六项 actions/IPC/components/FeedWorkspace 集成测试与 typecheck。
- [ ] 若任一失败，停止文档和 task 归档，暴露失败并返回对应实现任务。

## 4. Blueprint and architecture calibration

- [ ] 按 design update matrix 最小修改 `BLUEPRINT.md`。
- [ ] 按 design update matrix 最小修改 `ARCHITECTURE.md`。
- [ ] 保持 `README.md` 和根 `design.md` 不变，除非核验发现直接事实冲突并重新取得用户确认。
- [ ] 使用 `rg` 确认不再残留 P3 尚未启动、尚未实现、后续或 P4 主题/标签建议。

## 5. Trellis closeout

- [ ] 将每个 P3 子任务的已验证验收条目与实施条目标记完成，保留任何无法证明的条目并停止归档。
- [ ] 使用 design 中的独立 completion commit 更新六个子任务元数据。
- [ ] 按“六个子任务 → P3 父任务”顺序运行官方 Trellis 归档命令。
- [ ] 确认 active task 列表中不再存在 P3 父任务或六个子任务。
- [ ] 不处理 `07-24-settings-page-skeleton` 或其他非 P3 active task。

## 6. Full quality gate

- [ ] `bun run check`
- [ ] `bun run --filter @agent-collab/desktop package`
- [ ] `bun run --filter @agent-collab/desktop test:e2e`
- [ ] `bun run check:residue`
- [ ] `git diff --check`
- [ ] 对修改的 Markdown 和 JSON/JSONL 运行格式与解析检查。
- [ ] 检查 diff 只包含蓝图、架构和 P3/P4 规划/归档 task artifacts。

## 7. Commit and handoff

- [ ] 以中文简洁提交 P3 正式收尾与蓝图校准。
- [ ] 记录开发日志，包含能力证据、验证结果、隐藏入口边界和 P4 下一阶段状态。
- [ ] 归档当前收尾子任务并回到 P4 父规划任务。
