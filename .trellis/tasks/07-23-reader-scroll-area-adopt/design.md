# Reader workspace 三栏统一 ScrollArea · Design

## Boundary

- `packages/desktop/src/components/ui/scroll-area.tsx` (new) —— shadcn 官方模板 + `viewportRef` prop
- `packages/desktop/src/components/feed-workspace.tsx` (edit) —— 5 处滚动容器替换 + `scrollContainerRef` rewiring
- `.trellis/spec/desktop/frontend/index.md` (edit) —— 追加"滚动容器规范"段(集中式,便于其它组件也参照)
- 相关单测(如涉及 timeline scroll offset 恢复)按需微调

不动 server / contracts / cli。

## Component contract

### `<ScrollArea>` 扩展点

shadcn 官方模板结构:
```tsx
<ScrollAreaPrimitive.Root>
  <ScrollAreaPrimitive.Viewport>{children}</ScrollAreaPrimitive.Viewport>
  <ScrollBar />
  <ScrollAreaPrimitive.Corner />
</ScrollAreaPrimitive.Root>
```

**扩展**:`Viewport` 元素 ref 通过新增 prop 暴露出去:

```tsx
type ScrollAreaProps = React.ComponentProps<typeof ScrollAreaPrimitive.Root> & {
  viewportRef?: React.Ref<HTMLDivElement>;
  viewportClassName?: string;
};

function ScrollArea({ viewportRef, viewportClassName, children, ...rootProps }: ScrollAreaProps) {
  return (
    <ScrollAreaPrimitive.Root {...rootProps}>
      <ScrollAreaPrimitive.Viewport ref={viewportRef} className={cn('h-full', viewportClassName)}>
        {children}
      </ScrollAreaPrimitive.Viewport>
      <ScrollBar />
      <ScrollAreaPrimitive.Corner />
    </ScrollAreaPrimitive.Root>
  );
}
```

只加两个 optional prop,base 样式不动;非 timeline 场景 `viewportRef` 传 undefined 即可。

## Replacement mapping

| # | 位置 | 原 JSX | 新 JSX |
|---|---|---|---|
| 1 | AppSidebar L1936 | `<div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">…</div>` | `<ScrollArea className="min-h-0 flex-1"><div className="px-2 pb-3">…</div></ScrollArea>` |
| 2 | EntryListPane L2618 | `<div className="min-h-0 flex-1 overflow-y-auto" ref={props.scrollContainerRef}>…</div>` | `<ScrollArea className="min-h-0 flex-1" viewportRef={props.scrollContainerRef}>…</ScrollArea>` |
| 3 | ArticlePane L2963 | `<div className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">…</div>` | `<ScrollArea className="min-h-0 flex-1">…</ScrollArea>` (删除 `[scrollbar-gutter:stable]`) |
| 4 | SourceListPane L3110 | `<div className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]">…</div>` | `<ScrollArea className="min-h-0 flex-1">…</ScrollArea>` |
| 5 | Source detail pane L3194 | `<section className="min-h-0 min-w-0 overflow-y-auto">…</section>` | `<ScrollArea className="min-h-0 min-w-0"><section>…</section></ScrollArea>`,若 aria/testid 挂在 `<section>` 上则内层保留;若挂在 wrapper 上则外层需要标签 |

**testid 迁移策略**:凡是 `data-testid`/`aria-*` 挂在原 `<div>` 上的位置,直接把这些属性透传到 ScrollArea 组件(shadcn ScrollArea 是 forward props 到 Root)。若测试断言了 DOM class 或 role,需要按 viewport 结构调整。

## `scrollContainerRef` rewiring 细节

现状:
```ts
const entriesScrollRef = useRef<HTMLDivElement | null>(null);
// 用于:
// 1. IntersectionObserver 观察 entry 元素在可视区变化
// 2. 恢复保存的 scrollTop
```

Radix Viewport 元素:
- 是一个 `<div data-radix-scroll-area-viewport>`,滚动实际发生在这里
- IntersectionObserver 需要 `root` 是 viewport;直接把 `entriesScrollRef` 挂到 viewport 即可

改造后:
```tsx
<ScrollArea className="min-h-0 flex-1" viewportRef={entriesScrollRef}>
  <ol>...</ol>
</ScrollArea>
```

`entriesScrollRef.current` 就是 Radix Viewport DOM,`scrollTop` / `IntersectionObserver({root})` 语义完全等价。

## Spec 追加内容(草案)

追加到 `.trellis/spec/desktop/frontend/index.md`,新增一个 `## 滚动容器规范` 段:

```markdown
## 滚动容器规范

- 新增或改动 renderer 层滚动容器必须使用 `@/components/ui/scroll-area`,不再直接写 `overflow-y-auto` / `overflow-auto`。
- 例外场景需在代码内标注理由:`<textarea>`、`<pre>` 内建滚动、`sticky` 观察容器、原生 anchor scroll 依赖。
- 父容器必须有明确高度约束(`flex-1 min-h-0` / 显式 `h-*` / `min-h-[100dvh]`),否则 ScrollArea 会向外挤压布局。
- 需要挂 ref 做 IntersectionObserver / scrollTop 持久化时,通过 `<ScrollArea viewportRef={…}>` 而不是 querySelector,不要依赖 `data-radix-scroll-area-viewport` DOM 属性。
- ScrollBar 方向默认 `vertical`;若需要 `horizontal` 或双向,显式写出;不为"预防未来"提前引入横向。
- 视觉 token 沿 shadcn 默认,不改 base;仅在必要时通过 className 微调透明度或 gutter。
```

## Test strategy

现有 `feed-workspace.test.tsx` 涉及滚动的 case(约 5 个):
- `restores relative article progress only after an explicit open …`
- `keeps article reading available when position save fails and retries the real write`
- `restores an available scope anchor …`
- `observes the closest visible row and saves its anchor without requiring a scope switch`
- `does not let a return-to-latest request skip restoration …`

这些测试都是通过 `scrollContainerRef.current.scrollTop = N` / `.scrollTop === N` 断言,与 ref 挂载的具体 DOM 元素类型无关(只要该 DOM 支持 scrollTop 语义)。Radix Viewport 是标准 `<div>`,scrollTop 完全等价 → 期望 **零改测**。

若个别测试 mock 了 `IntersectionObserver`,复用现有 setup。ScrollArea 依赖 `ResizeObserver`(Radix 内部):jsdom 缺失时需要在 `src/tests/unit/setup.ts` 加最小 mock —— 先跑一遍看是否需要,不预防性加。

## Rollback

单 commit 撤销:`git revert <hash>` 即可完全恢复。5 处替换若某一处出问题,可局部撤退到 `<div overflow-y-auto>`,不影响其它 4 处。
