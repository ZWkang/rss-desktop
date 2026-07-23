# Desktop 前端 Skill 路由

`.trellis/workflow.md` 的 `### Skill Routing` 表负责根据用户意图发现 Skill；本规范负责判定 Desktop 前端任务实际加载哪些 Skill、按什么顺序使用，以及哪些通用建议不适用。普通前端任务不得无条件加载全部 Skill。

## 项目事实与冲突优先级

开始实现前先核对当前任务、根 `design.md`、`packages/desktop/components.json`、package 依赖、现有代码和测试。当前 Desktop 是 React 19 + Vite + Electron 客户端；shadcn 配置为 `radix-mira`、CSS variables、`lucide` 和 `@/components/ui`，不是 Next.js 或 RSC 项目。根 `design.md` 是用户拥有的视觉合同。

规则或默认值冲突时按以下顺序选择：

1. 当前任务中用户明确确认的要求。
2. 根 `design.md`、`components.json`、package 依赖、现有代码和测试等项目事实。
3. 项目 spec、任务 PRD 和 design。
4. 通用 Skill 的默认建议。

不得在冲突的通用建议之间静默折中或自行猜测。按上述优先级排除建议，并在实现或检查报告中说明；不得因为通用 Skill 的字体、图标库、配色、主题或框架偏好而替换项目已确认的选择。

## 条件路由

| 任务类型 / 触发条件 | 加载 Skill | 适用阶段 | 不适用边界 |
| --- | --- | --- | --- |
| 新增、选择、修改或调试通用 UI primitive | `shadcn` | 实现前选择组件，Phase 2.1 实现与调试 | 先检查现有组件和 `components.json`；没有匹配 primitive 的简单业务整行交互可使用语义化原生元素，不为套用 variant 破坏布局 |
| 新增非平凡 React 组件，改变状态流或渲染逻辑，实现数据获取，处理列表性能，或进行组件重构 | `vercel-react-best-practices` | Phase 2.1 实现与重构 | 纯文案、静态 class、测试断言或简单图标改动不加载；只采用 Electron/Vite 客户端适用规则，跳过 Next.js、RSC 和服务端规则 |
| 设计组件 API、复合组件或 Context，处理共享状态或布尔属性膨胀 | `vercel-composition-patterns` | Phase 2.1 API 设计与重构 | 简单局部组件不加载，不为可能的未来复用提前抽象 |
| 创建新界面或进行显著视觉重塑 | `frontend-design` | Phase 1 设计；Phase 2.1 实现前复核方向 | 服从根 `design.md` 和现有产品结构，不用通用默认值重置既有视觉合同 |
| 进行实质性 UI 设计或重塑、反模板化审计或设计 pre-flight，包括产品 UI、营销页或作品集 | `design-taste-frontend` | Phase 1 设计；Phase 2.1 pre-flight；Phase 2.2 视觉复核 | Desktop 产品 UI 只选用 brief 判断、重设计审计、反模板化、视觉一致性、交互状态和 pre-flight 等通用部分；营销页或作品集可使用与该页面类型匹配的 Hero、Logo wall、section 编排等专用规则，这些规则不约束三栏阅读工作台 |
| 打磨产品 UI 微交互，或任务提出动画但尚未确认是否应该动画 | `emil-design-eng` | Phase 1/2.1 的动效决策先行步骤 | 根据使用频率、交互目的和性能先决定是否动画；高频键盘操作和日常列表导航默认不做动画 |
| 已由 `emil-design-eng` 判断确认需要动画、转场、品牌动效或多元素编排 | `motion-design` | Phase 2.1 动效设计与实现 | 不得跳过前置判断；`prefers-reduced-motion` 始终是硬约束 |
| 新增或重构界面，或改变布局层级、交互方式、可访问性、视觉系统等实质性 UI 变更已经完成 | `web-design-guidelines` | Phase 2.2 检查 | 只用于审查，不作为实现风格来源；纯文案、测试、数据逻辑和不改变表现的修复不运行 |

## 组合与执行顺序

- 只改通用 primitive：加载 `shadcn`；若同时包含非平凡 React 状态或渲染改动，再加载 `vercel-react-best-practices`。
- 组件架构问题：在适用的 React 实现规则之外加载 `vercel-composition-patterns`；没有 API、Context、共享状态或布尔属性膨胀问题时不加载。
- 新界面或整体重设计：先用 `frontend-design` 确认方向，再加载 `design-taste-frontend`。实质性产品 UI 只选择性使用其通用设计判断和 pre-flight；营销页或作品集才使用与该页面类型匹配的专用规则，不能据此把 Desktop 工作台当成营销页。
- 动效任务：先用 `emil-design-eng` 判断是否应该动画；只有结论为需要时，才继续加载 `motion-design` 设计具体动效。
- 实质性 UI 变更完成后：Phase 2.2 必须加载 `web-design-guidelines` 做界面审查。无表现变化的逻辑修复不触发该审查。
- 普通数据或逻辑修复：只在存在非平凡 React 实现时加载 `vercel-react-best-practices`，不加载视觉、动效或界面审查 Skill。

检查报告应列出本次匹配的 Skill、使用阶段和不适用项；“未匹配”是有效结论，但不能把尚未运行的 Skill 报告为已通过。
