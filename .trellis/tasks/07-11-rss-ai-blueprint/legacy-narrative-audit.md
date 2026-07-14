# 旧产品叙事清理审计

## 删除项

- 桌面状态页中的“协作能力尚未接入”及英文对应文案。
- 桌面状态页中的 Agent Runtime、身份、任务、实时事件、Provider 后续路线说明。
- 桌面状态页中的 `CONTROL PLANE / LOCAL RUNTIME / EVENT STREAM` 装饰文案。
- 单元测试和 Electron E2E 对上述旧文案的断言及 collaboration 命名。
- 桌面规范中“未接入的协作能力”表述。
- README、贡献指南和共享规范中重复解释“旧协作平台已移出”的句子。
- 蓝图能力段和里程碑表中重复的“不是多 Agent”说明。

## 保留白名单

### 工程标识

- `Agent Collab`、`agent-collab` 和 `@agent-collab/*` 包名、二进制名与桌面 `productName`。
- `agent-collab:` IPC、存储键和 `data/agent-collab-dev.sqlite` 数据库路径。
- 与上述工程标识直接对应的契约、配置、测试、规范标题和启动错误信息。

### 正式范围边界

- `BLUEPRINT.md` 的“明确不做”作为产品范围唯一排除清单。
- `ARCHITECTURE.md` 的 P5 边界说明，明确使用单一可审计工作流，不引入通用编排或团队控制面。

### 决策记录

- 当前 Trellis PRD 和本审计文件中的旧路线名称，用于说明删除范围与不做事项。
- Git 历史和归档任务不做重写。

### 无关技术术语

- TanStack `RouterProvider`、Vitest coverage `provider`、Playwright `workers` 等第三方 API 或配置字段。
- `bun.lock` 中 `jest-worker`、依赖完整性哈希偶然包含的 `P2P` 字符串等第三方锁文件数据。
- `.agents/`、`.claude/`、`.codebuddy/` 和 `.trellis/` 中用于 AI 开发流程的 Trellis 技能、hooks、agent card、channel 配置与模板哈希；其中的 provider、worker、collaboration 和 multi-agent 描述开发工具行为，不是 RSS 产品能力。
- `.trellis/.gitignore` 中的 Agent runtime 注释描述 Trellis 会话运行文件，不是应用运行时。

## 验证方式

1. 全仓搜索 collaboration、Agent Runtime、Provider、Control Plane、团队/多 Agent、Leader/Worker 和 P2P，并按文件所有权区分产品表面与开发工具。
2. 产品表面扫描只允许蓝图、架构和无关第三方 API 命中；Trellis 与技能文件命中必须符合开发工具白名单。
3. 运行 `bun run check` 与 `git diff --check`。
4. 运行桌面 package，并从真实 `app.asar` 执行 Electron E2E。

## 最终证据

- 产品表面扫描只命中 `BLUEPRINT.md` 的“明确不做”、`ARCHITECTURE.md` 的 P5 边界，以及 `RouterProvider`、Vitest `provider`、Playwright `workers` 等无关技术字段。
- 隐藏目录复扫命中均属于 Trellis 开发工具、任务决策记录、第三方锁文件或上述正式范围边界，符合本文件白名单。
- `bun run check`：lint、四包类型检查、全部测试、格式检查和领域残留检查通过。
- `git diff --check`：通过。
- `bun run --filter @agent-collab/desktop package`：成功生成 macOS arm64 桌面产物。
- `bun run --filter @agent-collab/desktop test:e2e`：从真实 `app.asar` 启动，1 个 Electron E2E 通过。
- 页面截图：`packages/desktop/test-results/app-loads-real-application-metadata-through-Electron-IPC-chromium/rss-foundation.png`，已人工核对 RSS 边界文案、工程元数据和布局。
- 本机 `agent-browser --help` 可执行，但当前版本没有 Electron attach 或 `skills` 子命令；`agent-browser skills get core` 明确返回 `Unknown command: skills`，因此可见性检查使用真实打包产物的 Playwright Electron 自动化和截图完成，没有伪造验证结果。
