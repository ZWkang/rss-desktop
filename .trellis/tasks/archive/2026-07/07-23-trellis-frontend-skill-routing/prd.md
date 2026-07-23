# 整合前端设计 Skill 到 Trellis 规范

## Goal

让桌面端前端任务在进入实现与检查阶段时，能够根据真实任务类型稳定加载合适的设计、组件、React 架构、性能、动效和界面审查 Skill，而不是只依赖模型的语义匹配，也不把八个 Skill 无条件全部塞入上下文。

## Background

- 当前仓库通过 `.agents/skills/` 暴露项目 Skill，通过 `.trellis/spec/desktop/frontend/index.md` 向桌面端前端开发注入规范。
- Trellis 官方文档确认 `.trellis/workflow.md` 的 `### Skill Routing` 表是 AI 判断是否加载 auto-trigger Skill 的入口；新增一行即可建立路由，并在下一个会话生效。详细适用边界仍由项目 spec 承载。
- 历史 Codex 会话证明 `shadcn`、`vercel-react-best-practices`、`frontend-design`、`design-taste-frontend` 已被零散使用，但触发依赖语义匹配；`vercel-composition-patterns`、`motion-design`、`emil-design-eng`、`web-design-guidelines` 尚无明确读取记录。
- `@agent-collab/desktop` 是 React 19 + Vite + Electron + Tailwind 4 + shadcn/radix-mira 项目，不是 Next.js；Vercel React Skill 中的 Next.js、RSC 和服务端章节不能被机械套用。
- 项目 `components.json` 明确使用 `lucide`，根 `design.md` 是用户拥有的视觉合同；通用 Skill 的默认字体、图标库、配色或框架建议不能覆盖这些项目事实。
- `design-taste-frontend` 明确说明规则是上下文相关，并排除 dashboard、数据表格和多步骤产品 UI；用户认为其设计判断与反模板化能力对当前项目仍然有价值，因此需要按章节选择性使用，而不是整体禁用或整套照搬。

## Requirements

- 在桌面前端规范中建立基于任务类型的 Skill 路由，而不是固定全量加载。
- 按 Trellis 官方定制方式修改 `.trellis/workflow.md` 的 `### Skill Routing` 表，为八个 Skill 增加用户意图映射；不通过自定义脚本、Hook 或复制 Skill 内容实现。
- 每条路由必须说明触发条件、应加载的 Skill、适用阶段和不适用边界。
- 项目事实、根 `design.md`、现有代码与用户明确要求的优先级高于通用 Skill 默认值。
- `shadcn` 用于新增、修改、调试或选择通用 UI primitive；简单业务行布局没有匹配 primitive 时允许继续使用语义化原生元素。
- `vercel-react-best-practices` 在新增组件、改变状态流或渲染逻辑、实现数据获取、处理列表性能或进行组件重构时必须加载；纯文案、静态 class、测试断言或简单图标改动不加载。只采用适用于 Electron/Vite 客户端的规则，明确跳过 Next.js、RSC 和服务端规则。
- `vercel-composition-patterns` 仅在组件 API、复合组件、Context、共享状态或布尔属性膨胀等架构问题出现时加载。
- `frontend-design` 用于新界面或显著视觉重塑，并服从既有视觉合同。
- `design-taste-frontend` 在实质性产品 UI 设计或重塑中也可加载，使用 brief 判断、重设计审计、反模板化、视觉一致性、交互状态和 pre-flight 等通用部分；Hero、Logo wall、营销页 section 编排等页面专用规则不成为桌面产品 UI 的约束。
- 动效任务先加载 `emil-design-eng`，根据使用频率、交互目的和性能判断是否应该动画，并负责产品 UI 的微交互与细节打磨；高频键盘操作和日常列表导航默认不做动画。
- 只有确认需要动画、转场、品牌动效或多元素编排后才加载 `motion-design`；`prefers-reduced-motion` 始终是硬约束。
- `web-design-guidelines` 作为界面审查 Skill，只在新增/重构界面或改变布局层级、交互方式、可访问性、视觉系统等实质性 UI 变更完成后强制运行；纯文案、测试、数据逻辑和不改变表现的修复不运行。它不充当实现风格来源。
- 规范必须避免冲突 Skill 同时给出相反默认值时由代理自行猜测。

## Acceptance Criteria

- [ ] 桌面前端 spec 能让实现代理从任务描述确定需要加载的 Skill，不依赖用户再次点名。
- [ ] `.trellis/workflow.md` 的 `### Skill Routing` 表按官方格式包含八个 Skill 的意图映射，并与 spec 细则一致。
- [ ] 常规逻辑修复不会无条件加载八个 Skill。
- [ ] 新增或修改 shadcn 组件时会稳定加载 `shadcn`。
- [ ] React 组件架构与性能任务分别路由到 composition 与 best-practices，且明确排除不适用的 Next.js/RSC 规则。
- [ ] 产品 UI、营销/作品集和整体重设计能正确区分；产品 UI 只选择性应用 `design-taste-frontend` 的通用设计判断和 pre-flight，不机械套用营销页规则。
- [ ] 动效任务先经过“是否应该动画”的决策，再进入具体动效设计。
- [ ] UI 审查阶段有明确、可执行的 `web-design-guidelines` 触发门槛。
- [ ] 新规范被桌面前端 spec 入口引用，并在任务的 implement/check context 中得到验证。

## Out of Scope

- 不修改八个 Skill 自身内容。
- 不把 Skill 内容复制进 spec。
- 不修改当前产品视觉合同、组件实现或业务代码。
- 不为当前没有对应页面类型的营销能力提前创建 UI。
