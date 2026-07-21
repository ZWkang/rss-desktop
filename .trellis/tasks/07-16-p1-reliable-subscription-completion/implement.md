# P1 可靠订阅阶段收口执行计划

## Phase 1：当前事实追踪

- [x] 核对四个 archived 子任务、共享专题规范和公开接口。
- [x] 建立 P1 能力追踪、P2 部分实现和最终验证证据矩阵。
- [x] 明确 demo、根 design、蓝图、架构和 spec 的 source-of-truth 边界。
- [x] 固定 OPML 三层 unit/integration 验收与现有 packaged E2E 的独立边界。

## Phase 2：叙事文档同步

- [x] 更新 `BLUEPRINT.md`：P1 完成、P2 部分已实现、WebSub/P3 边界。
- [x] 更新 `ARCHITECTURE.md`：拓扑职责、真实链路、数据流、演进、测试边界和路线状态。
- [x] 更新根 `README.md`：当前能力、endpoint 和路线。
- [x] 收敛父任务 `prd.md`、`design.md` 与本执行计划。
- [x] 合并核对 contracts/server/desktop/cli README，保持包边界一致。

## Phase 3：最终验收

- [x] 用针对性 `rg` 检查当前叙事不再声称 discovery、OPML、scheduler、conditional fetch 或文章阅读完全未实现。
- [x] 用针对性 `rg` 检查未把 WebSub、阅读状态、搜索和 AI 写成当前能力。
- [x] 对本次叙事文件执行 Prettier check 与 `git diff --check`。
- [x] 主会话执行 `bun run check`、Desktop package/E2E，并合并核对并行文档改动。
- [x] 仅把现有 packaged E2E 记为 discovery → subscribe → deduplicate → manual refresh → full restart 证据，不扩大为 OPML 专项验收。
- [x] 复核 `.trellis/spec/`：四个 P1 专题已分别固化完整执行契约，本次只同步阶段叙事，不新增或重复 code-spec。

## Phase 4：完成父任务

- [ ] 提交叙事文档和 Trellis 收口记录。
- [ ] 归档父任务并记录会话。
- [ ] 确认 active task 为零、工作区干净、持续 goal 完成。
