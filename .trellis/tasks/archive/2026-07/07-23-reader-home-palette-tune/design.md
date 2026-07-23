# Design · Reader home 首页 taste 精修

## Scope

改动仅涉及 `demos/shared.css` 与 `demos/reader-home.html`。产品运行时代码 (`packages/desktop`) 不动。

## R1 · Palette Token 设计

### 现值 vs 新值

| Token | 现值 | 新值 | 变化 |
|---|---|---|---|
| `--canvas` | `#faf9f5` | `#f7f5ec` | 微降暖度，加一丝冷灰，避开 banned list |
| `--surface-soft` | `#f5f0e8` | `#eee9dc` | 联动 canvas，深一档 |
| `--surface-card` | `#efe9de` | `#e6dfd0` | 深一档 |
| `--surface-cream-strong` | `#e8e0d2` | `#dfd6c3` | 深一档；主要用于 active tint 前的对照色 |
| `--hairline` | `#e6dfd8` | `#dcd6c8` | 稍冷（去黄） |
| `--hairline-soft` | `#ebe6df` | `#e6e0d3` | 稍冷 |
| `--ink` | `#141413` | `#0f0f0d` | 更黑一档 |
| `--body-strong` | `#252523` | `#1e1e1c` | 联动加深 |
| `--body` | `#3d3d3a` | `#333331` | 联动 |
| `--muted` | `#6c6a64` | `#66645d` | 微调 |
| `--muted-soft` | `#8e8b82` | `#87847a` | 微调 |
| `--primary` | `#cc785c` | `#b8593b` | 深、饱和一档，去"soft clay" |
| `--primary-active` | `#a9583e` | `#8f3f24` | 联动加深 |
| `--primary-disabled` | `#e6dfd8` | `#dcd6c8` | 与新 hairline 一致 |
| `--accent-cold` (new) | — | `#1e3a5f` | Ink blue，用于二级 status / secondary link |
| `--accent-cold-soft` (new) | — | `#3a5a80` | hover / softer variant |

### 语义使用

- `--primary`：主 CTA / 未读 dot / active 竖线 / entry unread indicator / article link
- `--accent-cold`：`.r-account-scope` 里的 `local · rss.db` 前缀色、`fixture-tag` 描边、`.r-source-row.warn` 由 warning 分离出的一部分（非 error 语义的 status）——具体在 implement 里点位化
- `--success` / `--warning` / `--error`：不变

### AA 对比度验算

| 前景 vs 背景 | 比值目标 |
|---|---|
| `--body #333331` vs `--canvas #f7f5ec` | ≥ 4.5:1 (body text) |
| `--ink #0f0f0d` vs `--canvas #f7f5ec` | ≥ 7:1 (headline) |
| `--primary #b8593b` vs `--canvas #f7f5ec` | ≥ 4.5:1 (link) |
| `--accent-cold #1e3a5f` vs `--canvas #f7f5ec` | ≥ 7:1 |
| white on `--primary #b8593b` (btn) | ≥ 4.5:1 |

若某项不达标，implement 阶段用浏览器 DevTools 现场校准（`filter: contrast()` 或再深一档）。

## R2 · 字体设计

### 选型

- **Cormorant Garamond**：只保留在 `.r-article-headline`（42px）与 `.r-article-next-link`（20px display 场合，因为它是次要 headline 位置，可以放行至 20px）。
- **中层 display serif**：**EB Garamond 500/600**（开源、Google Fonts 有、20-30px 表现比 Cormorant 稳）。承接 `.r-brand-word` (18px) / `.r-entries-title` (26px) / `.r-article-body h2` (24px) / `.r-article-body blockquote` (20px)。
- **不用**：GT Sectra / Tiempos（商业授权），Fraunces / Instrument_Serif（skill banned）。
- **Sans**：Inter 保持不变（product UI override 允许）。

### `<link>` 更新

```html
<link href="https://fonts.googleapis.com/css2?family=EB+Garamond:ital,wght@0,500;0,600;1,500&family=Cormorant+Garamond:ital,wght@0,500;0,600&family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet" />
```

### CSS 变量

```css
--font-display: 'Cormorant Garamond', 'EB Garamond', Georgia, serif;  /* 42px+ only */
--font-serif-text: 'EB Garamond', 'Iowan Old Style', Georgia, serif;  /* 18-30px */
--font-sans: 'Inter', -apple-system, sans-serif;
--font-mono: 'JetBrains Mono', ui-monospace, monospace;
```

### 使用点位

| Selector | 现字体 | 新字体 |
|---|---|---|
| `.r-brand-word` (18px) | `--font-display` | `--font-serif-text` |
| `.r-entries-title` (26px) | `--font-display` | `--font-serif-text` |
| `.r-entry-title` (17px) | `--font-display` | `--font-serif-text` |
| `.r-article-headline` (42px) | `--font-display` | `--font-display` (Cormorant), font-weight **500 → 600** |
| `.r-article-body h2` (24px) | `--font-display` | `--font-serif-text` |
| `.r-article-body blockquote` (20px) | `--font-display` italic | `--font-serif-text` italic |
| `.r-article-next-link` (20px) | `--font-display` | `--font-serif-text` |

