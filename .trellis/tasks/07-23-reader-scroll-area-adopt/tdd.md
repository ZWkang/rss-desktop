# TDD Planning Gate · reader-scroll-area-adopt

## 行为切片(逐条 red → green)

- **S1** · 新组件 `<ScrollArea>` 接受 `viewportRef` prop 并把该 ref 挂到内部 Viewport 元素:通过 test render 传入 `useRef`,验证 `ref.current instanceof HTMLDivElement` 且 `ref.current.getAttribute('data-radix-scroll-area-viewport') === ''`
- **S2** · 未传 `viewportRef` 时组件正常渲染,不报错,children 可见
- **S3** · timeline `scrollContainerRef` 挂在 ScrollArea 后,`ref.current.scrollTop = 100` 触发的滚动位置断言在现有 workspace 测试中继续通过(整合验证,不新增单测)
- **S4** · `grep -E "overflow-y-auto|overflow-auto" packages/desktop/src/components/feed-workspace.tsx` 结果为空(mechanical AC3 断言)
- **S5** · `.trellis/spec/desktop/frontend/index.md` 包含"滚动容器规范"段标题(grep `## 滚动容器规范`)

## 被测公共接口

- `<ScrollArea>` 组件的 `viewportRef` / `viewportClassName` / `className` 三 prop
- 通过 DOM `data-radix-scroll-area-viewport` 属性识别 viewport 元素(仅测试用,产品代码不查询)

## Mock 边界

- 不 mock `ScrollAreaPrimitive`,用真实 radix Viewport DOM
- `ResizeObserver` 若 jsdom 缺失才加最小 mock 到 `src/tests/unit/setup.ts`;不预防性加
- 现有 `feed-workspace.test.tsx` 涉及 scroll 位置的 5 个 case 期望零改测(scrollTop 语义等价)

## 通用 gate

- 每 slice red 优先
- 集成路径依赖现有 workspace 测试,不新增集成测试
- 规范段是文档变更,通过 grep 断言即可
