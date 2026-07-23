# Reader workspace 三栏统一 shadcn ScrollArea

## Goal

把 `feed-workspace.tsx` 内 5 处原生 `overflow-y-auto` 滚动容器统一替换为 shadcn ScrollArea (Radix Scroll Area primitive),实现:
1. 三栏(sidebar / timeline / article)与两处次级面(sources 管理 / source detail)视觉语言统一(overlay 型细滚动条 + hover 显现)
2. 保留现有滚动锚点持久化能力(timeline `scrollContainerRef` 语义不破)
3. 把"新增滚动容器一律走 ScrollArea"这条约束沉淀进 spec,阻止后续 PR 引入原生 `overflow-y-auto` 造成风格漂移

## Context

- 项目使用 shadcn/ui + Radix + Tailwind,ScrollArea 是官方推荐的滚动包装组件
- 项目当前已依赖 `radix-ui@1.6.1`(bundled),包含 `ScrollArea` primitive,无需新增依赖
- 5 处 `overflow-y-auto` 出现位置:
  1. `<AppSidebar>` L1936 —— 左侧订阅导航
  2. `<EntryListPane>` L2618 —— 中间 timeline,`scrollContainerRef` 用于时间线锚点保存/恢复
  3. `<ArticlePane>` L2963 —— 右侧文章正文,`[scrollbar-gutter:stable]`
  4. `<SourceListPane>` L3110 —— 全部来源/需要处理管理视图
  5. Source detail pane L3194 —— 单一来源管理视图
- `scrollContainerRef` 的两个使用点(需要保留语义):
  - 位置观察 IntersectionObserver
  - 恢复保存的滚动 offset
- 现有 spec 目录:`.trellis/spec/desktop/frontend/index.md`;规则沉淀点应放在此文件或新建 `packages/desktop/spec/scroll.md`

## Requirements

### R1 · 组件安装与基础封装

- **R1.1** 通过 `bunx shadcn@latest add scroll-area` 生成 `packages/desktop/src/components/ui/scroll-area.tsx`(shadcn 官方模板,基于 `radix-ui` primitive)
- **R1.2** 不修改 shadcn 默认样式,除非 project token 冲突;若需要 project-tint,只加 `className` 层级 override,不动 base 文件

### R2 · 5 处滚动容器替换

- **R2.1** `<AppSidebar>` 订阅导航 (`L1936`):`<div overflow-y-auto>` → `<ScrollArea>`
- **R2.2** `<EntryListPane>` timeline (`L2618`):`<div overflow-y-auto ref={scrollContainerRef}>` → `<ScrollArea>`,内部 viewport 元素的 ref 通过 `viewportRef` prop 或 `ref` 转发暴露给外层,以保持 IntersectionObserver / 滚动 offset 恢复逻辑可用
- **R2.3** `<ArticlePane>` article body (`L2963`):`<div overflow-y-auto [scrollbar-gutter:stable]>` → `<ScrollArea>`;`scrollbar-gutter:stable` 由 ScrollArea 内建 overlay 机制取代,无需保留
- **R2.4** `<SourceListPane>` 管理面 (`L3110`):同上
- **R2.5** Source detail pane (`L3194`):同上
- **R2.6** 每个 ScrollArea 必须有明确的父容器高度约束(`flex-1 min-h-0` 或显式 `h-*`),不允许 ScrollArea 内容意外撑开外层布局
- **R2.7** ScrollArea 的滚动条方向默认 `orientation="vertical"`,不引入横向滚动

### R3 · ref 传递兼容层

- **R3.1** 修改 `ScrollArea` 或包一层内部组件,允许外部拿到内部 viewport 元素的 ref(供 IntersectionObserver 与 offset 恢复使用)。有两种实现路径,择其一:
  - **A**(推荐):在 ui/scroll-area.tsx 添加 `viewportRef?: Ref<HTMLDivElement>` prop,内部 `<ScrollAreaPrimitive.Viewport ref={viewportRef}>`
  - **B**:通过 `data-radix-scroll-area-viewport` 属性 + `querySelector` 从外层 ref 里查找(不推荐,DOM 耦合)
- **R3.2** `<EntryListPane>` 的 `scrollContainerRef` 类型由 `RefObject<HTMLDivElement | null>` 保持不变,只把 wiring 点从 `<div>` 换成 ScrollArea 的 viewport ref

### R4 · Spec 沉淀

