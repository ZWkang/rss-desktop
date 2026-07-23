# Trellis 公网隐私门禁执行计划

1. 为 commit-message 模式、task context 注入和 Trellis 接线合同补失败测试。
2. 扩展 `scripts/check-residue.ts` 的 commit message 文件模式，保持规则复用与脱敏。
3. 实现幂等 context 注入脚本，并配置 `.trellis/config.yaml` 的 `after_create` hook。
4. 新增项目本地 `trellis-public-repository-hygiene` skill。
5. 更新 `.trellis/workflow.md` 的 planning、check、commit 和 routing。
6. 同步四个 check agent 入口。
7. 更新 simple-git-hooks 的 pre-commit/commit-msg 命令。
8. 运行聚焦测试、残留门、四入口一致性检查、全仓 check 与 `git diff --check`。
9. 只提交本任务文件；其他并行改动保持原样。

## 验证命令

```bash
bun test ./tests/residue.test.ts ./tests/repository.test.ts
bun run check:residue
bun run check
git diff --check
```

## 风险点

- `.trellis/workflow.md` 与平台 agent 为模板管理文件；不得改 `.template-hashes.json`，并用根测试防止后续更新静默丢失。
- Git hook 运行时工作树可能包含并行改动；隐私门仍检查完整可提交面，失败不得静默绕过。
- post-commit 复查发现问题时必须停止后续 push 并进入显式历史修复，不能用追加提交假装移除旧 commit。

## 验证结果

- 聚焦测试：26/26 通过。
- `bun run check:residue`、目标 lint/format、`git diff --check` 通过。
- 真实 `task.py create` 验证 after_create 自动注入；重复执行后两个 manifest 仍各一条，临时任务已清除。
- 当前 checkout 的 simple-git-hooks 已同步；pre-commit、允许/拒绝 commit message 与脱敏输出均通过。
- 全量 lint、typecheck 与 tests 通过；`bun run check` 只被任务范围外三个既有 demo HTML 的 Prettier 差异阻断，未修改这些文件。
