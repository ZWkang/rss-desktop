# Reader workspace 三栏统一 ScrollArea · Implement

## 顺序

单 Phase(改动集中,不拆多 commit):

1. 装组件 `ui/scroll-area.tsx`
2. 加 `viewportRef` prop
3. 替换 5 处滚动容器
4. Spec 追加"滚动容器规范"段
5. Typecheck + test + lint
6. Commit

## Steps

### Step 1 · 装 ScrollArea

```bash
bunx --bun shadcn@latest add scroll-area
```

- 若 CLI 装到错误目录(monorepo 场景),手动从 https://ui.shadcn.com/docs/components/scroll-area 复制模板到 `packages/desktop/src/components/ui/scroll-area.tsx`
- 校验 import 路径:必须是 `import * as ScrollAreaPrimitive from "radix-ui"` 中的 `ScrollArea` 命名空间(项目已用 bundled `radix-ui@1.6.1`)
- 若模板 import `@radix-ui/react-scroll-area`,需要改为项目现有的 `radix-ui` bundled 命名空间

### Step 2 · 扩展 `viewportRef`

在 shadcn 生成的 `scroll-area.tsx` 内:
- `type ScrollAreaProps = React.ComponentProps<typeof ScrollAreaPrimitive.Root> & { viewportRef?: React.Ref<HTMLDivElement>; viewportClassName?: string; }`
- 把 `<ScrollAreaPrimitive.Viewport>` 的 `ref` 与 `className` 用 `viewportRef` / `viewportClassName` 覆盖(default 保持 `className="h-full w-full rounded-[inherit]"`)

### Step 3 · 替换 5 处滚动容器

在 `feed-workspace.tsx`:
- 新增 import `import { ScrollArea } from '@/components/ui/scroll-area';`
- 按 design.md 的 mapping 表逐一替换 5 处
- 移除 `[scrollbar-gutter:stable]`(不再需要,ScrollArea overlay 型滚动条不占宽)
- 移除 `overflow-y-auto` 相关工具类
- 保留 `min-h-0 flex-1` / 高度约束

**关键点** · timeline 场景:
```tsx
<ScrollArea className="min-h-0 flex-1" viewportRef={props.scrollContainerRef}>
  {/* 原 ol 内容 */}
</ScrollArea>
```

`scrollContainerRef` 类型 `RefObject<HTMLDivElement | null>` 不变;`entriesScrollRef.current` 变成 Radix Viewport 的 DOM 元素(仍是 HTMLDivElement)。

### Step 4 · Spec 追加

编辑 `.trellis/spec/desktop/frontend/index.md`,在末尾新增 `## 滚动容器规范` 段(见 design.md 草案)。

### Step 5 · 验证

```bash
bun run --filter @agent-collab/desktop typecheck
bun run --filter @agent-collab/desktop test
bun run lint
```

必须全绿。若 test 因 ResizeObserver 缺失报错,在 `src/tests/unit/setup.ts` 加最小 mock:
```ts
global.ResizeObserver = class { observe(){} unobserve(){} disconnect(){} };
```
(仅当报错时加)

### Step 6 · Commit

message:
```
feat(desktop): reader workspace 三栏统一 shadcn ScrollArea

- 新增 components/ui/scroll-area.tsx (viewportRef prop 扩展)
- 5 处 overflow-y-auto 迁移:sidebar / timeline / article / sources-mgmt / source-detail
- timeline scrollContainerRef 挂到 Radix Viewport,IntersectionObserver 与滚动位置恢复语义等价
- spec/desktop/frontend/index.md 追加"滚动容器规范",阻止后续新增原生滚动容器
```

## Verification

每步完成后跑对应门槛:
- Step 1:import 能编译
- Step 2:`viewportRef` prop 类型能通过
- Step 3:每替换一处,视觉在 dev app 里 spot-check 一次
- Step 4:grep `overflow-y-auto` 于 feed-workspace.tsx 结果为空(或有注释例外)
- Step 5:三绿 · typecheck / test / lint

## Rollback

单 commit `git revert` 即可全撤。局部回退某一面:把该面的 `<ScrollArea>` 换回 `<div overflow-y-auto>`,其它面不受影响。
