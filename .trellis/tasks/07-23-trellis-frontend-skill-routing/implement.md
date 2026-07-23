# 实施计划

## 行为切片 1：官方 Workflow Skill 路由

- [x] 在 `.trellis/workflow.md` 的路由区域新增 `### Skill Routing` 表。
- [x] 按 Trellis 官方格式为八个 Skill 分别增加意图映射。
- [x] 保持现有 `### Active Task Routing`、Phase/step 标题和 workflow-state 标签不变。
- [x] 静态检查表内八个 Skill 各出现一次，且没有“所有前端任务全量加载”的路由。

验收接口：`.trellis/workflow.md` 的 Markdown 表。  
Mock 边界：无。

## 行为切片 2：Desktop frontend 适用细则

- [x] 新增 `.trellis/spec/desktop/frontend/skill-routing.md`。
- [x] 写入任务类型、加载 Skill、阶段、排除边界和冲突优先级。
- [x] 明确 React 19/Vite/Electron、shadcn/radix-mira/lucide 和根 `design.md` 的项目事实。
- [x] 明确 `design-taste-frontend` 的选择性使用策略。
- [x] 明确 `emil-design-eng -> motion-design` 两阶段动效顺序。
- [x] 明确 `web-design-guidelines` 只对实质性 UI 变更强制。
- [x] 在 `.trellis/spec/desktop/frontend/index.md` 的开发前检查和质量检查中引用新规范。

验收接口：Desktop frontend spec index 和 skill routing spec。  
Mock 边界：无。

## 行为切片 3：一致性与质量门禁

- [x] 对照 PRD/design 检查 workflow 表和 spec 使用同一组触发语义。
- [x] 运行 `python3 ./.trellis/scripts/get_context.py --mode phase`，确认 workflow 仍可解析。
- [x] 运行 `python3 ./.trellis/scripts/get_context.py --mode packages`，确认 Desktop frontend spec 入口仍可发现。
- [x] 运行任务 context validation。
- [x] 运行 `bun run check:residue`、`bun run check` 与 `git diff --check`。
- [x] 由 `trellis-check` 子代理检查规范可执行性、冲突和遗漏。

验收接口：Trellis context 输出、项目质量命令与 git diff。  
Mock 边界：无；不以模拟成功替代真实命令。

## 风险与回滚点

- `.trellis/workflow.md` 可能被 Trellis 更新覆盖或产生模板冲突；实现前后保留最小 diff，并验证本地模板管理状态。
- 通用 Skill 规则存在互相冲突；spec 必须给出项目事实优先级，不能让代理静默折中。
- 路由过宽会造成上下文膨胀；每行必须是可判断的具体意图。
- 若验证失败，先回滚当前行为切片，不触碰其他任务和已有未提交文件。
