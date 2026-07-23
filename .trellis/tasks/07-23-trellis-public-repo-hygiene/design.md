# Trellis 公网隐私门禁设计

## 边界

本轮采用“规则源、上下文注入、工作流执行、Git 强制门”四层结构：

1. `.trellis/spec/shared/public-repository-hygiene.md` 继续作为唯一规则源。
2. Trellis `after_create` hook 为新任务的 implement/check manifests 注入规则源。
3. `.trellis/workflow.md` 与各 check agent 明确何时执行门禁。
4. Git pre-commit/commit-msg hooks 在 AI 工作流之外提供最终阻断。

不把项目规则写入 Trellis bundled skill，也不修改 `.trellis/.template-hashes.json`。本地 workflow/agent 定制由 `trellis update` 识别为用户修改；未来更新必须人工合并，不能静默覆盖。

## Context 注入合同

新增项目脚本 `scripts/ensure-trellis-public-hygiene-context.ts`：

- 输入：Trellis lifecycle hook 提供的 `TASK_JSON_PATH`。
- 允许范围：解析后的 `task.json` 必须位于 `<repo-root>/.trellis/tasks/` 下。
- 输出：在同目录 `implement.jsonl`、`check.jsonl` 中各确保一条：
  - `file`: `.trellis/spec/shared/public-repository-hygiene.md`
  - `reason`: 描述公网隐私与历史门禁。
- 幂等：相同 `file` 已存在时不追加。
- 保真：保留其他 manifest 行及其顺序；输入文件缺失或 JSONL 非法时显式失败。

Trellis lifecycle hook 本身是非阻断 warning，因此 `.trellis/workflow.md` 的 Phase 1.3 继续要求 AI 验证 manifest，形成可见的双重保证。

## Commit message 合同

`scripts/check-residue.ts` 增加 `--commit-message-file <path>` 模式：

- 只检查提交消息中的 `non-public-email` 与 `absolute-user-path`。
- 复用现有规则和 `<redacted>` 输出，不建立平行正则。
- 参数缺失、未知参数或文件读取失败时显式非零退出。
- `simple-git-hooks.commit-msg` 先运行隐私检查，再运行 commitlint。

pre-commit 先运行完整 `bun run check:residue`，再运行 lint-staged；提交完成后 Trellis Phase 3.4 再复查，使新 commit metadata 和 message 进入扫描面。

## Trellis 工作流合同

- planning：每个文件变更任务的两个 manifest 都必须包含公网隐私 spec。
- check：check agent 在 lint/type/test 之外运行根 residue gate。
- commit：提交前加载项目本地 hygiene skill 并运行 gate；提交后立即复跑。
- publish：本地 skill 区分普通 push、force push 与 mirror push；后两者从不由模糊请求授权。

## 平台同步

以下入口保持同一语义：

- `.claude/agents/trellis-check.md`
- `.codebuddy/agents/trellis-check.md`
- `.codex/agents/trellis-check.toml`
- `.trellis/agents/check.md`

根 repository contract test 逐一断言它们包含 `bun run check:residue`，避免未来 `trellis update` 或手工修改造成漂移。

## 回滚

- 删除 config 中 `after_create` hook 即停止自动注入，不影响已有 task。
- 恢复 package hooks 即停止 Git 阻断。
- workflow/agent/local skill 都是项目文件，可按单独提交回滚。
- 不修改历史对象，因此本任务回滚不需要再次 force push。
