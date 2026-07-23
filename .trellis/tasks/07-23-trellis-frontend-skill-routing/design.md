# 前端 Skill 路由设计

## 目标

建立两层、可验证的前端 Skill 调度：

1. `.trellis/workflow.md` 的 `### Skill Routing` 表负责把用户意图稳定映射到 Skill。
2. Desktop frontend spec 负责说明项目适用边界、组合顺序、冲突优先级和检查门槛。

不复制 Skill 正文，不新增 Hook 或脚本，不让每个前端任务无条件加载全部 Skill。

## 修改边界

### Workflow 路由入口

在 `.trellis/workflow.md` 的 Phase Index 路由区域新增官方格式的 `### Skill Routing` 表，位于 `### Active Task Routing` 之前。每个 Skill 独占一行，意图文字包含足以区分的触发条件：

| User intent | Skill |
| --- | --- |
| 新增、选择、修改或调试 shadcn primitive | `shadcn` |
| 非平凡 React 组件实现、状态/渲染逻辑、数据获取、列表性能或重构 | `vercel-react-best-practices` |
| 组件 API、复合组件、Context、共享状态或布尔属性膨胀 | `vercel-composition-patterns` |
| 新界面或显著视觉重塑 | `frontend-design` |
| 实质性 UI 设计/重塑、反模板化或设计 pre-flight | `design-taste-frontend` |
| 产品 UI 微交互或判断是否应该动画 | `emil-design-eng` |
| 已确认需要动画、转场、品牌动效或多元素编排 | `motion-design` |
| 实质性 UI 变更完成后的可访问性和界面规范审查 | `web-design-guidelines` |

表只负责发现和触发，不承载长规则。新增表不能改动脚本依赖的 `## Phase X`、`#### X.Y` 或 `[workflow-state:*]` 结构。

### Desktop frontend spec

新增 `.trellis/spec/desktop/frontend/skill-routing.md`，并从 `.trellis/spec/desktop/frontend/index.md` 的开发前检查和质量检查引用。

规范按任务类型组织：

- 所有任务先读取项目事实；通用 Skill 不能改写根 `design.md`、`components.json` 或现有技术栈。
- 组件实现层：`shadcn`、React best practices、composition patterns 各自按条件加载。
- 视觉设计层：`frontend-design` 负责方向；`design-taste-frontend` 负责选择性 anti-slop 与 pre-flight。
- 动效层：`emil-design-eng` 先做是否动画的决策，`motion-design` 后做已确认动效的设计。
- 检查层：实质性 UI 变更完成后加载 `web-design-guidelines`；小型无表现变化改动豁免。

## 冲突优先级

1. 当前任务中用户明确确认的要求。
2. 根 `design.md`、`components.json`、package 依赖、现有代码和测试。
3. 项目 spec、PRD 和 design。
4. 通用 Skill 默认建议。

具体兼容规则：

- 当前项目已选择 `lucide`，不得因为通用设计 Skill 偏好其他图标库而替换。
- 当前视觉合同明确使用暖色、珊瑚色和 serif display，不受 anti-default 通用禁令影响。
- Desktop 是 Vite/Electron；React Skill 的 Next.js、RSC 和服务端章节不适用。
- `design-taste-frontend` 的营销页专用规则不自动扩展到三栏阅读工作台。
- `motion-design` 不能绕过 `emil-design-eng` 的高频交互与“是否应该动画”判断。

## 可观察行为与验收接口

本任务不改变运行时产品代码。可观察接口是仓库内的 Markdown 契约：

1. `### Skill Routing` 表能逐项找到八个 Skill，且意图互不混淆。
2. Desktop frontend index 明确要求读取 skill routing spec。
3. 详细 spec 能从给定任务类型确定加载集合、排除项和执行顺序。
4. 动效与 UI 审查门槛能从文本直接判定，不依赖模型自行猜测。

验证采用真实文件解析和文本断言，不需要 mock。网络只在实际运行 `web-design-guidelines` 审查时用于获取最新规则，本任务的静态路由验证不 mock 网络。

## 兼容与生效

- Workflow Skill 路由从下一个会话开始生效。
- Spec 在未来任务被 `trellis-before-dev` 或 implement/check context 读取时生效。
- 现有 Skill 文件、任务状态、Hook、脚本和产品运行时不受影响。

## 回滚

删除 workflow 表中新加的八行、删除 `skill-routing.md`，并移除 Desktop frontend index 中对应检查项即可完整回滚；不涉及数据迁移。