- **R4.1** 在 `.trellis/spec/desktop/frontend/index.md` 或新建 `packages/desktop/spec/scroll.md`(路径选一)增加"滚动容器规范"段,明确:
  - 新增或改动 renderer 层滚动容器必须使用 `<ScrollArea>`,不再直接写 `overflow-y-auto` / `overflow-auto`
  - 例外:`<textarea>`, `<pre>`, 特殊 sticky-scroll 场景可保留原生,但需要在代码注释中标注理由
  - 父容器必须有明确高度约束(`flex-1 min-h-0` / 显式 `h-*` / `min-h-[100dvh]`)
  - 滚动锚点持久化(如 timeline)统一走 ScrollArea 的 `viewportRef` 而非查询 DOM
- **R4.2** Spec 更新必须在同一 commit 内完成,不允许 spec/code 脱节

### R5 · 测试兼容

- **R5.1** 现有 `feed-workspace.test.tsx` 涉及"滚动到底部""恢复滚动位置""IntersectionObserver 观察 entry" 的测试若断言了 `scrollContainerRef.current` 的具体 DOM 结构,可能需要适配到 ScrollArea 的 viewport 元素
- **R5.2** 不新增依赖测试运行的 mock;若 ScrollArea 依赖 `ResizeObserver` 且 jsdom 缺失,复用现有 setup 的 mock

## Non-Goals

- 不改 sources list / entry list / article body 的内容排版,只改滚动容器
- 不引入横向滚动(如 timeline / gallery)—— 保留后续
- 不改快捷键、不改 selection mode、不改 mark-all-read
- 不改 palette / typography token
- 不改 `packages/server` / `packages/contracts` / `packages/cli`
- 不修改 shadcn ScrollArea 默认样式的 base 文件(只 className override)

## Acceptance Criteria

### R1 · 组件

- [ ] **AC1** `packages/desktop/src/components/ui/scroll-area.tsx` 存在,来自 shadcn 官方模板
- [ ] **AC2** 该文件与 shadcn 官方版对比,仅新增 `viewportRef` prop(若走路径 A),base 样式不改

### R2 · 替换

- [ ] **AC3** `grep -n "overflow-y-auto\|overflow-auto" packages/desktop/src/components/feed-workspace.tsx` 结果为空(或只保留在有代码注释说明的例外处)
- [ ] **AC4** 5 处滚动容器改造后,`data-testid` 或 aria 标签保留原值,不破坏 e2e 定位
- [ ] **AC5** 每处 ScrollArea 父容器都有明确高度约束(`min-h-0` + `flex-1` 或显式 `h-*`),视觉不再有布局跳动

### R3 · ref 兼容

- [ ] **AC6** `<EntryListPane>` 的 `scrollContainerRef` 挂到 ScrollArea 的 viewport 元素,IntersectionObserver 与滚动位置恢复继续工作(单测覆盖:恢复位置、观察 anchor)
- [ ] **AC7** ScrollArea 支持 `viewportRef` prop(路径 A)或明确的 wiring 方案(路径 B),在 design.md 中锁定

### R4 · Spec

- [ ] **AC8** 在 spec 目录内加入"滚动容器规范"段;grep 关键词 `ScrollArea` 与 `overflow-y-auto` 有明确说明
- [ ] **AC9** Spec 更新与代码改动在同一 commit

### R5 · 测试

- [ ] **AC10** `bun run --filter @agent-collab/desktop typecheck` 通过
- [ ] **AC11** `bun run --filter @agent-collab/desktop test` 全绿;涉及 timeline 恢复位置的测试不 skip 不 mock,行为等价
- [ ] **AC12** `bun run lint` 通过
- [ ] **AC13** e2e 关键路径:sidebar 折叠展开、timeline 滚动、article 长文滚动至少能 open 一次(如打包 sidecar 不可用可只在 report 中标注)

### 通用

- [ ] **AC14** git diff 仅涉及 `packages/desktop/**` 与 `.trellis/**`(或 spec 若放到别处则精确到该路径)
- [ ] **AC15** 无 em-dash
- [ ] **AC16** 无新增运行时依赖(radix-ui 已在);package.json 不新增依赖

## Notes

- 组件路径推荐 A(`viewportRef` prop),简单且不耦合 DOM 查询
- 5 处替换可以在单个 commit 完成(改动集中),也可以按面板拆 3 个 commit;`implement.md` 决定
- Spec 落点二选一:`.trellis/spec/desktop/frontend/index.md`(集中式)或 `packages/desktop/spec/scroll.md`(就近);design.md 决定
- 若 shadcn CLI 在 monorepo 装 scroll-area 有路径问题,退回手写:直接从 shadcn 官网 copy 模板到目标路径
