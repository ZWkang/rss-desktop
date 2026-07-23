# 沉淀公网仓库隐私门禁到 Trellis

## Goal

把已验证有效的公网仓库隐私限制从单份规范提升为 Trellis 全流程约束，使后续 AI 在任务创建、实现、检查、提交和历史发布时自动读取并执行同一套规则，避免企业/个人邮箱和真实本机路径重新进入当前树或 Git 历史。

## Background

- 远端 `main` 已 force push 到清理后的 `feb9d26`，本轮不再重写或推送历史。
- 现有规则源是 `.trellis/spec/shared/public-repository-hygiene.md`，根 `bun run check:residue` 已覆盖当前候选文件、Git identity、branches/tags 的提交身份、消息和内容。
- 当前 Trellis 只在共享 spec 与 `AGENTS.md` 中记录规则；新任务不会自动把该 spec 加入 `implement.jsonl` / `check.jsonl`，Phase 3.4 也没有提交前后隐私门。
- `.trellis/workflow.md`、平台 check agent 和 `.trellis/agents/check.md` 都是本地可定制但受模板哈希管理的文件；本轮只做项目级定制，不修改全局安装、`node_modules` 或 Trellis 上游。

## Requirements

- 使用项目级 `after_create` hook，幂等地把公网隐私 spec 注入每个新任务的 `implement.jsonl` 与 `check.jsonl`；hook 失败必须显式报错，workflow 仍保留人工复核要求。
- 在 `.trellis/workflow.md` 的 planning breadcrumb、Phase 1.3、Phase 2.2、Phase 3.4 和 intent routing 中加入公网隐私门：
  - 文件变更任务必须携带该 spec context。
  - `trellis-check` 必须执行 `bun run check:residue`。
  - 工作提交前检查当前树、local Git identity 和已有可发布历史。
  - 工作提交后立即复查新 commit metadata/message/content。
  - 不自动 push、force push 或 mirror push。
- 新建项目本地共享 skill，承接“公网发布、push、历史重写、敏感信息、提交身份、本机路径”场景；skill 只引用共享 spec 和真实检查命令，不复制敏感原文。
- 将 `bun run check:residue` 接入 Git pre-commit；commit-msg hook 必须在 commit object 产生前拦截非允许邮箱和真实用户目录，并保持错误输出脱敏。
- 同步 Codex、Claude Code、CodeBuddy 与 Trellis channel runtime 的 check agent，避免平台差异绕过隐私门。
- 用根测试固定 hook、workflow、agent 与本地 skill 的接线合同；用聚焦测试覆盖 commit message CLI、任务 context 自动注入、幂等和越界拒绝。
- 保留其他窗口的 `reader-home-palette-tune`、folder mutation 与 reading repository 未提交改动，不纳入本任务提交。

## Acceptance Criteria

- [x] 创建临时 Trellis task 后，两个 JSONL manifest 都恰好包含一条公网隐私 spec，重复执行不产生重复项。
- [x] hook 目标不在 `<repo-root>/.trellis/tasks/` 时显式失败，不写任意路径。
- [x] 非允许邮箱或真实用户目录出现在 commit message 时，commit-msg 检查非零退出且不回显原值；允许的 noreply/示例地址通过。
- [x] `.trellis/workflow.md` 明确要求 context 注入、check gate、提交前检查和提交后复查。
- [x] 四个 check agent 入口都执行 `bun run check:residue`，且失败是阻断项。
- [x] 项目本地 skill 可由公网发布、push、敏感信息和 Git 历史请求触发，并禁止无授权 force/mirror push。
- [x] `bun test ./tests/residue.test.ts ./tests/repository.test.ts`、`bun run check:residue` 与 `git diff --check` 通过。
- [x] 全仓 `bun run check` 执行；若仅被其他并行任务文件阻断，保留真实失败并证明本任务文件检查通过。

## Out of Scope

- 不修改 Trellis npm 包、全局安装目录或上游模板源码。
- 不再次 force push 或清理远端历史。
- 不修改其他进行中的 Trellis task、demo 或业务包文件。
