# 审计执行计划

1. 锁定两个 worktree、分支 refs、staged 状态和业务 diff/untracked 指纹，创建三类可恢复备份。
2. 先为企业/个人邮箱、真实 home 路径、脱敏错误和 Git identity 写失败测试。
3. 扩展 `scripts/check-residue.ts`，并更新根脚本、`AGENTS.md`、共享 code-spec 与索引。
4. 将 `package.json` author 和仓库本地 Git identity 改为 GitHub noreply。
5. 在隔离镜像中重写 author/committer 和真实用户路径；验证通过后更新两个本地 branch refs。
6. 刷新两个 worktree index，比较重写前后的业务 diff/untracked 指纹，确认没有覆盖其他任务。
7. 扫描当前文件、commit messages、全部分支内容和元数据，确认禁用域名、旧邮箱和真实用户目录均为零。
8. 运行聚焦测试、`bun run check`、`git diff --check` 和 Trellis 检查；只提交本任务拥有的文件。

## 验证

- 历史重写前后比较两个 worktree 的 tracked patch hash、untracked 路径/内容 hash 和 staged 状态。
- 重写镜像先验证，原仓库 ref 更新使用旧值保护；任何 ref 漂移都停止。
- 不运行会访问或验证真实凭证的网络请求。
- 最终执行 `bun run check` 与 `git diff --check`；不将其他任务业务变更纳入本次提交。

## 风险与停止条件

- 若候选输出包含完整秘密，停止传播该输出，后续只保留脱敏定位。
- 若任一 worktree 有 staged diff、历史 ref 在执行中漂移或备份失败，停止重写。
- 若隔离镜像仍有禁用域名、旧邮箱或真实路径，禁止回填本地 refs。
- 若刷新 index 后业务 patch/untracked 指纹变化，使用备份恢复并显式报告。
