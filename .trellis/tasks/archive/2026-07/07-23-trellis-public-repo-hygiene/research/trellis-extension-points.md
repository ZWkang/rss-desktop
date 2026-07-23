# Research: Trellis 公网隐私门禁扩展点

- Query: 公网隐私限制应沉淀到哪些本地 Trellis 扩展点
- Scope: internal
- Date: 2026-07-23

## Findings

- `.trellis/workflow.md` 是 phase、breadcrumb 与 intent routing 的本地 source of truth。
- `.trellis/config.yaml` 支持 `hooks.after_create`，命令在 repo root 执行，并通过 `TASK_JSON_PATH` 指向新 task；hook 失败显式 warning 但不阻断 task 创建。
- `implement.jsonl` / `check.jsonl` 是 implement/check agent 的规范注入入口，适合自动加入共享公网隐私 spec。
- `.agents/skills/` 是项目共享 skill 层，适合新增项目本地 hygiene skill；bundled `trellis-meta` 不应承载项目规则。
- `.trellis/agents/check.md` 负责 channel runtime；Codex、Claude Code、CodeBuddy 另有平台 check agent，改变检查要求时需要语义同步。
- `.trellis/.template-hashes.json` 只记录模板基线，不应手工修改。项目定制会在未来 `trellis update` 时被识别为用户修改。
- 根 `simple-git-hooks` 已提供 pre-commit 与 commit-msg，适合在 Trellis 之外提供最终阻断。

## Caveats / Not Found

- task lifecycle hook 是 warning-only，不能单独作为强制门；必须同时保留 workflow/context 验证与 Git hooks。
- 本仓库不是 Trellis CLI 上游源码，不能把本地规则写回 npm 模板。
