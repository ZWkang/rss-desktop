# 收尾 P2 并校准产品蓝图

## Goal

完成 P2 归档后暴露的窄范围契约/状态语义修补，并让 `BLUEPRINT.md` 准确反映 P2 已完成、P3 尚未启动的当前产品阶段。

## Background

- P2 父任务与六个子任务已归档，父任务在干净提交上完成全仓、打包和 packaged Electron 集成验收。
- 当前工作树已有三处未提交修补：严格校验 `FOLDER_NOT_EMPTY` action error、让 Desktop action 直接消费共享错误契约、补充归档状态下的标记未读/稍后读语义测试。
- `BLUEPRINT.md` 仍保留 P2 进行中和上述能力待完成的旧状态，且 P3 的“归档/全文搜索”表述没有与已完成的 P2 归档状态和基础搜索清楚分界。

## Requirements

- R1：保留并验证当前三处 P2 修补，不扩展产品行为、不重写无关实现。
- R2：`FOLDER_NOT_EMPTY` 的结构化阻塞数量必须由共享 schema 严格约束；其他通用 API 错误继续保持可解析。
- R3：归档后的文章允许显式标记未读和加入稍后读，但保持归档；取消归档后按既定语义恢复为已读并清除稍后读，收藏保持独立。
- R4：把蓝图当前状态和阶段表中的 P2 标记为已完成，并列出真实完成能力，包括阅读数据导出/恢复。
- R5：P3 保持“后续”，明确它是在 P2 基础搜索和归档状态之上的网页正文、进阶检索、标签、保存搜索/规则、修订差异与近重复聚合，不把 P3 能力写成已实现。
- R6：本任务不启动 P3、不新增占位接口、不修改用户拥有的根 `design.md`。

## Acceptance Criteria

- [x] Contracts 的合法/非法删除错误结果测试通过。
- [x] Server 阅读状态测试覆盖归档状态组合并通过。
- [x] Desktop action 类型检查和相关测试通过。
- [x] `BLUEPRINT.md` 的当前状态、能力地图和阶段表与 P2 归档证据一致，P2/P3 搜索与归档边界无重复歧义。
- [x] `git diff --check`、本任务文件格式检查、lint、四包 typecheck、全仓测试和 `check:residue` 通过；完整 `bun run check` 已执行并显式保留下述无关格式基线阻断。

## Verification

- P2 回归修补已由并发提交 `148b47d` 收录；Contracts focused tests 5/5、Server focused tests 6/6、Desktop folder action tests 3/3 通过。
- 全仓 514 项测试、lint、四包 typecheck、`bun run check:residue`、`git diff --check` 和 `bunx prettier --check BLUEPRINT.md` 通过。
- `bun run check` 的 `format:check` 仍报告三个既有 demo HTML；它们是另一 active task 的设计参考源，本任务没有修改或通过忽略规则掩盖该失败。

## Out of Scope

- P3 网页正文提取、FTS/分词/向量检索、标签、规则、修订差异或重复聚合的设计与实现。
- UI 重塑、FeedWorkspace 重构或其他 P2 体验增强。
- Trellis 升级。