## R3 · 组件改造设计

### C1 · Nav / Source active 态

现:
```css
.r-nav-item.active { background: var(--surface-cream-strong); color: var(--ink); }
```

新:
```css
.r-nav-item.active {
  background: color-mix(in oklab, var(--primary) 7%, var(--canvas));
  color: var(--ink);
  position: relative;
}
.r-nav-item.active::before {
  content: '';
  position: absolute;
  left: 0; top: 4px; bottom: 4px;
  width: 2px;
  background: var(--primary);
  border-radius: 1px;
}
```

同样规则套用到 `.r-source-row.active` 与 `.r-entry.active`。

注意：`.r-nav-item` 和 `.r-source-row` 有 `padding: 6px 10px`，`::before` 用 `left: 0` 会贴到 padding 内边缘之前——对 `.r-tree-row.r-source-row`, `::before` 已被 tree guide line 占用 (`data-depth` 相关)。方案：source-row 的竖线改用 `box-shadow: inset 2px 0 0 var(--primary)` 而不是 `::before`，避免冲突。nav-item 无 `::before` 冲突，用 `::before` OK。

### C2 · Blockquote hanging mark

现:
```css
.r-article-body blockquote {
  padding: 0 0 0 24px;
  border-left: 2px solid var(--primary);
  ...
}
```

新:
```css
.r-article-body blockquote {
  position: relative;
  margin: 40px 0 32px;
  padding: 0 0 0 48px;
  border-left: none;
  font-family: var(--font-serif-text);
  font-style: italic;
  font-weight: 500;
  font-size: 22px;
  line-height: 1.45;
  color: var(--body-strong);
}
.r-article-body blockquote::before {
  content: '\201C';           /* “ */
  position: absolute;
  left: 0;
  top: -12px;
  font-family: var(--font-display);
  font-style: normal;
  font-weight: 500;
  font-size: 64px;
  line-height: 1;
  color: var(--primary);
  opacity: 0.35;
}
```

### C3 · Unread dot → 短竖条

现: `.r-unread-dot { width: 6px; height: 6px; border-radius: 50%; }`

新方案（选左竖条，更 editorial）:
```css
.r-entry-foot .r-unread-dot {
  width: 2px;
  height: 12px;
  border-radius: 1px;
  background: var(--primary);
}
.r-entry.read .r-entry-foot .r-unread-dot {
  background: transparent;
  border: none;
  width: 2px;
  height: 12px;
}
```

Sidebar 里的 `.r-source-dot`（表示 fetch status: ok/warn/err/idle）不动——那是状态语义 dot，不是 unread。

### C4 · Entry active

同 C1，用 `::before` 左 2px primary 竖线 + `color-mix primary @ 5%` tint。

## R4 · 微观层设计

### D1 · Hairline 冷暖分层

已在 R1 的 token 表里定：`--hairline` 微冷（去黄），`--hairline-soft` 相对更暖偏中性。视觉层级：主 border 冷，装饰 divider 更中性。

### D2 · SVG noise overlay

方案：CSS-only `background-image: url("data:image/svg+xml,...")` 生成，避免外部资源。

放在 `<body>::after` 或独立 `.r-grain-overlay` 层。因 `.r-shell` 是 fixed 尺寸容器，overlay 放 body 级即可：

```css
.r-grain-overlay {
  position: fixed;
  inset: 0;
  z-index: 60;
  pointer-events: none;
  opacity: 0.035;
  background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='240' height='240'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/></filter><rect width='100%25' height='100%25' filter='url(%23n)'/></svg>");
  mix-blend-mode: multiply;
}
```

`z-index: 60` 高于 shell 但低于 modal / ctx-menu (若后续加)。当前页无 modal 层，60 足够。

### D3 · Inset highlight shadow

```css
--shadow-inset-hairline: inset 0 1px 0 rgba(255, 255, 255, 0.6);
```

用于:
- `.r-shell` 顶边（配合已有 `--shadow-shell`）：`box-shadow: var(--shadow-shell), var(--shadow-inset-hairline);`
- `.r-article-cover`（图片顶部微亮，模拟印刷）
- `.r-entry-thumb`（缩略图上边缘）

## 兼容性与回滚

- 全部改动在 `demos/` 目录内，回滚 = `git checkout demos/`。
- `shared.css` 是共享 token 文件——需检查 `demos/` 下其它 fixture 是否引用（`grep -l shared.css demos/`），若有其它 fixture 依赖 token，其外观也会联动变化。要在 implement 阶段先跑一次 grep 决定是否需要在 shared.css 里保留旧 token 作为 alias。

## 兼容性风险清单

- **风险 1** · shared.css 被其它 demo 引用 → implement.md 第一步：grep + 逐个 fixture 视觉校验。
- **风险 2** · EB Garamond 与 Cormorant Garamond 视觉家族差异 → 在 preview 页新增一列 EB Garamond 渲染示意做视觉签收。
- **风险 3** · noise overlay 在 Retina 上可能显条纹 → 使用 `baseFrequency='0.9'` 已经足够细，但要在两种 DPR 下目视验证。
- **风险 4** · `.r-source-row` 与 tree guide line `::before` 冲突 → 改用 `box-shadow: inset` 替代。
