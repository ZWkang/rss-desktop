# 前端 Skill 路由证据

## Trellis 官方方式

来源：[定制 Workflow - 改 skill 路由表](https://docs.trytrellis.app/zh/advanced/custom-workflow#%E6%94%B9-skill-%E8%B7%AF%E7%94%B1%E8%A1%A8)

- `.trellis/workflow.md` 的 `### Skill Routing` 表负责把用户意图映射到 auto-trigger Skill。
- 自定义 Skill 只需在该表增加意图与 Skill 的映射，不需要修改 Python、Hook 或重新发布包。
- Skill 路由表在下一个会话被读取并生效。
- 当前本地 `.trellis/workflow.md` 只有 `### Active Task Routing`，尚无独立的 `### Skill Routing` 表；本任务应按官方格式新增该表，不改变脚本依赖的 Phase/step 标题和 workflow-state 标签。

## 当前项目事实

- Desktop 是 React 19 + Vite + Electron + Tailwind 4，不是 Next.js。
- `packages/desktop/components.json` 使用 `radix-mira`、CSS variables、`lucide` 和 `@/components/ui`。
- 根 `design.md` 明确规定暖色画布、珊瑚色主色、serif display 等视觉合同。
- `.trellis/spec/desktop/frontend/index.md` 是 Desktop frontend 的开发前检查与质量检查入口；它继续指向 `.trellis/spec/desktop/index.md` 的完整桌面规范。
- 通用 Skill 的 Next.js/RSC、图标库、字体、配色、主题和页面类型默认值不得覆盖以上项目事实。

## 八个 Skill 的边界

| Skill | 适用意图 | 主要边界 |
| --- | --- | --- |
| `shadcn` | 新增、修改、选择或调试通用 UI primitive | 先检查现有组件与项目配置；无匹配 primitive 的业务整行交互可使用语义化原生元素 |
| `vercel-react-best-practices` | 非平凡 React 实现、状态流、数据获取、列表性能、重构 | 只采用 Electron/Vite 客户端适用规则，跳过 Next.js/RSC/服务端规则 |
| `vercel-composition-patterns` | 组件 API、复合组件、Context、共享状态、布尔属性膨胀 | 不为简单局部组件提前抽象 |
| `frontend-design` | 新界面或显著视觉重塑 | 根 `design.md` 和现有产品结构优先 |
| `design-taste-frontend` | 实质性 UI 设计/重塑、反模板化和 pre-flight | 选择性应用通用章节；营销页 Hero、Logo wall、section 编排等规则不约束桌面产品 UI |
| `emil-design-eng` | 产品 UI 细节、微交互、是否应该动画的判断 | 高频键盘和列表交互默认不动画 |
| `motion-design` | 已确认需要的动画、转场、品牌动效、多元素编排 | 必须在 `emil-design-eng` 判断通过后使用，并尊重 reduced motion |
| `web-design-guidelines` | 实质性 UI 变更后的界面审查 | 只用于检查，不作为实现风格来源；纯文案、测试和无表现变化的逻辑修复不运行 |

## 冲突处理

优先级从高到低：

1. 用户对当前任务的明确要求。
2. 根 `design.md`、`components.json`、package 依赖和既有代码等项目事实。
3. `.trellis/spec/` 的项目规范与任务 PRD/design。
4. 通用 Skill 的默认建议。

Skill 之间冲突时不做静默折中；按上述优先级选择，并在实现或检查报告中说明被排除的通用建议。
