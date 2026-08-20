# P4 AI 阅读辅助父级执行计划

## 1. Planning gate

- [ ] 用户审阅并确认父级 PRD、首批任务图和跨子任务设计。
- [ ] 不把父任务作为实现目标；父任务只协调子任务、蓝图和最终集成门。
- [ ] 每次只创建即将 grill 的一个子任务，禁止一次创建路线图占位任务。
- [ ] 每个子任务完成独立 grill、PRD convergence、`design.md`、`implement.md`、`implement.jsonl` 和 `check.jsonl` 后，再由用户确认是否启动。
- [ ] 每个 manifest 包含真实相关规范与研究条目，并包含 `.trellis/spec/shared/public-repository-hygiene.md`。
- [ ] 通过规划门的子任务才创建独立 worktree 和 `feat/p4-*` 分支，再在该 worktree 运行 `task.py start`。

## 2. Child 1: P3 正式收尾与蓝图校准

- [ ] 单独 grill P3 “已实现但部分入口隐藏”的准确措辞、验收证据和归档范围。
- [ ] 核对父任务与六个子任务的 PRD/implement 条目、代码提交、测试和当前 UI 状态。
- [ ] 校准 `BLUEPRINT.md`、必要架构文档和 Trellis task metadata；不把 P4 写成已实现。
- [ ] 运行文档、任务状态、隐私残留和 diff 门禁，提交并归档该子任务。

## 3. Child 2: OpenAI-compatible 模型连接

- [ ] grill endpoint 范围、连接测试、凭据存储/传输、更新、禁用、删除与失败状态。
- [ ] 用真实打包 PoC 选择 Electron main 与 Bun sidecar 之间的秘密边界，禁止明文持久化或 Renderer 读回。
- [ ] 先写 contracts 和真实边界失败测试，再实现 server、main IPC/action 与设置管理。
- [ ] 受控 HTTP fixture 覆盖认证、不可达、HTTP 错误、超时、结构异常与秘密脱敏。

## 4. Child 3: 阅读助手注册与模块分配

- [ ] grill 助手 CRUD、角色提示修订、模型选择、输入边界、连接引用和删除约束。
- [ ] grill模块分配的设置位置与 Claude 是否参与该设置界面设计。
- [ ] 先写多助手共享连接、一模块一默认助手、助手复用和未分配显式失败测试。
- [ ] 使用真实 SQLite 验证迁移、唯一约束、重开与引用完整性。

## 5. Child 4: 摘要与要点数据闭环

- [ ] grill摘要公共命令/查询、输入规模口径、成本/用量字段、失败矩阵、取消与并发语义。
- [ ] 冻结模块提示版本、结构化输出 schema、证据规范化与匹配规则。
- [ ] Red：真实 SQLite + 受控 provider fixture 覆盖成功、无全文、超长、无分配、连接失败、结构错误、证据不匹配、过期与手动重新生成。
- [ ] Green：实现单次非流式调用、严格校验、不可变历史、当前结果查询和显式失败。
- [ ] Refactor：确保 Provider adapter、正文投影、证据验证和 repository 各有唯一 owner。

## 6. Child 5: Claude 设计后的摘要 UI

- [ ] 等待 Claude 设计产物；提取入口、位置、状态、证据定位和重新生成行为。
- [ ] 对设计方案单独 grill，并与现有三栏、ArticlePane、正文位置恢复和错误反馈规范校准。
- [ ] 完成 shadcn/React/视觉技能路由与实现上下文后才启动 UI 子任务。
- [ ] Desktop 单测覆盖选择文章竞态、迟到响应、失败重试、过期结果和焦点/可访问性。
- [ ] 使用真实打包应用与受控 provider 完成可见闭环和截图验收。

## 7. Integration and release gate

- [ ] Contracts、Server、Desktop 最窄测试全部通过。
- [ ] 真实临时 SQLite、受控 OpenAI-compatible HTTP fixture 和跨重启恢复通过。
- [ ] `bun run check`
- [ ] `git diff --check`
- [ ] `bun run --filter @agent-collab/desktop package`
- [ ] `bun run --filter @agent-collab/desktop test:e2e`
- [ ] `bun run check:public-hygiene`
- [ ] 确认没有 P5、主题标签建议、自动生成、流式半成品、多助手路由或未配置占位入口。
- [ ] 父任务最终集成审查通过后再校准 P4 阶段状态；解释、翻译和问答仍保持后续。
